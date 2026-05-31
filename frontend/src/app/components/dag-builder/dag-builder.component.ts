import { Component, OnInit, ElementRef, ViewChild } from '@angular/core';
import { DagService, DagNode, DagEdge, DagWorkflow } from '../../services/dag.service';

interface VisualNode extends DagNode {
  x: number;
  y: number;
  status?: string;
}

const NODE_TYPES = [
  { type: 'ingestion_upload', label: '数据上传', category: 'ingestion' },
  { type: 'crs_transform', label: '坐标转换', category: 'transform' },
  { type: 'spatial_join', label: '空间连接', category: 'processing' },
  { type: 'spatial_aggregate', label: '空间聚合', category: 'processing' },
  { type: 'clip', label: '裁剪', category: 'processing' },
  { type: 'export', label: '数据导出', category: 'export' },
];

@Component({
  selector: 'app-dag-builder',
  template: `
    <div class="top-bar">
      <h2>DAG 编排</h2>
      <div style="display:flex;gap:8px;">
        <button class="btn btn-secondary" (click)="loadWorkflows()">刷新</button>
        <button class="btn btn-primary" (click)="saveDag()" [disabled]="nodes.length === 0">保存 DAG</button>
        <button class="btn btn-primary" (click)="executeDag()" [disabled]="!selectedDagId">执行</button>
      </div>
    </div>
    <div class="content-area">
      <div style="padding:12px 20px;display:flex;gap:12px;align-items:center;border-bottom:1px solid #2f3336;">
        <div class="form-group" style="margin:0;flex:1;">
          <input type="text" [(ngModel)]="dagName" placeholder="DAG 名称" style="padding:8px 12px;">
        </div>
        <select [(ngModel)]="selectedDagId" (change)="onWorkflowSelect()" style="padding:8px 12px;background:#1a2332;border:1px solid #2f3336;border-radius:6px;color:#e7e9ea;">
          <option value="">新建 DAG</option>
          <option *ngFor="let w of workflows" [value]="w.id">{{ w.name }}</option>
        </select>
        <button *ngIf="selectedDagId" class="btn btn-danger" (click)="deleteDag()">删除</button>
      </div>
      <div class="dag-builder">
        <div class="dag-palette">
          <h3>节点类型</h3>
          <div *ngFor="let nt of nodeTypes" class="palette-item"
               draggable="true" (dragstart)="onDragStart($event, nt)">
            {{ nt.label }}
            <span class="type-badge" [class]="nt.category">{{ nt.category }}</span>
          </div>

          <h3 style="margin-top:20px;">连接</h3>
          <p style="font-size:12px;color:#8b98a5;margin-bottom:8px;">点击源节点，再点击目标节点来创建连接</p>
          <button class="btn btn-secondary" style="width:100%;margin-bottom:6px;"
                  [disabled]="!connectingFrom" (click)="cancelConnect()">取消连接</button>
          <button class="btn btn-secondary" style="width:100%;"
                  [disabled]="nodes.length === 0" (click)="clearAll()">清空画布</button>

          <h3 style="margin-top:20px;">当前节点</h3>
          <div *ngIf="selectedNode" style="font-size:12px;">
            <div class="form-group" style="margin-bottom:8px;">
              <label>名称</label>
              <input type="text" [(ngModel)]="selectedNode.name" style="padding:6px 8px;">
            </div>
            <div class="form-group" style="margin-bottom:8px;">
              <label>类型</label>
              <select [(ngModel)]="selectedNode.type" style="padding:6px 8px;">
                <option *ngFor="let nt of nodeTypes" [value]="nt.type">{{ nt.label }}</option>
              </select>
            </div>
            <div *ngIf="selectedNode.type === 'spatial_join'">
              <div class="form-group" style="margin-bottom:8px;">
                <label>连接类型</label>
                <select [(ngModel)]="selectedNode.config.join_type" style="padding:6px 8px;">
                  <option value="intersects">相交</option>
                  <option value="within">包含于</option>
                  <option value="contains">包含</option>
                </select>
              </div>
            </div>
            <div *ngIf="selectedNode.type === 'spatial_aggregate'">
              <div class="form-group" style="margin-bottom:8px;">
                <label>聚合类型</label>
                <select [(ngModel)]="selectedNode.config.aggregate_type" style="padding:6px 8px;">
                  <option value="count">计数</option>
                  <option value="bbox">边界框</option>
                  <option value="convex_hull">凸包</option>
                </select>
              </div>
            </div>
            <div *ngIf="selectedNode.type === 'crs_transform'">
              <div class="checkbox-group">
                <input type="checkbox" [(ngModel)]="selectedNode.config.convert_to_gcj02" id="nodeGcj02">
                <label for="nodeGcj02" style="font-size:12px;">转为 GCJ-02</label>
              </div>
            </div>
            <button class="btn btn-danger" style="width:100%;margin-top:8px;" (click)="deleteSelectedNode()">删除节点</button>
          </div>
        </div>

        <div class="dag-canvas" #canvas
             (dragover)="$event.preventDefault()"
             (drop)="onDrop($event)"
             (click)="onCanvasClick($event)">
          <svg style="position:absolute;width:100%;height:100%;pointer-events:none;">
            <defs>
              <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="10" refY="3.5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" fill="#536471" />
              </marker>
            </defs>
            <line *ngFor="let edge of visualEdges"
                  [attr.x1]="edge.x1" [attr.y1]="edge.y1"
                  [attr.x2]="edge.x2" [attr.y2]="edge.y2"
                  class="dag-edge" marker-end="url(#arrowhead)" />
          </svg>
          <div *ngFor="let node of visualNodes; trackBy: trackByNode"
               class="dag-node" [class.selected]="selectedNode === node"
               [class.running]="node.status === 'running'"
               [class.completed]="node.status === 'completed'"
               [class.failed]="node.status === 'failed'"
               [style.left.px]="node.x" [style.top.px]="node.y"
               (mousedown)="onNodeMouseDown($event, node)"
               (click)="onNodeClick($event, node)">
            <div class="node-name">{{ node.name || node.type }}</div>
            <div class="node-type">{{ node.type }}</div>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class DagBuilderComponent implements OnInit {
  @ViewChild('canvas', { static: true }) canvasRef!: ElementRef;

  nodeTypes = NODE_TYPES;
  workflows: DagWorkflow[] = [];
  dagName = '';
  selectedDagId = '';

  visualNodes: VisualNode[] = [];
  edges: DagEdge[] = [];
  selectedNode: VisualNode | null = null;

  connectingFrom: VisualNode | null = null;
  draggingNode: VisualNode | null = null;
  dragOffset = { x: 0, y: 0 };

  draggedNodeType: any = null;

  private nextNodeId = 1;

  get visualEdges(): any[] {
    return this.edges.map(e => {
      const src = this.visualNodes.find(n => n.id === e.source);
      const tgt = this.visualNodes.find(n => n.id === e.target);
      if (!src || !tgt) return null;
      return {
        x1: src.x + 70, y1: src.y + 25,
        x2: tgt.x + 70, y2: tgt.y + 25,
      };
    }).filter(Boolean);
  }

  constructor(private dagService: DagService) {}

  ngOnInit(): void {
    this.loadWorkflows();
  }

  loadWorkflows(): void {
    this.dagService.listWorkflows().subscribe({
      next: (ws) => { this.workflows = ws; },
    });
  }

  onWorkflowSelect(): void {
    if (!this.selectedDagId) return;

    this.dagService.getWorkflow(this.selectedDagId).subscribe({
      next: (w) => {
        this.dagName = w.name;
        const nodesData = typeof w.nodes === 'string' ? JSON.parse(w.nodes) : w.nodes;
        const edgesData = typeof w.edges === 'string' ? JSON.parse(w.edges) : w.edges;

        this.visualNodes = nodesData.map((n: any, i: number) => ({
          ...n,
          x: 80 + (i % 4) * 180,
          y: 60 + Math.floor(i / 4) * 100,
          status: 'pending',
        }));
        this.edges = edgesData;
        this.nextNodeId = this.visualNodes.length + 1;
      },
    });
  }

  onDragStart(event: DragEvent, nodeType: any): void {
    this.draggedNodeType = nodeType;
    event.dataTransfer?.setData('text/plain', nodeType.type);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    if (!this.draggedNodeType) return;

    const canvasEl = this.canvasRef.nativeElement as HTMLElement;
    const rect = canvasEl.getBoundingClientRect();
    const x = event.clientX - rect.left - 70;
    const y = event.clientY - rect.top - 25;

    const node: VisualNode = {
      id: `node_${this.nextNodeId++}`,
      type: this.draggedNodeType.type,
      name: this.draggedNodeType.label,
      config: {},
      x: Math.max(0, x),
      y: Math.max(0, y),
    };

    this.visualNodes.push(node);
    this.draggedNodeType = null;
  }

  onCanvasClick(event: MouseEvent): void {
    if ((event.target as HTMLElement).classList.contains('dag-canvas')) {
      this.selectedNode = null;
      this.cancelConnect();
    }
  }

  onNodeClick(event: MouseEvent, node: VisualNode): void {
    event.stopPropagation();

    if (this.connectingFrom && this.connectingFrom !== node) {
      const exists = this.edges.some(e => e.source === this.connectingFrom!.id && e.target === node.id);
      if (!exists) {
        this.edges.push({ source: this.connectingFrom.id, target: node.id });
      }
      this.connectingFrom = null;
      return;
    }

    this.selectedNode = node;
  }

  onNodeMouseDown(event: MouseEvent, node: VisualNode): void {
    if (this.connectingFrom) return;

    this.draggingNode = node;
    const canvasEl = this.canvasRef.nativeElement as HTMLElement;
    const rect = canvasEl.getBoundingClientRect();
    this.dragOffset = {
      x: event.clientX - rect.left - node.x,
      y: event.clientY - rect.top - node.y,
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!this.draggingNode) return;
      const r = canvasEl.getBoundingClientRect();
      this.draggingNode.x = Math.max(0, e.clientX - r.left - this.dragOffset.x);
      this.draggingNode.y = Math.max(0, e.clientY - r.top - this.dragOffset.y);
    };

    const onMouseUp = () => {
      this.draggingNode = null;
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }

  cancelConnect(): void {
    this.connectingFrom = null;
  }

  deleteSelectedNode(): void {
    if (!this.selectedNode) return;
    const nodeId = this.selectedNode.id;
    this.visualNodes = this.visualNodes.filter(n => n.id !== nodeId);
    this.edges = this.edges.filter(e => e.source !== nodeId && e.target !== nodeId);
    this.selectedNode = null;
  }

  clearAll(): void {
    this.visualNodes = [];
    this.edges = [];
    this.selectedNode = null;
    this.connectingFrom = null;
  }

  saveDag(): void {
    const nodes = this.visualNodes.map(n => ({
      id: n.id, type: n.type, name: n.name, config: n.config,
    }));

    if (this.selectedDagId) {
      this.dagService.updateWorkflow(this.selectedDagId, {
        name: this.dagName,
        nodes,
        edges: this.edges,
      }).subscribe({ next: () => this.loadWorkflows() });
    } else {
      this.dagService.createWorkflow({
        name: this.dagName || '未命名 DAG',
        description: '',
        nodes,
        edges: this.edges,
      }).subscribe({
        next: (res: any) => {
          this.selectedDagId = res.dag_id;
          this.loadWorkflows();
        },
      });
    }
  }

  executeDag(): void {
    if (!this.selectedDagId) return;

    this.dagService.executeWorkflow(this.selectedDagId).subscribe({
      next: (res: any) => {
        this.visualNodes.forEach(n => n.status = 'running');
        this.pollExecution(res.execution_id);
      },
    });
  }

  private pollExecution(executionId: string): void {
    const interval = setInterval(() => {
      this.dagService.getExecution(executionId).subscribe({
        next: (exec) => {
          const states = typeof exec.node_states === 'string'
            ? JSON.parse(exec.node_states)
            : exec.node_states;

          this.visualNodes.forEach(n => {
            n.status = states[n.id] || 'pending';
          });

          if (exec.status === 'completed' || exec.status === 'failed') {
            clearInterval(interval);
          }
        },
        error: () => clearInterval(interval),
      });
    }, 2000);
  }

  deleteDag(): void {
    if (!this.selectedDagId) return;
    this.dagService.deleteWorkflow(this.selectedDagId).subscribe({
      next: () => {
        this.selectedDagId = '';
        this.clearAll();
        this.loadWorkflows();
      },
    });
  }

  trackByNode(index: number, node: VisualNode): string {
    return node.id;
  }
}
