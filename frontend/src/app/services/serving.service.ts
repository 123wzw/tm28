import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export interface LayerInfo {
  id: string;
  name: string;
  source_format: string;
  geometry_type: string | null;
  row_count: number;
  status: string;
}

@Injectable({ providedIn: 'root' })
export class ServingService {
  private baseUrl = environment.servingApiUrl;

  constructor(private http: HttpClient) {}

  getTileUrl(layerName: string): string {
    return `${this.baseUrl}/tiles/${layerName}/{z}/{x}/{y}`;
  }

  getGeojson(datasetId: string, minLng: number, minLat: number,
             maxLng: number, maxLat: number, gcj02 = false,
             limit = 10000): Observable<any> {
    return this.http.get(`${this.baseUrl}/geojson`, {
      params: { dataset_id: datasetId, min_lng: minLng, min_lat: minLat, max_lng: maxLng, max_lat: maxLat, gcj02, limit },
    });
  }

  listLayers(): Observable<any> {
    return this.http.get(`${this.baseUrl}/layers`);
  }
}
