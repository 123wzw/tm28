import React from 'react';
import { useCallback, useState, useRef } from 'react';
import ReactFlow, {
  Node, Edge, addEdge, Background, Controls, MiniMap,
  Connection, useNodesState, useEdgesState, MarkerType,
  NodeTypes, EdgeProps, getBezierPath, BaseEdge,
} from 'reactflow';
import 'reactflow/dist/style.css';

import DataSourceNode from './nodes/DataSourceNode';
import TransformNode from './nodes/TransformNode';
import OutputNode from './nodes/OutputNode';
import EdgeFilterDialog from './components/EdgeFilterDialog';
import Toolbar from './components/Toolbar';

const API_BASE = '/api/v1/dag';

const nodeTypes: NodeTypes = {
  dataSource: DataSourceNode,
  transform: TransformNode,
  output: OutputNode,
};

interface FilterCondition {
  field: string;
  operator: string;
  value: string;
}

interface EdgeData {
  filterConditions?: FilterCondition[];
  label?: string;
}

function FilterEdge({
  id, sourceX, sourceY, targetX, targetY,
  sourcePosition, targetPosition, data, style, markerEnd,
}: EdgeProps) {
  const [edgePath] = getBezierPath({
    sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
  });

  const hasFilter = data?.filterConditions && data.filterConditions.length > 0;

  return (
    <>
      <BaseEdge path={edgePath} markerEnd={markerEnd}
        style={{ ...style, stroke: hasFilter ? '#f91880' : '#536471', strokeWidth: 2 }} />
      {hasFilter && (
        <g transform={`translate(${(sourceX + targetX) / 2}, ${(sourceY + targetY) / 2})`}>
          <rect x={-8} y={-8} width={16} height={16} rx={3} fill="#f91880" />
          <text x={0} y={4} textAnchor="middle" fill="white" fontSize={10} fontWeight="bold">F</text>
        </g>
      )}
    </>
  );
}

const edgeTypes = { filterEdge: FilterEdge };

const defaultEdgeOptions = {
  type: 'filterEdge',
  markerEnd: { type: MarkerType.ArrowClosed, color: '#536471' },
  style: { stroke: '#536471', strokeWidth: 2 },
};

let nodeIdCounter = 0;
const getId = () => `node_${++nodeIdCounter}`;

export default function App() {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [dagName, setDagName] = useState('未命名 DAG');
  const [selectedDagId, setSelectedDagId] = useState<string | null>(null);
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [edgeFilterEdge, setEdgeFilterEdge] = useState<Edge | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);
  const reactFlowWrapper = useRef<HTMLDivElement>(null);

  const onConnect = useCallback((params: Connection) => {
    const newEdge: Edge = {
      ...params,
      id: `e${params.source}-${params.target}`,
      type: 'filterEdge',
      data: { filterConditions: [] },
    } as Edge;
    setEdges((eds) => addEdge(newEdge, eds));
  }, [setEdges]);

  const onEdgeDoubleClick = useCallback((_: React.MouseEvent, edge: Edge) => {
    setEdgeFilterEdge(edge);
  }, []);

  const handleFilterSave = useCallback((filterConditions: FilterCondition[]) => {
    if (!edgeFilterEdge) return;
    setEdges((eds) => eds.map((e) =>
      e.id === edgeFilterEdge.id ? { ...e, data: { ...e.data, filterConditions } } : e
    ));
    setEdgeFilterEdge(null);
  }, [edgeFilterEdge, setEdges]);

  const addNode = useCallback((type: string, label: string) => {
    const id = getId();
    const newNode: Node = {
      id,
      type,
      position: { x: 100 + Math.random() * 400, y: 100 + Math.random() * 300 },
      data: { label, config: {} },
    };
    setNodes((nds) => [...nds, newNode]);
  }, [setNodes]);

  const loadWorkflows = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/workflows`);
      const data = await res.json();
      setWorkflows(Array.isArray(data) ? data : []);
    } catch {}
  }, []);

  const saveDag = useCallback(async () => {
    const dagNodes = nodes.map((n) => ({
      id: n.id,
      type: n.type || 'dataSource',
      name: n.data?.label || n.id,
      config: n.data?.config || {},
    }));

    const dagEdges = edges.map((e) => ({
      source: e.source,
      target: e.target,
      filterConditions: e.data?.filterConditions || [],
    }));

    const payload = {
      name: dagName,
      description: '',
      nodes: dagNodes,
      edges: dagEdges,
    };

    try {
      if (selectedDagId) {
        await fetch(`${API_BASE}/workflows/${selectedDagId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } else {
        const res = await fetch(`${API_BASE}/workflows`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.dag_id) setSelectedDagId(data.dag_id);
      }
      loadWorkflows();
    } catch {}
  }, [nodes, edges, dagName, selectedDagId, loadWorkflows]);

  const executeDag = useCallback(async () => {
    if (!selectedDagId) return;
    setIsExecuting(true);
    try {
      await fetch(`${API_BASE}/workflows/${selectedDagId}/execute`, { method: 'POST' });
    } catch {} finally {
      setTimeout(() => setIsExecuting(false), 3000);
    }
  }, [selectedDagId]);

  const loadDag = useCallback(async (dagId: string) => {
    try {
      const res = await fetch(`${API_BASE}/workflows/${dagId}`);
      const data = await res.json();
      setSelectedDagId(dagId);
      setDagName(data.name || '');

      const loadedNodes = (typeof data.nodes === 'string' ? JSON.parse(data.nodes) : data.nodes || []).map(
        (n: any, i: number) => ({
          id: n.id,
          type: mapNodeType(n.type),
          position: { x: 80 + (i % 4) * 250, y: 60 + Math.floor(i / 4) * 150 },
          data: { label: n.name || n.id, config: n.config || {} },
        })
      );
      setNodes(loadedNodes);

      const loadedEdges = (typeof data.edges === 'string' ? JSON.parse(data.edges) : data.edges || []).map(
        (e: any) => ({
          id: `e${e.source}-${e.target}`,
          source: e.source,
          target: e.target,
          type: 'filterEdge',
          data: { filterConditions: e.filterConditions || [] },
        })
      );
      setEdges(loadedEdges);
    } catch {}
  }, [setNodes, setEdges]);

  const deleteDag = useCallback(async () => {
    if (!selectedDagId) return;
    try {
      await fetch(`${API_BASE}/workflows/${selectedDagId}`, { method: 'DELETE' });
      setSelectedDagId(null);
      setNodes([]);
      setEdges([]);
      loadWorkflows();
    } catch {}
  }, [selectedDagId, setNodes, setEdges, loadWorkflows]);

  const clearCanvas = useCallback(() => {
    setNodes([]);
    setEdges([]);
    setSelectedDagId(null);
  }, [setNodes, setEdges]);

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    const type = event.dataTransfer.getData('application/reactflow');
    if (!type) return;

    const reactFlowBounds = reactFlowWrapper.current?.getBoundingClientRect();
    const position = {
      x: event.clientX - (reactFlowBounds?.left || 0) - 80,
      y: event.clientY - (reactFlowBounds?.top || 0) - 25,
    };

    const labelMap: Record<string, string> = {
      dataSource: '数据源',
      transform: '转换',
      output: '输出',
    };

    const id = getId();
    const newNode: Node = {
      id, type, position,
      data: { label: labelMap[type] || type, config: {} },
    };
    setNodes((nds) => [...nds, newNode]);
  }, [setNodes]);

  React.useEffect(() => { loadWorkflows(); }, [loadWorkflows]);

  return (
    <div style={{ display: 'flex', height: '100vh' }}>
      <div style={{ width: 260, background: '#16202a', borderRight: '1px solid #2f3336', padding: 16, overflowY: 'auto', flexShrink: 0 }}>
        <h3 style={{ color: '#1d9bf0', fontSize: 14, marginBottom: 12 }}>节点类型</h3>
        <div draggable onDragStart={(e) => e.dataTransfer.setData('application/reactflow', 'dataSource')}
          style={{ padding: '10px 12px', background: '#1a2332', border: '1px solid #2f3336', borderRadius: 8, marginBottom: 6, cursor: 'grab', fontSize: 13 }}>
          📥 数据源 <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 3, marginLeft: 6, background: 'rgba(0,186,124,0.2)', color: '#00ba7c' }}>source</span>
        </div>
        <div draggable onDragStart={(e) => e.dataTransfer.setData('application/reactflow', 'transform')}
          style={{ padding: '10px 12px', background: '#1a2332', border: '1px solid #2f3336', borderRadius: 8, marginBottom: 6, cursor: 'grab', fontSize: 13 }}>
          🔄 转换 <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 3, marginLeft: 6, background: 'rgba(255,212,59,0.2)', color: '#ffd43b' }}>transform</span>
        </div>
        <div draggable onDragStart={(e) => e.dataTransfer.setData('application/reactflow', 'output')}
          style={{ padding: '10px 12px', background: '#1a2332', border: '1px solid #2f3336', borderRadius: 8, marginBottom: 6, cursor: 'grab', fontSize: 13 }}>
          📤 输出 <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 3, marginLeft: 6, background: 'rgba(249,24,128,0.2)', color: '#f91880' }}>output</span>
        </div>

        <h3 style={{ color: '#1d9bf0', fontSize: 14, margin: '20px 0 12px' }}>已保存 DAG</h3>
        {workflows.map((w) => (
          <div key={w.id} onClick={() => loadDag(w.id)}
            style={{ padding: '8px 12px', background: selectedDagId === w.id ? 'rgba(29,155,240,0.15)' : '#1a2332',
              border: selectedDagId === w.id ? '1px solid #1d9bf0' : '1px solid #2f3336',
              borderRadius: 6, marginBottom: 4, cursor: 'pointer', fontSize: 13, color: selectedDagId === w.id ? '#1d9bf0' : '#e7e9ea' }}>
            {w.name}
          </div>
        ))}

        <h3 style={{ color: '#8b98a5', fontSize: 12, margin: '20px 0 8px' }}>提示</h3>
        <p style={{ fontSize: 11, color: '#536471', lineHeight: 1.6 }}>
          拖拽节点到画布创建<br/>
          连接端口创建边<br/>
          双击边配置过滤条件
        </p>
      </div>

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        <Toolbar dagName={dagName} setDagName={setDagName}
          onSave={saveDag} onExecute={executeDag} onDelete={deleteDag}
          onClear={clearCanvas} selectedDagId={selectedDagId}
          isExecuting={isExecuting} />
        <div ref={reactFlowWrapper} style={{ flex: 1 }}>
          <ReactFlow
            nodes={nodes} edges={edges}
            onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
            onConnect={onConnect} onEdgeDoubleClick={onEdgeDoubleClick}
            onDragOver={onDragOver} onDrop={onDrop}
            nodeTypes={nodeTypes} edgeTypes={edgeTypes}
            defaultEdgeOptions={defaultEdgeOptions}
            fitView
            style={{ background: '#1a2332' }}
          >
            <Background color="#2f3336" gap={20} />
            <Controls style={{ background: '#16202a', borderRadius: 8, border: '1px solid #2f3336' }} />
            <MiniMap style={{ background: '#16202a', border: '1px solid #2f3336' }}
              nodeColor={(n) => n.type === 'dataSource' ? '#00ba7c' : n.type === 'transform' ? '#ffd43b' : '#f91880'} />
          </ReactFlow>
        </div>
      </div>

      {edgeFilterEdge && (
        <EdgeFilterDialog
          edge={edgeFilterEdge}
          onSave={handleFilterSave}
          onClose={() => setEdgeFilterEdge(null)}
        />
      )}
    </div>
  );
}

function mapNodeType(backendType: string): string {
  const mapping: Record<string, string> = {
    ingestion_upload: 'dataSource',
    crs_transform: 'transform',
    spatial_join: 'transform',
    spatial_aggregate: 'transform',
    clip: 'transform',
    export: 'output',
    custom: 'transform',
  };
  return mapping[backendType] || 'transform';
}
