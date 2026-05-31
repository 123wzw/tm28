package config

import "os"

type Config struct {
	Port        string
	DatabaseURL string
	RedisURL    string
	RedisAddr   string
	CacheTTL    int
}

func Load() *Config {
	return &Config{
		Port:        getEnv("PORT", "8002"),
		DatabaseURL: getEnv("DATABASE_URL", "postgres://etl_admin:etl_secure_pass_2024@localhost:5432/geospatial_etl"),
		RedisURL:    getEnv("REDIS_URL", "redis://localhost:6379/1"),
		RedisAddr:   getEnv("REDIS_ADDR", "localhost:6379"),
		CacheTTL:    3600,
	}
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
