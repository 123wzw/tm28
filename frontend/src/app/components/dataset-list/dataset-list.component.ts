import { Component, OnInit } from '@angular/core';
import { IngestionService, Dataset } from '../../services/ingestion.service';
import { Router } from '@angular/router';

@Component({
  selector: 'app-dataset-list',
  template: `
    <div class="top-bar">
      <h2>数据集</h2>
      <button class="btn btn-primary" (click)="router.navigate(['/upload'])">+ 上传新数据</button>
    </div>
    <div class="content-area">
      <div class="dataset-list">
        <div *ngIf="loading" style="text-align:center;padding:40px;">
          <span class="loading-spinner"></span> 加载中...
        </div>
        <div *ngIf="!loading && datasets.length === 0" style="text-align:center;padding:40px;color:#8b98a5;">
          暂无数据集，请先上传数据
        </div>
        <div *ngFor="let ds of datasets" class="dataset-card" (click)="viewOnMap(ds)">
          <div class="header">
            <span class="name">{{ ds.name }}</span>
            <span class="status" [class]="ds.status">{{ ds.status }}</span>
          </div>
          <div class="meta">
            <span>格式: {{ ds.source_format }}</span>
            <span>类型: {{ ds.geometry_type || '未知' }}</span>
            <span>要素: {{ ds.row_count }}</span>
            <span>{{ ds.created_at | date:'short' }}</span>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class DatasetListComponent implements OnInit {
  datasets: Dataset[] = [];
  loading = true;

  constructor(
    private ingestionService: IngestionService,
    public router: Router,
  ) {}

  ngOnInit(): void {
    this.loadDatasets();
  }

  private loadDatasets(): void {
    this.loading = true;
    this.ingestionService.getDataset('').subscribe({
      next: () => { this.loading = false; },
      error: () => { this.datasets = []; this.loading = false; },
    });
  }

  viewOnMap(ds: Dataset): void {
    this.router.navigate(['/map']);
  }
}
