from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Any

from app.services.dag_service import (
    create_dag, get_dag, list_dags, update_dag, delete_dag,
    execute_dag, get_execution, list_executions,
)

router = APIRouter(prefix="/api/v1/dag", tags=["dag"])


class NodeSchema(BaseModel):
    id: str
    type: str
    name: str | None = None
    config: dict[str, Any] | None = None


class EdgeSchema(BaseModel):
    source: str
    target: str
    filterConditions: list[dict[str, Any]] | None = None


class CreateDAGRequest(BaseModel):
    name: str
    description: str | None = ""
    nodes: list[NodeSchema]
    edges: list[EdgeSchema]
    config: dict[str, Any] | None = None


class UpdateDAGRequest(BaseModel):
    name: str | None = None
    description: str | None = None
    nodes: list[NodeSchema] | None = None
    edges: list[EdgeSchema] | None = None
    config: dict[str, Any] | None = None
    is_active: bool | None = None


@router.post("/workflows")
async def create_workflow(req: CreateDAGRequest):
    try:
        dag_id = await create_dag(
            name=req.name,
            description=req.description or "",
            nodes_data=[n.model_dump() for n in req.nodes],
            edges_data=[e.model_dump() for e in req.edges],
            config=req.config,
        )
        return {"dag_id": dag_id, "status": "created"}
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.get("/workflows")
async def list_workflows():
    return await list_dags()


@router.get("/workflows/{dag_id}")
async def get_workflow(dag_id: str):
    dag = await get_dag(dag_id)
    if not dag:
        raise HTTPException(404, "DAG not found")
    return dag


@router.put("/workflows/{dag_id}")
async def update_workflow(dag_id: str, req: UpdateDAGRequest):
    updates = req.model_dump(exclude_none=True)
    if not updates:
        raise HTTPException(400, "No fields to update")
    success = await update_dag(dag_id, **updates)
    if not success:
        raise HTTPException(404, "DAG not found")
    return {"status": "updated"}


@router.delete("/workflows/{dag_id}")
async def delete_workflow(dag_id: str):
    success = await delete_dag(dag_id)
    if not success:
        raise HTTPException(404, "DAG not found")
    return {"status": "deleted"}


@router.post("/workflows/{dag_id}/execute")
async def execute_workflow(dag_id: str):
    try:
        execution_id = await execute_dag(dag_id)
        return {"execution_id": execution_id, "status": "running"}
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.get("/executions")
async def list_dag_executions(dag_id: str | None = None, limit: int = 20):
    return await list_executions(dag_id, limit)


@router.get("/executions/{execution_id}")
async def get_dag_execution(execution_id: str):
    execution = await get_execution(execution_id)
    if not execution:
        raise HTTPException(404, "Execution not found")
    return execution
