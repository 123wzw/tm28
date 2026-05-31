from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routes.dag import router as dag_router
from app.services.dag_service import close_kafka_producer

app = FastAPI(
    title="Geospatial ETL - DAG Orchestrator",
    description="DAG 任务编排服务",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(dag_router)


@app.on_event("shutdown")
async def shutdown_event():
    await close_kafka_producer()


@app.get("/health")
async def health_check():
    return {"service": "dag-orchestrator", "status": "healthy"}
