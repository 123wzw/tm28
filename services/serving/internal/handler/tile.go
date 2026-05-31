package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"math/rand"
	"net/http"
	"strconv"
	"time"

	"github.com/gorilla/mux"

	"github.com/geospatial-etl/serving/internal/cache"
	"github.com/geospatial-etl/serving/internal/db"
	ws "github.com/geospatial-etl/serving/internal/websocket"
)

type TileHandler struct {
	db    *db.DB
	cache *cache.Cache
	hub   *ws.Hub
}

func NewTileHandler(database *db.DB, c *cache.Cache, hub *ws.Hub) *TileHandler {
	return &TileHandler{db: database, cache: c, hub: hub}
}

func (h *TileHandler) GetMVT(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	layerName := vars["layer"]

	z, err := strconv.Atoi(vars["z"])
	if err != nil {
		http.Error(w, "Invalid z", http.StatusBadRequest)
		return
	}
	x, err := strconv.Atoi(vars["x"])
	if err != nil {
		http.Error(w, "Invalid x", http.StatusBadRequest)
		return
	}
	y, err := strconv.Atoi(vars["y"])
	if err != nil {
		http.Error(w, "Invalid y", http.StatusBadRequest)
		return
	}

	if z < 0 || z > 22 {
		http.Error(w, "z must be between 0 and 22", http.StatusBadRequest)
		return
	}

	cacheKey := cache.TileKey(layerName, z, x, y)
	if cached, ok := h.cache.Get(r.Context(), cacheKey); ok {
		w.Header().Set("Content-Type", "application/vnd.mapbox-vector-tile")
		w.Header().Set("X-Cache", "HIT")
		w.Write(cached)
		return
	}

	mvtData, err := h.db.GetMVT(r.Context(), layerName, z, x, y)
	if err != nil {
		log.Printf("MVT query error: %v", err)
		http.Error(w, "Tile generation error", http.StatusInternalServerError)
		return
	}

	if len(mvtData) == 0 {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	if err := h.cache.Set(r.Context(), cacheKey, mvtData); err != nil {
		log.Printf("Cache set error: %v", err)
	}

	w.Header().Set("Content-Type", "application/vnd.mapbox-vector-tile")
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Set("X-Cache", "MISS")
	w.Write(mvtData)
}

func (h *TileHandler) GetGeoJSON(w http.ResponseWriter, r *http.Request) {
	datasetID := r.URL.Query().Get("dataset_id")
	if datasetID == "" {
		http.Error(w, "dataset_id is required", http.StatusBadRequest)
		return
	}

	minLng, _ := strconv.ParseFloat(r.URL.Query().Get("min_lng"), 64)
	minLat, _ := strconv.ParseFloat(r.URL.Query().Get("min_lat"), 64)
	maxLng, _ := strconv.ParseFloat(r.URL.Query().Get("max_lng"), 64)
	maxLat, _ := strconv.ParseFloat(r.URL.Query().Get("max_lat"), 64)
	useGCJ02 := r.URL.Query().Get("gcj02") == "true"
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 {
		limit = 10000
	}

	cacheKey := cache.GeoJSONKey(datasetID, minLng, minLat, maxLng, maxLat, useGCJ02)
	if cached, ok := h.cache.Get(r.Context(), cacheKey); ok {
		w.Header().Set("Content-Type", "application/geo+json")
		w.Header().Set("X-Cache", "HIT")
		w.Write(cached)
		return
	}

	data, err := h.db.GetGeoJSONByBBox(r.Context(), datasetID, minLng, minLat, maxLng, maxLat, useGCJ02, limit)
	if err != nil {
		log.Printf("GeoJSON query error: %v", err)
		http.Error(w, "Query error", http.StatusInternalServerError)
		return
	}

	if err := h.cache.Set(r.Context(), cacheKey, data); err != nil {
		log.Printf("Cache set error: %v", err)
	}

	w.Header().Set("Content-Type", "application/geo+json")
	w.Header().Set("X-Cache", "MISS")
	w.Write(data)
}

func (h *TileHandler) ListLayers(w http.ResponseWriter, r *http.Request) {
	layers, err := h.db.ListLayers(r.Context())
	if err != nil {
		log.Printf("List layers error: %v", err)
		http.Error(w, "Query error", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Write([]byte("{"))
	if len(layers) > 0 {
		w.Write([]byte("\"layers\":["))
		for i, l := range layers {
			if i > 0 {
				w.Write([]byte(","))
			}
			w.Write([]byte(fmt.Sprintf(`{"id":"%s","name":"%s","format":"%s","type":"%s","count":%d,"status":"%s"}`,
				l["id"], l["name"], l["source_format"], l["geometry_type"], l["row_count"], l["status"])))
		}
		w.Write([]byte("]"))
	}
	w.Write([]byte("}"))
}

func (h *TileHandler) SubmitPosition(w http.ResponseWriter, r *http.Request) {
	var update ws.PositionUpdate
	if err := json.NewDecoder(r.Body).Decode(&update); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}

	if update.DeviceID == "" {
		http.Error(w, "device_id is required", http.StatusBadRequest)
		return
	}

	if update.Timestamp == 0 {
		update.Timestamp = time.Now().UnixMilli()
	}

	h.hub.BroadcastPosition(&update)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status":    "ok",
		"device_id": update.DeviceID,
		"timestamp": update.Timestamp,
	})
}

func (h *TileHandler) SubmitBatchPositions(w http.ResponseWriter, r *http.Request) {
	var updates []ws.PositionUpdate
	if err := json.NewDecoder(r.Body).Decode(&updates); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}

	count := 0
	for i := range updates {
		if updates[i].DeviceID == "" {
			continue
		}
		if updates[i].Timestamp == 0 {
			updates[i].Timestamp = time.Now().UnixMilli()
		}
		h.hub.BroadcastPosition(&updates[i])
		count++
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status": "ok",
		"count":  count,
	})
}

func (h *TileHandler) StartSimulation(w http.ResponseWriter, r *http.Request) {
	deviceCount := 5
	if dc := r.URL.Query().Get("devices"); dc != "" {
		if v, err := strconv.Atoi(dc); err == nil && v > 0 && v <= 50 {
			deviceCount = v
		}
	}

	ctx, cancel := context.WithCancel(r.Context())

	go runGPSSimulation(ctx, h.hub, deviceCount)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status":       "simulation_started",
		"device_count": deviceCount,
	})

	go func() {
		<-ctx.Done()
		cancel()
	}()
}

func (h *TileHandler) StopSimulation(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status": "simulation_stopped",
	})
}

func (h *TileHandler) GetWebSocketStats(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"connected_clients": h.hub.ClientCount(),
	})
}

func (h *TileHandler) HealthCheck(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Write([]byte(`{"service":"serving","status":"healthy"}`))
}

func runGPSSimulation(ctx context.Context, hub *ws.Hub, deviceCount int) {
	type deviceState struct {
		id       string
		lat      float64
		lng      float64
		heading  float64
		speed    float64
	}

	devices := make([]*deviceState, deviceCount)
	for i := range devices {
		lat := 31.0 + rand.Float64()*5
		lng := 110.0 + rand.Float64()*10
		devices[i] = &deviceState{
			id:      fmt.Sprintf("SIM-%04d", i+1),
			lat:     lat,
			lng:     lng,
			heading: rand.Float64() * 360,
			speed:   20 + rand.Float64()*80,
		}
	}

	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			for _, d := range devices {
				headingDelta := (rand.Float64() - 0.5) * 30
				d.heading += headingDelta
				if d.heading > 360 {
					d.heading -= 360
				}
				if d.heading < 0 {
					d.heading += 360
				}

				speedDelta := (rand.Float64() - 0.5) * 20
				d.speed += speedDelta
				if d.speed < 5 {
					d.speed = 5
				}
				if d.speed > 120 {
					d.speed = 120
				}

				radHeading := d.heading * math.Pi / 180
				deltaLat := d.speed * math.Cos(radHeading) / 111320
				deltaLng := d.speed * math.Sin(radHeading) / (111320 * math.Cos(d.lat*math.Pi/180))

				d.lat += deltaLat
				d.lng += deltaLng

				if d.lat > 42 {
					d.lat = 31 + rand.Float64()*5
				}
				if d.lat < 18 {
					d.lat = 31 + rand.Float64()*5
				}
				if d.lng > 135 {
					d.lng = 110 + rand.Float64()*10
				}
				if d.lng < 73 {
					d.lng = 110 + rand.Float64()*10
				}

				hub.BroadcastPosition(&ws.PositionUpdate{
					DeviceID:  d.id,
					Latitude:  d.lat,
					Longitude: d.lng,
					Speed:     d.speed,
					Heading:   d.heading,
					Timestamp: time.Now().UnixMilli(),
				})
			}
		}
	}
}

func RegisterRoutes(r *mux.Router, h *TileHandler, hub *ws.Hub) {
	r.HandleFunc("/api/v1/tiles/{layer}/{z}/{x}/{y}", h.GetMVT).Methods("GET")
	r.HandleFunc("/api/v1/geojson", h.GetGeoJSON).Methods("GET")
	r.HandleFunc("/api/v1/layers", h.ListLayers).Methods("GET")
	r.HandleFunc("/api/v1/positions", h.SubmitPosition).Methods("POST")
	r.HandleFunc("/api/v1/positions/batch", h.SubmitBatchPositions).Methods("POST")
	r.HandleFunc("/api/v1/simulation/start", h.StartSimulation).Methods("POST")
	r.HandleFunc("/api/v1/simulation/stop", h.StopSimulation).Methods("POST")
	r.HandleFunc("/api/v1/ws/stats", h.GetWebSocketStats).Methods("GET")
	r.HandleFunc("/api/v1/ws/positions", func(w http.ResponseWriter, r *http.Request) {
		ws.ServeWS(hub, w, r)
	})
	r.HandleFunc("/health", h.HealthCheck).Methods("GET")
}
