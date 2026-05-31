import { Component, OnInit, OnDestroy, NgZone } from '@angular/core';
import { IngestionService } from '../../services/ingestion.service';
import { ServingService } from '../../services/serving.service';
import { environment } from '../../../environments/environment';
import * as L from 'leaflet';

interface PositionUpdate {
  device_id: string;
  latitude: number;
  longitude: number;
  altitude?: number;
  speed?: number;
  heading?: number;
  timestamp: number;
  metadata?: any;
}

@Component({
  selector: 'app-map-view',
  template: `
    <div class="top-bar">
      <h2>地图浏览</h2>
      <select [(ngModel)]="selectedDatasetId" (change)="onDatasetChange()" style="padding:6px 10px;background:#1a2332;border:1px solid #2f3336;border-radius:6px;color:#e7e9ea;font-size:13px;">
        <option value="">选择数据集...</option>
        <option *ngFor="let ds of datasets" [value]="ds.id">{{ ds.name }} ({{ ds.row_count }} 条)</option>
      </select>
      <label style="display:flex;align-items:center;gap:6px;font-size:13px;color:#8b98a5;">
        <input type="checkbox" [(ngModel)]="useGcj02" (change)="onDatasetChange()"> GCJ-02
      </label>
      <div style="margin-left:auto;display:flex;gap:8px;">
        <button class="btn" [class.btn-primary]="isLiveTracking" [class.btn-secondary]="!isLiveTracking"
                (click)="toggleLiveTracking()">
          {{ isLiveTracking ? '⏹ 停止实时' : '📡 实时追踪' }}
        </button>
        <button class="btn btn-secondary" *ngIf="isLiveTracking" (click)="startSimulation()">
          🚀 模拟
        </button>
        <span *ngIf="isLiveTracking" style="font-size:12px;color:#8b98a5;display:flex;align-items:center;gap:6px;">
          <span class="loading-spinner"></span>
          {{ liveDeviceCount }} 设备在线
        </span>
      </div>
    </div>
    <div class="content-area">
      <div class="map-container">
        <div id="map" style="width:100%;height:100%;"></div>
        <div class="map-toolbar">
          <button (click)="toggleSelectionMode()" [class.active]="isSelecting" title="框选区域">⬜</button>
          <button (click)="exportSelection()" [disabled]="!selectionBounds" title="导出选中区域">💾</button>
          <button (click)="clearSelection()" [disabled]="!selectionBounds" title="清除选择">✕</button>
          <button (click)="toggleLayers()" title="图层控制">📑</button>
        </div>
        <div class="selection-info" *ngIf="selectionBounds">
          <h4>框选区域</h4>
          <p>经度: {{ selectionBounds.west.toFixed(4) }} ~ {{ selectionBounds.east.toFixed(4) }}</p>
          <p>纬度: {{ selectionBounds.south.toFixed(4) }} ~ {{ selectionBounds.north.toFixed(4) }}</p>
          <p *ngIf="selectedFeatureCount >= 0">要素数量: {{ selectedFeatureCount }}</p>
          <button class="btn btn-primary" (click)="exportSelection()" style="margin-top:8px;">导出 GeoJSON</button>
        </div>
        <div *ngIf="isLiveTracking" style="position:absolute;bottom:12px;right:12px;z-index:1000;background:rgba(22,32,42,0.92);backdrop-filter:blur(8px);border:1px solid #2f3336;border-radius:10px;padding:12px 16px;max-height:300px;overflow-y:auto;min-width:200px;">
          <h4 style="color:#1d9bf0;font-size:13px;margin-bottom:8px;">实时设备</h4>
          <div *ngFor="let dev of liveDeviceList" style="display:flex;align-items:center;gap:8px;padding:4px 0;font-size:12px;border-bottom:1px solid #2f3336;">
            <span [style.color]="dev.color">●</span>
            <span style="flex:1;">{{ dev.id }}</span>
            <span style="color:#8b98a5;">{{ dev.speed?.toFixed(0) || 0 }} km/h</span>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class MapViewComponent implements OnInit, OnDestroy {
  private map!: L.Map;
  private geojsonLayer: L.GeoJSON | null = null;
  private mvtLayer: L.TileLayer | null = null;
  private selectionRectangle: L.Rectangle | null = null;

  datasets: any[] = [];
  selectedDatasetId = '';
  useGcj02 = false;
  isSelecting = false;
  selectionBounds: L.LatLngBounds | null = null;
  selectedFeatureCount = -1;

  isLiveTracking = false;
  liveDeviceCount = 0;
  liveDeviceList: { id: string; color: string; speed?: number; lat?: number; lng?: number }[] = [];

  private startLatLng: L.LatLng | null = null;
  private ws: WebSocket | null = null;
  private deviceMarkers: Map<string, L.Marker> = new Map();
  private deviceTrails: Map<string, L.Polyline> = new Map();
  private devicePositions: Map<string, L.LatLng[]> = new Map();
  private deviceColors: Map<string, string> = new Map();
  private maxTrailLength = 100;
  private reconnectTimer: any = null;

  private colorPalette = [
    '#1d9bf0', '#00ba7c', '#ffd43b', '#f91880', '#8b5cf6',
    '#f97316', '#06b6d4', '#ef4444', '#84cc16', '#ec4899',
  ];

  constructor(
    private ingestionService: IngestionService,
    private servingService: ServingService,
    private ngZone: NgZone,
  ) {}

  ngOnInit(): void {
    this.loadDatasets();
    setTimeout(() => this.initMap(), 100);
  }

  ngOnDestroy(): void {
    this.disconnectWebSocket();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    if (this.map) {
      this.map.remove();
    }
  }

  private initMap(): void {
    this.map = L.map('map', {
      center: [35.86, 104.19],
      zoom: 5,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap',
      maxZoom: 18,
    }).addTo(this.map);
  }

  private loadDatasets(): void {
    this.servingService.listLayers().subscribe({
      next: (res: any) => {
        this.datasets = res.layers || [];
      },
      error: () => {},
    });
  }

  onDatasetChange(): void {
    if (!this.selectedDatasetId) return;

    if (this.mvtLayer) {
      this.map.removeLayer(this.mvtLayer);
      this.mvtLayer = null;
    }
    if (this.geojsonLayer) {
      this.map.removeLayer(this.geojsonLayer);
      this.geojsonLayer = null;
    }

    this.mvtLayer = L.tileLayer(
      this.servingService.getTileUrl(this.selectedDatasetId),
      { maxZoom: 18, minZoom: 3 }
    );
    this.map.addLayer(this.mvtLayer!);

    this.ingestionService.getDataset(this.selectedDatasetId).subscribe({
      next: (ds: any) => {
        if (ds.bbox_4326 && ds.bbox_4326.length === 4) {
          this.map.fitBounds([
            [ds.bbox_4326[1], ds.bbox_4326[0]],
            [ds.bbox_4326[3], ds.bbox_4326[2]],
          ], { padding: [40, 40] });
        }
      },
    });

    this.loadGeojsonForBounds();
  }

  private loadGeojsonForBounds(): void {
    if (!this.selectedDatasetId) return;

    const bounds = this.map.getBounds();
    this.ingestionService.getFeaturesInBbox(
      this.selectedDatasetId,
      bounds.getWest(), bounds.getSouth(),
      bounds.getEast(), bounds.getNorth(),
      this.useGcj02, 5000,
    ).subscribe({
      next: (geojson: any) => {
        if (this.geojsonLayer) {
          this.map.removeLayer(this.geojsonLayer);
        }
        this.geojsonLayer = L.geoJSON(geojson, {
          style: { color: '#1d9bf0', weight: 2, fillColor: '#1d9bf0', fillOpacity: 0.15 },
          pointToLayer: (_feature, latlng) => L.circleMarker(latlng, {
            radius: 5, fillColor: '#1d9bf0', color: '#0d7ec4', weight: 1, fillOpacity: 0.8,
          }),
          onEachFeature: (feature, layer) => {
            if (feature.properties) {
              const content = Object.entries(feature.properties)
                .map(([k, v]) => `<b>${k}:</b> ${v}`)
                .join('<br>');
              layer.bindPopup(content, { maxWidth: 300 });
            }
          },
        }).addTo(this.map);
      },
    });
  }

  toggleSelectionMode(): void {
    this.isSelecting = !this.isSelecting;
    if (this.isSelecting) {
      this.enableSelection();
    } else {
      this.disableSelection();
    }
  }

  private enableSelection(): void {
    this.map.getContainer().style.cursor = 'crosshair';
    this.map.on('mousedown', this.onDrawStart, this);
    this.map.on('mousemove', this.onDrawMove, this);
    this.map.on('mouseup', this.onDrawEnd, this);
  }

  private disableSelection(): void {
    this.map.getContainer().style.cursor = '';
    this.map.off('mousedown', this.onDrawStart, this);
    this.map.off('mousemove', this.onDrawMove, this);
    this.map.off('mouseup', this.onDrawEnd, this);
  }

  private onDrawStart(e: L.LeafletMouseEvent): void {
    this.startLatLng = e.latlng;
    if (this.selectionRectangle) {
      this.map.removeLayer(this.selectionRectangle);
      this.selectionRectangle = null;
    }
    this.map.dragging.disable();
  }

  private onDrawMove(e: L.LeafletMouseEvent): void {
    if (!this.startLatLng) return;
    const bounds = L.latLngBounds(this.startLatLng, e.latlng);
    if (this.selectionRectangle) {
      this.selectionRectangle.setBounds(bounds);
    } else {
      this.selectionRectangle = L.rectangle(bounds, {
        color: '#1d9bf0', weight: 2, fillColor: '#1d9bf0', fillOpacity: 0.1, dashArray: '5, 5',
      }).addTo(this.map);
    }
  }

  private onDrawEnd(e: L.LeafletMouseEvent): void {
    if (!this.startLatLng) return;
    this.map.dragging.enable();
    this.selectionBounds = L.latLngBounds(this.startLatLng, e.latlng);
    this.startLatLng = null;
    this.isSelecting = false;
    this.disableSelection();
    this.ngZone.run(() => this.countFeaturesInSelection());
  }

  private countFeaturesInSelection(): void {
    if (!this.selectionBounds || !this.selectedDatasetId) {
      this.selectedFeatureCount = -1;
      return;
    }
    this.ingestionService.getFeaturesInBbox(
      this.selectedDatasetId,
      this.selectionBounds.getWest(), this.selectionBounds.getSouth(),
      this.selectionBounds.getEast(), this.selectionBounds.getNorth(),
      this.useGcj02, 1,
    ).subscribe({
      next: (res: any) => {
        this.selectedFeatureCount = res.metadata?.count ?? res.features?.length ?? 0;
      },
    });
  }

  exportSelection(): void {
    if (!this.selectionBounds || !this.selectedDatasetId) return;
    this.ingestionService.exportDataset(
      this.selectedDatasetId,
      [
        this.selectionBounds.getWest(), this.selectionBounds.getSouth(),
        this.selectionBounds.getEast(), this.selectionBounds.getNorth(),
      ],
      this.useGcj02,
    ).subscribe({
      next: (geojson: any) => {
        const blob = new Blob([JSON.stringify(geojson, null, 2)], { type: 'application/geo+json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `export_${this.selectedDatasetId}.geojson`;
        a.click();
        URL.revokeObjectURL(url);
      },
    });
  }

  clearSelection(): void {
    if (this.selectionRectangle) {
      this.map.removeLayer(this.selectionRectangle);
      this.selectionRectangle = null;
    }
    this.selectionBounds = null;
    this.selectedFeatureCount = -1;
  }

  toggleLayers(): void {
    this.loadGeojsonForBounds();
  }

  toggleLiveTracking(): void {
    if (this.isLiveTracking) {
      this.disconnectWebSocket();
      this.isLiveTracking = false;
    } else {
      this.connectWebSocket();
      this.isLiveTracking = true;
    }
  }

  startSimulation(): void {
    const wsBase = environment.servingApiUrl.replace(/^http/, 'ws');
    const httpBase = environment.servingApiUrl;

    fetch(`${httpBase}/simulation/start?devices=10`, { method: 'POST' }).catch(() => {});
  }

  private connectWebSocket(): void {
    const wsUrl = environment.servingApiUrl.replace(/^http/, 'ws') + '/ws/positions';

    this.ws = new WebSocket(wsUrl);

    this.ws.onopen = () => {
      console.log('WebSocket connected for live tracking');
    };

    this.ws.onmessage = (event) => {
      const lines = event.data.split('\n').filter((l: string) => l.trim());
      for (const line of lines) {
        try {
          const update: PositionUpdate = JSON.parse(line);
          this.handlePositionUpdate(update);
        } catch (e) {}
      }
    };

    this.ws.onclose = () => {
      console.log('WebSocket disconnected');
      if (this.isLiveTracking) {
        this.reconnectTimer = setTimeout(() => this.connectWebSocket(), 3000);
      }
    };

    this.ws.onerror = () => {
      this.ws?.close();
    };
  }

  private disconnectWebSocket(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    this.deviceMarkers.forEach(marker => this.map.removeLayer(marker));
    this.deviceMarkers.clear();

    this.deviceTrails.forEach(trail => this.map.removeLayer(trail));
    this.deviceTrails.clear();

    this.devicePositions.clear();
    this.deviceColors.clear();
    this.liveDeviceCount = 0;
    this.liveDeviceList = [];
  }

  private handlePositionUpdate(update: PositionUpdate): void {
    this.ngZone.run(() => {
      const { device_id, latitude, longitude, speed, heading } = update;
      const latlng = L.latLng(latitude, longitude);

      if (!this.deviceColors.has(device_id)) {
        const colorIdx = this.deviceColors.size % this.colorPalette.length;
        this.deviceColors.set(device_id, this.colorPalette[colorIdx]);
      }
      const color = this.deviceColors.get(device_id)!;

      if (this.deviceMarkers.has(device_id)) {
        const marker = this.deviceMarkers.get(device_id)!;
        marker.setLatLng(latlng);

        const icon = this.createDeviceIcon(device_id, color, heading);
        marker.setIcon(icon);
      } else {
        const icon = this.createDeviceIcon(device_id, color, heading);
        const marker = L.marker(latlng, { icon }).addTo(this.map);
        marker.bindPopup(`<b>${device_id}</b><br>速度: ${speed?.toFixed(1) || 0} km/h`);
        this.deviceMarkers.set(device_id, marker);
      }

      if (!this.devicePositions.has(device_id)) {
        this.devicePositions.set(device_id, []);
      }
      const positions = this.devicePositions.get(device_id)!;
      positions.push(latlng);
      if (positions.length > this.maxTrailLength) {
        positions.shift();
      }

      if (this.deviceTrails.has(device_id)) {
        const trail = this.deviceTrails.get(device_id)!;
        trail.setLatLngs(positions);
      } else {
        const trail = L.polyline(positions, {
          color, weight: 3, opacity: 0.6, smoothFactor: 1,
        }).addTo(this.map);
        this.deviceTrails.set(device_id, trail);
      }

      this.liveDeviceCount = this.deviceMarkers.size;
      this.updateDeviceList(update);
    });
  }

  private createDeviceIcon(deviceId: string, color: string, heading?: number): L.DivIcon {
    const rotation = heading ? `transform:rotate(${heading}deg)` : '';
    return L.divIcon({
      className: '',
      html: `<div style="position:relative;">
        <div style="width:14px;height:14px;background:${color};border:2px solid white;border-radius:50%;box-shadow:0 0 6px ${color};"></div>
        <div style="position:absolute;top:-2px;left:5px;width:0;height:0;border-left:3px solid transparent;border-right:3px solid transparent;border-bottom:8px solid ${color};${rotation};transform-origin:3px 10px;"></div>
      </div>`,
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });
  }

  private updateDeviceList(update: PositionUpdate): void {
    const existing = this.liveDeviceList.find(d => d.id === update.device_id);
    if (existing) {
      existing.speed = update.speed;
      existing.lat = update.latitude;
      existing.lng = update.longitude;
    } else {
      this.liveDeviceList.push({
        id: update.device_id,
        color: this.deviceColors.get(update.device_id) || '#1d9bf0',
        speed: update.speed,
        lat: update.latitude,
        lng: update.longitude,
      });
    }
  }
}
