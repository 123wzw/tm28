import { Component, OnDestroy } from '@angular/core';
import { IngestionService } from '../../services/ingestion.service';
import { interval, Subscription } from 'rxjs';
import { switchMap, takeWhile } from 'rxjs/operators';

@Component({
  selector: 'app-data-upload',
  template: `
    <div class="top-bar">
      <h2>数据上传</h2>
    </div>
    <div class="content-area">
      <div class="upload-panel">
        <div class="upload-zone"
             [class.dragover]="isDragOver"
             (dragover)="onDragOver($event)"
             (dragleave)="onDragLeave($event)"
             (drop)="onDrop($event)"
             (click)="fileInput.click()">
          <div class="icon">📁</div>
          <p>拖拽文件到此处或点击选择</p>
          <p class="formats">支持 Shapefile (.shp/.shx/.dbf/.prj)、GeoJSON (.geojson/.json)、CSV (.csv)</p>
          <input #fileInput type="file" hidden multiple
                 accept=".shp,.shx,.dbf,.prj,.cpg,.geojson,.json,.csv"
                 (change)="onFileSelect($event)">
        </div>

        <div *ngIf="selectedFiles.length > 0" style="margin-top:20px;">
          <h3 style="margin-bottom:12px;font-size:15px;">已选文件</h3>
          <div *ngFor="let f of selectedFiles" style="padding:8px 12px;background:#1a2332;border-radius:6px;margin-bottom:4px;font-size:13px;display:flex;justify-content:space-between;">
            <span>{{ f.name }}</span>
            <span style="color:#8b98a5;">{{ formatSize(f.size) }}</span>
          </div>
        </div>

        <div style="margin-top:20px;">
          <div class="form-group">
            <label>数据集名称</label>
            <input type="text" [(ngModel)]="datasetName" placeholder="输入数据集名称">
          </div>

          <div class="form-row">
            <div class="form-group">
              <label>源坐标系</label>
              <select [(ngModel)]="sourceCrs">
                <option value="EPSG:4326">WGS84 (EPSG:4326)</option>
                <option value="EPSG:4490">CGCS2000 (EPSG:4490)</option>
                <option value="EPSG:3857">Web Mercator (EPSG:3857)</option>
              </select>
            </div>
            <div class="form-group">
              <label>目标坐标系</label>
              <select [(ngModel)]="targetCrs">
                <option value="EPSG:4326">WGS84 (EPSG:4326)</option>
                <option value="GCJ-02">GCJ-02 (火星坐标系)</option>
              </select>
            </div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label>批量大小 (内存控制)</label>
              <select [(ngModel)]="batchSize">
                <option [value]="500">500 条/批 (低内存)</option>
                <option [value]="1000">1000 条/批</option>
                <option [value]="2000">2000 条/批 (默认)</option>
                <option [value]="5000">5000 条/批 (高内存)</option>
              </select>
            </div>
            <div class="form-group">
              <label>最大上传大小</label>
              <span style="padding:8px 12px;display:inline-block;">10 GB</span>
            </div>
          </div>

          <div *ngIf="isCsvFile()" class="form-row">
            <div class="form-group">
              <label>经度列名</label>
              <input type="text" [(ngModel)]="lngCol" placeholder="lng">
            </div>
            <div class="form-group">
              <label>纬度列名</label>
              <input type="text" [(ngModel)]="latCol" placeholder="lat">
            </div>
          </div>

          <div class="checkbox-group">
            <input type="checkbox" [(ngModel)]="convertToGcj02" id="gcj02">
            <label for="gcj02">转换坐标为 GCJ-02（火星坐标系）</label>
          </div>

          <button class="btn btn-primary" style="width:100%;padding:12px;"
                  [disabled]="isUploading || !datasetName || selectedFiles.length === 0"
                  (click)="upload()">
            <span *ngIf="!isUploading">开始上传</span>
            <span *ngIf="isUploading"><span class="loading-spinner"></span> 上传中...</span>
          </button>
        </div>

        <div *ngIf="isUploading && currentDatasetId" style="margin-top:20px;background:#16202a;border:1px solid #2f3336;border-radius:8px;padding:16px;">
          <div style="display:flex;justify-content:space-between;margin-bottom:8px;">
            <span style="font-size:13px;font-weight:600;">处理进度</span>
            <span style="font-size:13px;color:#1d9bf0;font-weight:600;">{{ progress.percent || 0 }}%</span>
          </div>
          <div style="width:100%;height:8px;background:#1a2332;border-radius:4px;overflow:hidden;margin-bottom:8px;">
            <div style="height:100%;background:linear-gradient(90deg,#1d9bf0,#00ba7c);width:{{ progress.percent || 0 }}%;transition:width 0.3s;"></div>
          </div>
          <div style="font-size:12px;color:#8b98a5;display:flex;justify-content:space-between;">
            <span>批次: {{ progress.batch || 0 }}</span>
            <span>已处理: {{ progress.processed || 0 }} / {{ progress.total || '?' }} 条</span>
          </div>
        </div>

        <div *ngIf="uploadResult" style="margin-top:20px;background:rgba(0,186,124,0.1);border:1px solid rgba(0,186,124,0.3);border-radius:8px;padding:16px;">
          <h4 style="color:#00ba7c;margin-bottom:8px;">上传成功</h4>
          <p style="font-size:13px;">数据集 ID: {{ uploadResult.dataset_id }}</p>
          <p style="font-size:13px;">要素数量: {{ uploadResult.feature_count }}</p>
          <p style="font-size:13px;" *ngIf="uploadResult.bbox">边界范围: {{ uploadResult.bbox | json }}</p>
        </div>

        <div *ngIf="uploadError" style="margin-top:20px;background:rgba(244,33,46,0.1);border:1px solid rgba(244,33,46,0.3);border-radius:8px;padding:16px;">
          <h4 style="color:#f4212e;margin-bottom:8px;">上传失败</h4>
          <p style="font-size:13px;">{{ uploadError }}</p>
        </div>
      </div>
    </div>
  `,
})
export class DataUploadComponent implements OnDestroy {
  selectedFiles: File[] = [];
  isDragOver = false;
  datasetName = '';
  sourceCrs = 'EPSG:4326';
  targetCrs = 'EPSG:4326';
  convertToGcj02 = false;
  lngCol = 'lng';
  latCol = 'lat';
  batchSize = 2000;
  isUploading = false;
  uploadResult: any = null;
  uploadError: string | null = null;
  currentDatasetId: string | null = null;

  progress: any = {
    percent: 0,
    batch: 0,
    processed: 0,
    total: 0,
  };

  private progressSubscription: Subscription | null = null;

  constructor(private ingestionService: IngestionService) {}

  ngOnDestroy(): void {
    this.stopProgressPolling();
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver = true;
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver = false;
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver = false;
    if (event.dataTransfer?.files) {
      this.selectedFiles = Array.from(event.dataTransfer.files);
    }
  }

  onFileSelect(event: any): void {
    if (event.target.files) {
      this.selectedFiles = Array.from(event.target.files);
    }
  }

  isCsvFile(): boolean {
    return this.selectedFiles.some(f => f.name.toLowerCase().endsWith('.csv'));
  }

  formatSize(bytes: number): string {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  }

  upload(): void {
    if (this.selectedFiles.length === 0 || !this.datasetName) return;

    this.isUploading = true;
    this.uploadResult = null;
    this.uploadError = null;
    this.progress = { percent: 0, batch: 0, processed: 0, total: 0 };
    this.currentDatasetId = null;

    const hasShp = this.selectedFiles.some(f => f.name.toLowerCase().endsWith('.shp'));

    if (hasShp) {
      const formData = new FormData();
      this.selectedFiles.forEach(f => formData.append('files', f));
      formData.append('name', this.datasetName);
      formData.append('source_crs', this.sourceCrs);
      formData.append('convert_to_gcj02', String(this.convertToGcj02));
      formData.append('batch_size', String(this.batchSize));

      this.ingestionService.uploadShapefile(formData).subscribe({
        next: (res) => this.handleUploadSuccess(res),
        error: (err) => this.handleUploadError(err),
      });
    } else {
      const formData = new FormData();
      formData.append('file', this.selectedFiles[0]);
      formData.append('name', this.datasetName);
      formData.append('source_crs', this.sourceCrs);
      formData.append('target_crs', this.targetCrs);
      formData.append('convert_to_gcj02', String(this.convertToGcj02));
      formData.append('batch_size', String(this.batchSize));

      this.ingestionService.uploadFile(formData).subscribe({
        next: (res) => this.handleUploadSuccess(res),
        error: (err) => this.handleUploadError(err),
      });
    }

    setTimeout(() => {
      if (this.isUploading && this.currentDatasetId) {
        this.startProgressPolling(this.currentDatasetId);
      }
    }, 2000);
  }

  private handleUploadSuccess(res: any): void {
    this.uploadResult = res;
    this.isUploading = false;
    this.stopProgressPolling();
    this.progress = { percent: 100, batch: this.progress.batch, processed: res.feature_count, total: res.feature_count };
  }

  private handleUploadError(err: any): void {
    this.uploadError = err.error?.detail || err.message || '上传失败';
    this.isUploading = false;
    this.stopProgressPolling();
  }

  private startProgressPolling(datasetId: string): void {
    this.stopProgressPolling();

    this.progressSubscription = interval(2000).pipe(
      switchMap(() => this.ingestionService.getUploadProgress(datasetId)),
      takeWhile(() => this.isUploading, true)
    ).subscribe({
      next: (prog) => {
        this.progress = prog;
        if (this.isUploading && !this.currentDatasetId && prog.dataset_id) {
          this.currentDatasetId = prog.dataset_id;
        }
        if (prog.status === 'completed' || prog.status === 'error') {
          this.stopProgressPolling();
        }
      },
      error: () => {},
    });
  }

  private stopProgressPolling(): void {
    if (this.progressSubscription) {
      this.progressSubscription.unsubscribe();
      this.progressSubscription = null;
    }
  }
}
