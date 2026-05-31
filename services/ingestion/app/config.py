from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    KAFKA_BOOTSTRAP_SERVERS: str = "localhost:9092"
    DATABASE_URL: str = "postgresql+asyncpg://etl_admin:etl_secure_pass_2024@localhost:5432/geospatial_etl"
    REDIS_URL: str = "redis://localhost:6379/0"
    UPLOAD_DIR: str = "/app/uploads"
    MAX_UPLOAD_SIZE_MB: int = 5000
    BATCH_SIZE: int = 2000
    KAFKA_TOPIC_RAW: str = "ingestion.raw-data"
    KAFKA_TOPIC_VALIDATED: str = "ingestion.validated"
    KAFKA_TOPIC_PROGRESS: str = "ingestion.progress"

    class Config:
        env_file = ".env"


settings = Settings()
