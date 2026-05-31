from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    KAFKA_BOOTSTRAP_SERVERS: str = "localhost:9092"
    DATABASE_URL: str = "postgresql+asyncpg://etl_admin:etl_secure_pass_2024@localhost:5432/geospatial_etl"
    REDIS_URL: str = "redis://localhost:6379/2"
    INGESTION_SERVICE_URL: str = "http://localhost:8001"
    PROCESSING_KAFKA_TOPIC: str = "processing.commands"

    class Config:
        env_file = ".env"


settings = Settings()
