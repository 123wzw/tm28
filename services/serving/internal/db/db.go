package db

import (
	"context"
	"fmt"
	"log"

	"github.com/jackc/pgx/v5/pgxpool"
)

type DB struct {
	pool *pgxpool.Pool
}

func New(databaseURL string) (*DB, error) {
	ctx := context.Background()
	config, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse db config: %w", err)
	}

	config.MaxConns = 20

	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return nil, fmt.Errorf("create pool: %w", err)
	}

	if err := pool.Ping(ctx); err != nil {
		return nil, fmt.Errorf("ping db: %w", err)
	}

	log.Println("Database connection pool established")
	return &DB{pool: pool}, nil
}

func (d *DB) Close() {
	d.pool.Close()
}

func (d *DB) GetMVT(ctx context.Context, layerName string, z, x, y int) ([]byte, error) {
	bboxWKT := tileToBBOX(z, x, y)

	query := `
		SELECT ST_AsMVT(q, $1, 4096, 'geom')
		FROM (
			SELECT id, properties,
				ST_AsMVTGeom(
					geom_wgs84,
					ST_MakeEnvelope($2, $3, $4, $5, 4326),
					4096, 256, true
				) AS geom
			FROM etl.features
			WHERE dataset_id = (
				SELECT id FROM etl.datasets WHERE name = $1 LIMIT 1
			)
			AND geom_wgs84 && ST_MakeEnvelope($2, $3, $4, $5, 4326)
		) AS q
	`

	var mvtData []byte
	err := d.pool.QueryRow(ctx, query, layerName,
		bboxWKT[0], bboxWKT[1], bboxWKT[2], bboxWKT[3],
	).Scan(&mvtData)

	if err != nil {
		return nil, fmt.Errorf("query mvt: %w", err)
	}

	return mvtData, nil
}

func (d *DB) GetGeoJSONByBBox(ctx context.Context, datasetID string, minLng, minLat, maxLng, maxLat float64, useGCJ02 bool, limit int) ([]byte, error) {
	geomCol := "geom_wgs84"
	if useGCJ02 {
		geomCol = "geom_gcj02"
	}

	query := fmt.Sprintf(`
		SELECT json_build_object(
			'type', 'FeatureCollection',
			'features', json_agg(
				json_build_object(
					'type', 'Feature',
					'geometry', ST_AsGeoJSON(%s)::json,
					'properties', properties
				)
			),
			'metadata', json_build_object('count', count(*))
		)
		FROM etl.features
		WHERE dataset_id = $1
		AND %s && ST_MakeEnvelope($2, $3, $4, $5, 4326)
		LIMIT $6
	`, geomCol, geomCol)

	var result []byte
	err := d.pool.QueryRow(ctx, query, datasetID, minLng, minLat, maxLng, maxLat, limit).Scan(&result)
	if err != nil {
		return nil, fmt.Errorf("query geojson: %w", err)
	}

	return result, nil
}

func (d *DB) ListLayers(ctx context.Context) ([]map[string]interface{}, error) {
	query := `
		SELECT id, name, source_format, geometry_type, row_count, bbox_4326, status
		FROM etl.datasets
		WHERE status = 'validated'
		ORDER BY created_at DESC
	`

	rows, err := d.pool.Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var layers []map[string]interface{}
	for rows.Next() {
		var id, name, sourceFormat, status string
		var geometryType *string
		var rowCount int
		var bbox *string

		if err := rows.Scan(&id, &name, &sourceFormat, &geometryType, &rowCount, &bbox, &status); err != nil {
			return nil, err
		}

		layer := map[string]interface{}{
			"id":            id,
			"name":          name,
			"source_format": sourceFormat,
			"geometry_type": geometryType,
			"row_count":     rowCount,
			"bbox":          bbox,
			"status":        status,
		}
		layers = append(layers, layer)
	}

	return layers, nil
}

func tileToBBOX(z, x, y int) [4]float64 {
	n := float64(uint(1) << uint(z))
	lngMin := float64(x)/n*360.0 - 180.0
	lngMax := float64(x+1)/n*360.0 - 180.0

	latMin := atanApprox(float64(y+1)/n)
	latMax := atanApprox(float64(y) / n)

	return [4]float64{lngMin, latMin, lngMax, latMax}
}

func atanApprox(d float64) float64 {
	const pi = 3.14159265358979323846
	radToDeg := 180.0 / pi
	return radToDeg * atan(pi*(1-2*d))
}

func atan(x float64) float64 {
	const pi = 3.14159265358979323846
	if x > 1 {
		return pi/2 - atan(1/x)
	}
	if x < -1 {
		return -pi/2 - atan(1/x)
	}
	x2 := x * x
	return x * (1 - x2*(1.0/3-x2*(1.0/5-x2*(1.0/7-x2*(1.0/9-x2*(1.0/11))))))
}
