from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.routes.ingestion import router as ingestion_router
from app.db.database import close_kafka_producer

app = FastAPI(
    title="Geospatial ETL - Ingestion Service",
    description="数据接入服务：文件上传、格式校验、坐标系转换",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(ingestion_router)


@app.on_event("shutdown")
async def shutdown_event():
    await close_kafka_producer()


@app.get("/health")
async def health_check():
    return {"service": "ingestion", "status": "healthy"}
