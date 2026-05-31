import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export interface DagNode {
  id: string;
  type: string;
  name?: string;
  config?: any;
}

export interface DagEdge {
  source: string;
  target: string;
}

export interface DagWorkflow {
  id: string;
  name: string;
  description: string;
  nodes: DagNode[] | string;
  edges: DagEdge[] | string;
  config?: any;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface DagExecution {
  id: string;
  dag_id: string;
  status: string;
  node_states: any;
  started_at: string | null;
  completed_at: string | null;
  error_message: string | null;
  created_at: string;
}

@Injectable({ providedIn: 'root' })
export class DagService {
  private baseUrl = environment.dagApiUrl;

  constructor(private http: HttpClient) {}

  createWorkflow(data: { name: string; description?: string; nodes: DagNode[]; edges: DagEdge[]; config?: any }): Observable<any> {
    return this.http.post(`${this.baseUrl}/workflows`, data);
  }

  listWorkflows(): Observable<DagWorkflow[]> {
    return this.http.get<DagWorkflow[]>(`${this.baseUrl}/workflows`);
  }

  getWorkflow(dagId: string): Observable<DagWorkflow> {
    return this.http.get<DagWorkflow>(`${this.baseUrl}/workflows/${dagId}`);
  }

  updateWorkflow(dagId: string, data: any): Observable<any> {
    return this.http.put(`${this.baseUrl}/workflows/${dagId}`, data);
  }

  deleteWorkflow(dagId: string): Observable<any> {
    return this.http.delete(`${this.baseUrl}/workflows/${dagId}`);
  }

  executeWorkflow(dagId: string): Observable<any> {
    return this.http.post(`${this.baseUrl}/workflows/${dagId}/execute`, {});
  }

  listExecutions(dagId?: string, limit = 20): Observable<DagExecution[]> {
    const params: any = { limit };
    if (dagId) params.dag_id = dagId;
    return this.http.get<DagExecution[]>(`${this.baseUrl}/executions`, { params });
  }

  getExecution(executionId: string): Observable<DagExecution> {
    return this.http.get<DagExecution>(`${this.baseUrl}/executions/${executionId}`);
  }
}
