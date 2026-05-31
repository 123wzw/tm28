import { Component } from '@angular/core';
import { Router } from '@angular/router';

@Component({
  selector: 'app-root',
  template: `
    <div class="app-container">
      <div class="sidebar">
        <div class="sidebar-header">
          <div class="logo">G</div>
          <h1>GeoETL</h1>
        </div>
        <nav class="sidebar-nav">
          <button class="nav-item" [class.active]="isActive('/map')" (click)="navigate('/map')">
            <span class="icon">🗺</span> 地图浏览
          </button>
          <button class="nav-item" [class.active]="isActive('/upload')" (click)="navigate('/upload')">
            <span class="icon">📤</span> 数据上传
          </button>
          <button class="nav-item" [class.active]="isActive('/datasets')" (click)="navigate('/datasets')">
            <span class="icon">📁</span> 数据集
          </button>
          <button class="nav-item" [class.active]="isActive('/dag')" (click)="navigate('/dag')">
            <span class="icon">🔀</span> DAG 编排
          </button>
        </nav>
      </div>
      <div class="main-content">
        <router-outlet></router-outlet>
      </div>
    </div>
  `,
})
export class AppComponent {
  constructor(private router: Router) {}

  isActive(path: string): boolean {
    return this.router.url === path;
  }

  navigate(path: string): void {
    this.router.navigate([path]);
  }
}
