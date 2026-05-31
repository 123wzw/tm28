import { Component, OnInit } from '@angular/core';
import { DagService, DagExecution } from '../../services/dag.service';

@Component({
  selector: 'app-execution-list',
  template: `
    <div class="top-bar">
      <h2>执行记录</h2>
      <button class="btn btn-secondary" (click)="loadExecutions()">刷新</button>
    </div>
    <div class="content-area">
      <div class="execution-panel">
        <div *ngIf="loading" style="text-align:center;padding:40px;">
          <span class="loading-spinner"></span> 加载中...
        </div>
        <div *ngIf="!loading && executions.length === 0" style="text-align:center;padding:40px;color:#8b98a5;">
          暂无执行记录
        </div>
        <div *ngFor="let exec of executions" class="execution-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <span style="font-weight:600;font-size:14px;">
              执行 #{{ exec.id.substring(0, 8) }}
            </span>
            <span [class]="'status-' + exec.status" style="font-size:12px;font-weight:600;">
              {{ statusLabel(exec.status) }}
            </span>
          </div>
          <div style="font-size:12px;color:#8b98a5;display:flex;gap:16px;">
            <span>DAG: {{ exec.dag_id.substring(0, 8) }}</span>
            <span *ngIf="exec.started_at">开始: {{ exec.started_at | date:'short' }}</span>
            <span *ngIf="exec.completed_at">完成: {{ exec.completed_at | date:'short' }}</span>
          </div>
          <div *ngIf="exec.error_message" style="margin-top:8px;font-size:12px;color:#f4212e;background:rgba(244,33,46,0.1);padding:8px;border-radius:4px;">
            {{ exec.error_message }}
          </div>
          <div *ngIf="exec.node_states" style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;">
            <span *ngFor="let entry of nodeStateEntries(exec.node_states)"
                  style="font-size:11px;padding:2px 8px;border-radius:4px;"
                  [style.background]="nodeStateBg(entry.state)"
                  [style.color]="nodeStateColor(entry.state)">
              {{ entry.id }}: {{ entry.state }}
            </span>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class ExecutionListComponent implements OnInit {
  executions: DagExecution[] = [];
  loading = true;

  constructor(private dagService: DagService) {}

  ngOnInit(): void {
    this.loadExecutions();
  }

  loadExecutions(): void {
    this.loading = true;
    this.dagService.listExecutions(undefined, 50).subscribe({
      next: (execs) => {
        this.executions = execs;
        this.loading = false;
      },
      error: () => {
        this.executions = [];
        this.loading = false;
      },
    });
  }

  statusLabel(status: string): string {
    const map: Record<string, string> = {
      pending: '等待中',
      running: '运行中',
      completed: '已完成',
      partial: '部分完成',
      failed: '失败',
    };
    return map[status] || status;
  }

  nodeStateEntries(nodeStates: any): { id: string; state: string }[] {
    const states = typeof nodeStates === 'string' ? JSON.parse(nodeStates) : nodeStates;
    return Object.entries(states || {}).map(([id, state]) => ({ id, state: state as string }));
  }

  nodeStateBg(state: string): string {
    const map: Record<string, string> = {
      pending: 'rgba(139,152,165,0.15)',
      running: 'rgba(255,212,59,0.15)',
      completed: 'rgba(0,186,124,0.15)',
      failed: 'rgba(244,33,46,0.15)',
      skipped: 'rgba(83,100,113,0.15)',
    };
    return map[state] || 'rgba(139,152,165,0.15)';
  }

  nodeStateColor(state: string): string {
    const map: Record<string, string> = {
      pending: '#8b98a5',
      running: '#ffd43b',
      completed: '#00ba7c',
      failed: '#f4212e',
      skipped: '#536471',
    };
    return map[state] || '#8b98a5';
  }
}
