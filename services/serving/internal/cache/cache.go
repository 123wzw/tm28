package cache

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/redis/go-redis/v9"
)

type Cache struct {
	client *redis.Client
	ttl    time.Duration
}

func New(addr string, ttlSeconds int) *Cache {
	client := redis.NewClient(&redis.Options{
		Addr:     addr,
		Password: "",
		DB:       1,
	})

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := client.Ping(ctx).Err(); err != nil {
		log.Printf("Redis connection failed, caching disabled: %v", err)
		return &Cache{ttl: 0}
	}

	log.Println("Redis cache connected")
	return &Cache{
		client: client,
		ttl:    time.Duration(ttlSeconds) * time.Second,
	}
}

func (c *Cache) Get(ctx context.Context, key string) ([]byte, bool) {
	if c.ttl == 0 {
		return nil, false
	}

	val, err := c.client.Get(ctx, key).Bytes()
	if err != nil {
		return nil, false
	}
	return val, true
}

func (c *Cache) Set(ctx context.Context, key string, data []byte) error {
	if c.ttl == 0 {
		return nil
	}
	return c.client.Set(ctx, key, data, c.ttl).Err()
}

func (c *Cache) Delete(ctx context.Context, pattern string) error {
	if c.ttl == 0 {
		return nil
	}

	iter := c.client.Scan(ctx, 0, pattern, 0).Iterator()
	for iter.Next(ctx) {
		if err := c.client.Del(ctx, iter.Val()).Err(); err != nil {
			return err
		}
	}
	return iter.Err()
}

func TileKey(layerName string, z, x, y int) string {
	return fmt.Sprintf("tile:%s:%d:%d:%d", layerName, z, x, y)
}

func GeoJSONKey(datasetID string, minLng, minLat, maxLng, maxLat float64, gcj02 bool) string {
	return fmt.Sprintf("geojson:%s:%.6f:%.6f:%.6f:%.6f:%v", datasetID, minLng, minLat, maxLng, maxLat, gcj02)
}
