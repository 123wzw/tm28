import os


KAFKA_BOOTSTRAP_SERVERS = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "localhost:9092")
DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://etl_admin:etl_secure_pass_2024@localhost:5432/geospatial_etl")
SPARK_MASTER = os.getenv("SPARK_MASTER", "local[*]")

TOPIC_INGESTION_VALIDATED = "ingestion.validated"
TOPIC_PROCESSING_RESULTS = "processing.results"
