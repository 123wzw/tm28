package main

import (
	"context"
	"log"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/geospatial-etl/serving/internal/cache"
	"github.com/geospatial-etl/serving/internal/config"
	"github.com/geospatial-etl/serving/internal/db"
	"github.com/geospatial-etl/serving/internal/handler"
	ws "github.com/geospatial-etl/serving/internal/websocket"
)

func main() {
	cfg := config.Load()

	database, err := db.New(cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("Failed to connect to database: %v", err)
	}
	defer database.Close()

	redisCache := cache.New(cfg.RedisAddr, cfg.CacheTTL)

	hub := ws.NewHub()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go hub.Run(ctx)

	tileHandler := handler.NewTileHandler(database, redisCache, hub)

	r := mux.NewRouter()
	r.Use(corsMiddleware)
	handler.RegisterRoutes(r, tileHandler, hub)

	log.Printf("Serving service starting on port %s", cfg.Port)
	if err := http.ListenAndServe(":"+cfg.Port, r); err != nil {
		log.Fatalf("Server failed: %v", err)
	}
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		w.Header().Set("Access-Control-Allow-Credentials", "true")
		if r.Method == "OPTIONS" {
			w.WriteHeader(http.StatusOK)
			return
		}
		next.ServeHTTP(w, r)
	})
}
