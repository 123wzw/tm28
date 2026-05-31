import json
import logging
import uuid
from datetime import datetime

import httpx
from aiokafka import AIOKafkaProducer
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy import text

from app.config import settings
from app.models.dag import (
    DAGNode, DAGEdge, DAGDefinition, DAGExecution,
    NodeType, NodeStatus, validate_dag, get_execution_order,
)

logger = logging.getLogger(__name__)

engine = create_async_engine(settings.DATABASE_URL, pool_size=10, max_overflow=5)
async_session = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

_producer: AIOKafkaProducer | None = None


async def get_kafka_producer() -> AIOKafkaProducer:
    global _producer
    if _producer is None:
        _producer = AIOKafkaProducer(
            bootstrap_servers=settings.KAFKA_BOOTSTRAP_SERVERS,
            value_serializer=lambda v: json.dumps(v, ensure_ascii=False).encode("utf-8"),
        )
        await _producer.start()
    return _producer


async def close_kafka_producer():
    global _producer
    if _producer is not None:
        await _producer.stop()
        _producer = None


async def create_dag(name: str, description: str, nodes_data: list[dict],
                     edges_data: list[dict], config: dict | None = None) -> str:
    dag_id = str(uuid.uuid4())

    nodes = [
        DAGNode(id=n["id"], type=NodeType(n["type"]), name=n.get("name", n["id"]),
                config=n.get("config", {}))
        for n in nodes_data
    ]
    edges = [DAGEdge(source=e["source"], target=e["target"],
                     filter_conditions=e.get("filterConditions", e.get("filter_conditions", [])))
             for e in edges_data]

    errors = validate_dag(nodes, edges)
    if errors:
        raise ValueError(f"Invalid DAG: {'; '.join(errors)}")

    async with async_session() as session:
        await session.execute(
            text("""
                INSERT INTO etl.dag_definitions (id, name, description, nodes, edges, config)
                VALUES (:id, :name, :description, :nodes::jsonb, :edges::jsonb, :config::jsonb)
            """),
            {
                "id": dag_id,
                "name": name,
                "description": description,
                "nodes": json.dumps([{"id": n.id, "type": n.type.value, "name": n.name, "config": n.config} for n in nodes]),
                "edges": json.dumps([{"source": e.source, "target": e.target, "filterConditions": e.filter_conditions} for e in edges]),
                "config": json.dumps(config or {}),
            },
        )
        await session.commit()

    return dag_id


async def get_dag(dag_id: str) -> dict | None:
    async with async_session() as session:
        result = await session.execute(
            text("SELECT * FROM etl.dag_definitions WHERE id = :id"),
            {"id": dag_id},
        )
        row = result.mappings().first()
        return dict(row) if row else None


async def list_dags() -> list[dict]:
    async with async_session() as session:
        result = await session.execute(
            text("SELECT id, name, description, is_active, created_at, updated_at FROM etl.dag_definitions ORDER BY created_at DESC")
        )
        return [dict(row) for row in result.mappings().all()]


async def update_dag(dag_id: str, **kwargs) -> bool:
    sets = []
    params = {"id": dag_id}
    for key, value in kwargs.items():
        if key in ("name", "description", "is_active"):
            sets.append(f"{key} = :{key}")
            params[key] = value
        elif key in ("nodes", "edges", "config"):
            sets.append(f"{key} = :{key}::jsonb")
            params[key] = json.dumps(value)

    if not sets:
        return False

    sets.append("updated_at = NOW()")
    async with async_session() as session:
        await session.execute(
            text(f"UPDATE etl.dag_definitions SET {', '.join(sets)} WHERE id = :id"),
            params,
        )
        await session.commit()
    return True


async def delete_dag(dag_id: str) -> bool:
    async with async_session() as session:
        result = await session.execute(
            text("DELETE FROM etl.dag_definitions WHERE id = :id"),
            {"id": dag_id},
        )
        await session.commit()
        return result.rowcount > 0


async def execute_dag(dag_id: str) -> str:
    dag_data = await get_dag(dag_id)
    if not dag_data:
        raise ValueError(f"DAG {dag_id} not found")

    execution_id = str(uuid.uuid4())

    nodes_data = dag_data["nodes"] if isinstance(dag_data["nodes"], list) else json.loads(dag_data["nodes"])
    edges_data = dag_data["edges"] if isinstance(dag_data["edges"], list) else json.loads(dag_data["edges"])

    nodes = [
        DAGNode(id=n["id"], type=NodeType(n["type"]), name=n.get("name", n["id"]),
                config=n.get("config", {}))
        for n in nodes_data
    ]
    edges = [DAGEdge(source=e["source"], target=e["target"],
                     filter_conditions=e.get("filterConditions", e.get("filter_conditions", [])))
             for e in edges_data]

    node_states = {n.id: NodeStatus.PENDING.value for n in nodes}

    async with async_session() as session:
        await session.execute(
            text("""
                INSERT INTO etl.dag_executions (id, dag_id, status, node_states, started_at)
                VALUES (:id, :dag_id, 'running', :node_states::jsonb, NOW())
            """),
            {
                "id": execution_id,
                "dag_id": dag_id,
                "node_states": json.dumps(node_states),
            },
        )
        await session.commit()

    levels = get_execution_order(nodes, edges)
    _schedule_execution(execution_id, dag_id, nodes, edges, levels, node_states)

    return execution_id


async def _schedule_execution(execution_id: str, dag_id: str,
                               nodes: list[DAGNode], edges: list[DAGEdge],
                               levels: list[list[str]], node_states: dict[str, str]):
    import asyncio

    asyncio.create_task(_run_execution(execution_id, dag_id, nodes, edges, levels, node_states))


async def _run_execution(execution_id: str, dag_id: str,
                          nodes: list[DAGNode], edges: list[DAGEdge],
                          levels: list[list[str]], node_states: dict[str, str]):
    node_map = {n.id: n for n in nodes}

    try:
        for level in levels:
            tasks = []
            for node_id in level:
                node = node_map[node_id]
                if node_states.get(node_id) == NodeStatus.SKIPPED.value:
                    continue
                tasks.append(_execute_node(execution_id, dag_id, node, node_states))

            results = await asyncio.gather(*tasks, return_exceptions=True)

            for i, result in enumerate(results):
                node_id = level[i]
                if isinstance(result, Exception):
                    node_states[node_id] = NodeStatus.FAILED.value
                    for desc_id in _get_all_descendants(node_id, edges):
                        node_states[desc_id] = NodeStatus.SKIPPED.value
                else:
                    node_states[node_id] = NodeStatus.COMPLETED.value

            await _update_execution_state(execution_id, "running", node_states)

        all_completed = all(s == NodeStatus.COMPLETED.value for s in node_states.values())
        final_status = "completed" if all_completed else "partial"
        await _update_execution_state(execution_id, final_status, node_states)

    except Exception as e:
        logger.error("DAG execution failed: %s", e, exc_info=True)
        await _update_execution_state(execution_id, "failed", node_states, str(e))


async def _execute_node(execution_id: str, dag_id: str, node: DAGNode,
                         node_states: dict[str, str]):
    node_states[node.id] = NodeStatus.RUNNING.value
    await _update_execution_state(execution_id, "running", node_states)

    if node.type == NodeType.INGESTION_UPLOAD:
        return await _execute_ingestion(node)
    elif node.type == NodeType.CRS_TRANSFORM:
        return await _execute_crs_transform(node)
    elif node.type in (NodeType.SPATIAL_JOIN, NodeType.SPATIAL_AGGREGATE, NodeType.CLIP):
        return await _execute_processing(node)
    elif node.type == NodeType.EXPORT:
        return await _execute_export(node)
    elif node.type == NodeType.CUSTOM:
        return await _execute_custom(node)
    else:
        raise ValueError(f"Unknown node type: {node.type}")


async def _execute_ingestion(node: DAGNode) -> dict:
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            f"{settings.INGESTION_SERVICE_URL}/api/v1/ingestion/upload",
            data=node.config,
            timeout=300,
        )
        resp.raise_for_status()
        return resp.json()


async def _execute_crs_transform(node: DAGNode) -> dict:
    dataset_id = node.config.get("dataset_id")
    convert_to_gcj02 = node.config.get("convert_to_gcj02", True)

    async with httpx.AsyncClient() as client:
        resp = await client.get(
            f"{settings.INGESTION_SERVICE_URL}/api/v1/ingestion/datasets/{dataset_id}",
            timeout=30,
        )
        resp.raise_for_status()
        return {"dataset_id": dataset_id, "converted_to_gcj02": convert_to_gcj02}


async def _execute_processing(node: DAGNode) -> dict:
    producer = await get_kafka_producer()
    command = {
        "command": node.type.value,
        "job_id": str(uuid.uuid4()),
        **node.config,
    }
    await producer.send_and_wait(settings.PROCESSING_KAFKA_TOPIC, command)
    return {"status": "submitted", "command": node.type.value, "config": node.config}


async def _execute_export(node: DAGNode) -> dict:
    return {"status": "completed", "type": "export", "config": node.config}


async def _execute_custom(node: DAGNode) -> dict:
    return {"status": "completed", "type": "custom", "config": node.config}


def _get_all_descendants(node_id: str, edges: list[DAGEdge]) -> list[str]:
    adj: dict[str, list[str]] = {}
    for e in edges:
        adj.setdefault(e.source, []).append(e.target)

    descendants = []
    queue = [node_id]
    visited = set()
    while queue:
        current = queue.pop(0)
        for child in adj.get(current, []):
            if child not in visited:
                visited.add(child)
                descendants.append(child)
                queue.append(child)
    return descendants


async def _update_execution_state(execution_id: str, status: str,
                                   node_states: dict[str, str],
                                   error_message: str | None = None):
    async with async_session() as session:
        if status in ("completed", "partial", "failed"):
            await session.execute(
                text("""
                    UPDATE etl.dag_executions
                    SET status = :status, node_states = :node_states::jsonb,
                        completed_at = NOW(), error_message = :error_message
                    WHERE id = :id
                """),
                {
                    "id": execution_id,
                    "status": status,
                    "node_states": json.dumps(node_states),
                    "error_message": error_message,
                },
            )
        else:
            await session.execute(
                text("""
                    UPDATE etl.dag_executions
                    SET status = :status, node_states = :node_states::jsonb
                    WHERE id = :id
                """),
                {
                    "id": execution_id,
                    "status": status,
                    "node_states": json.dumps(node_states),
                },
            )
        await session.commit()


async def get_execution(execution_id: str) -> dict | None:
    async with async_session() as session:
        result = await session.execute(
            text("SELECT * FROM etl.dag_executions WHERE id = :id"),
            {"id": execution_id},
        )
        row = result.mappings().first()
        return dict(row) if row else None


async def list_executions(dag_id: str | None = None, limit: int = 20) -> list[dict]:
    async with async_session() as session:
        if dag_id:
            result = await session.execute(
                text("SELECT * FROM etl.dag_executions WHERE dag_id = :dag_id ORDER BY created_at DESC LIMIT :limit"),
                {"dag_id": dag_id, "limit": limit},
            )
        else:
            result = await session.execute(
                text("SELECT * FROM etl.dag_executions ORDER BY created_at DESC LIMIT :limit"),
                {"limit": limit},
            )
        return [dict(row) for row in result.mappings().all()]
