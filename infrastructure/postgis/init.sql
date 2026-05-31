CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS postgis_topology;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS etl;

CREATE TABLE etl.datasets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    description TEXT,
    source_format VARCHAR(50) NOT NULL,
    source_crs VARCHAR(20) DEFAULT 'EPSG:4326',
    target_crs VARCHAR(20) DEFAULT 'EPSG:4326',
    row_count INTEGER DEFAULT 0,
    geometry_type VARCHAR(50),
    bbox_4326 FLOAT[],
    file_path VARCHAR(500),
    status VARCHAR(50) DEFAULT 'uploaded',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE etl.features (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_id UUID NOT NULL REFERENCES etl.datasets(id) ON DELETE CASCADE,
    properties JSONB DEFAULT '{}',
    geom_wgs84 GEOMETRY(GEOMETRY, 4326),
    geom_gcj02 GEOMETRY(GEOMETRY, 4326),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_features_dataset_id ON etl.features(dataset_id);
CREATE INDEX idx_features_geom_wgs84 ON etl.features USING GIST(geom_wgs84);
CREATE INDEX idx_features_geom_gcj02 ON etl.features USING GIST(geom_gcj02);

CREATE TABLE etl.dag_definitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    description TEXT,
    nodes JSONB NOT NULL,
    edges JSONB NOT NULL,
    config JSONB DEFAULT '{}',
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE etl.dag_executions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dag_id UUID NOT NULL REFERENCES etl.dag_definitions(id),
    status VARCHAR(50) DEFAULT 'pending',
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    error_message TEXT,
    node_states JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE etl.processing_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_type VARCHAR(100) NOT NULL,
    input_dataset_id UUID REFERENCES etl.datasets(id),
    output_dataset_id UUID REFERENCES etl.datasets(id),
    parameters JSONB DEFAULT '{}',
    status VARCHAR(50) DEFAULT 'pending',
    spark_job_id VARCHAR(255),
    progress FLOAT DEFAULT 0.0,
    error_message TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE etl.tile_cache_metadata (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    layer_name VARCHAR(255) NOT NULL,
    z INTEGER NOT NULL,
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    cached_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    byte_size INTEGER
);

CREATE UNIQUE INDEX idx_tile_cache_layer_zyx ON etl.tile_cache_metadata(layer_name, z, x, y);
