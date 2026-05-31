#!/bin/bash
set -e

echo "========================================"
echo " Geospatial ETL Platform - Launcher"
echo "========================================"
echo ""

echo "[1/3] Starting infrastructure services..."
docker-compose up -d zookeeper kafka postgis redis
echo "Waiting for services to be ready..."
sleep 15

echo ""
echo "[2/3] Initializing Kafka topics..."
docker-compose up -d kafka-init
sleep 10

echo ""
echo "[3/3] Starting application services..."
docker-compose up -d ingestion-service processing-service serving-service dag-orchestrator frontend

echo ""
echo "========================================"
echo " All services are starting!"
echo "========================================"
echo ""
echo "  Frontend:       http://localhost:4200"
echo "  Ingestion API:  http://localhost:8001/docs"
echo "  Serving API:    http://localhost:8002/health"
echo "  DAG Orchestrator: http://localhost:8003/docs"
echo "  PostGIS:        localhost:5432"
echo "  Kafka:          localhost:9092"
echo "  Redis:          localhost:6379"
echo ""
echo "Use 'docker-compose logs -f' to view logs."
echo "Use 'docker-compose down' to stop all services."
