import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export interface Dataset {
  id: string;
  name: string;
  source_format: string;
  geometry_type: string | null;
  row_count: number;
  bbox_4326: number[] | null;
  status: string;
  created_at: string;
}

export interface GeoJSONFeatureCollection {
  type: string;
  features: any[];
  bbox?: number[];
  metadata?: any;
}

@Injectable({ providedIn: 'root' })
export class IngestionService {
  private baseUrl = environment.ingestionApiUrl;

  constructor(private http: HttpClient) {}

  uploadFile(formData: FormData): Observable<any> {
    return this.http.post(`${this.baseUrl}/upload`, formData);
  }

  uploadShapefile(formData: FormData): Observable<any> {
    return this.http.post(`${this.baseUrl}/upload/shapefile`, formData);
  }

  getDataset(datasetId: string): Observable<Dataset> {
    return this.http.get<Dataset>(`${this.baseUrl}/datasets/${datasetId}`);
  }

  getFeaturesInBbox(datasetId: string, minLng: number, minLat: number,
                    maxLng: number, maxLat: number, useGcj02 = false,
                    limit = 10000): Observable<GeoJSONFeatureCollection> {
    return this.http.get<GeoJSONFeatureCollection>(
      `${this.baseUrl}/datasets/${datasetId}/features`,
      { params: { min_lng: minLng, min_lat: minLat, max_lng: maxLng, max_lat: maxLat, use_gcj02: useGcj02, limit } }
    );
  }

  exportDataset(datasetId: string, bbox?: number[], useGcj02 = false): Observable<GeoJSONFeatureCollection> {
    const params: any = { use_gcj02: useGcj02 };
    if (bbox && bbox.length === 4) {
      params.min_lng = bbox[0];
      params.min_lat = bbox[1];
      params.max_lng = bbox[2];
      params.max_lat = bbox[3];
    }
    return this.http.post<GeoJSONFeatureCollection>(`${this.baseUrl}/datasets/${datasetId}/export`, null, { params });
  }

  getUploadProgress(datasetId: string): Observable<any> {
    return this.http.get(`${this.baseUrl}/upload/progress/${datasetId}`);
  }
}
