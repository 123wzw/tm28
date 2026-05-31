from __future__ import annotations
from dataclasses import dataclass, field
from enum import Enum
from typing import Any
import uuid


class NodeStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    SKIPPED = "skipped"


class NodeType(str, Enum):
    INGESTION_UPLOAD = "ingestion_upload"
    CRS_TRANSFORM = "crs_transform"
    SPATIAL_JOIN = "spatial_join"
    SPATIAL_AGGREGATE = "spatial_aggregate"
    CLIP = "clip"
    EXPORT = "export"
    CUSTOM = "custom"


@dataclass
class DAGNode:
    id: str
    type: NodeType
    name: str
    config: dict[str, Any] = field(default_factory=dict)
    status: NodeStatus = NodeStatus.PENDING
    result: dict[str, Any] | None = None
    error: str | None = None


@dataclass
class DAGEdge:
    source: str
    target: str
    filter_conditions: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class DAGDefinition:
    id: str
    name: str
    description: str
    nodes: list[DAGNode]
    edges: list[DAGEdge]
    config: dict[str, Any] = field(default_factory=dict)


@dataclass
class DAGExecution:
    id: str
    dag_id: str
    status: NodeStatus
    node_states: dict[str, NodeStatus]
    started_at: str | None = None
    completed_at: str | None = None
    error_message: str | None = None


def validate_dag(nodes: list[DAGNode], edges: list[DAGEdge]) -> list[str]:
    errors = []
    node_ids = {n.id for n in edges}

    node_id_set = {n.id for n in nodes}
    for e in edges:
        if e.source not in node_id_set:
            errors.append(f"Edge source '{e.source}' does not match any node")
        if e.target not in node_id_set:
            errors.append(f"Edge target '{e.target}' does not match any node")

    in_degree: dict[str, int] = {n.id: 0 for n in nodes}
    adj: dict[str, list[str]] = {n.id: [] for n in nodes}
    for e in edges:
        adj[e.source].append(e.target)
        in_degree[e.target] += 1

    queue = [nid for nid, deg in in_degree.items() if deg == 0]
    visited = 0
    while queue:
        node_id = queue.pop(0)
        visited += 1
        for neighbor in adj[node_id]:
            in_degree[neighbor] -= 1
            if in_degree[neighbor] == 0:
                queue.append(neighbor)

    if visited != len(nodes):
        errors.append("DAG contains a cycle")

    return errors


def get_execution_order(nodes: list[DAGNode], edges: list[DAGEdge]) -> list[list[str]]:
    in_degree: dict[str, int] = {n.id: 0 for n in nodes}
    adj: dict[str, list[str]] = {n.id: [] for n in nodes}
    for e in edges:
        adj[e.source].append(e.target)
        in_degree[e.target] += 1

    levels: list[list[str]] = []
    queue = [nid for nid, deg in in_degree.items() if deg == 0]

    while queue:
        levels.append(list(queue))
        next_queue = []
        for node_id in queue:
            for neighbor in adj[node_id]:
                in_degree[neighbor] -= 1
                if in_degree[neighbor] == 0:
                    next_queue.append(neighbor)
        queue = next_queue

    return levels
