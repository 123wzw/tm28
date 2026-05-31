import { NgModule } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';
import { HttpClientModule } from '@angular/common/http';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { RouterModule, Routes } from '@angular/router';

import { AppComponent } from './app.component';
import { MapViewComponent } from './components/map-view/map-view.component';
import { DataUploadComponent } from './components/data-upload/data-upload.component';
import { DatasetListComponent } from './components/dataset-list/dataset-list.component';
import { DagEditorWrapperComponent } from './components/dag-editor-wrapper/dag-editor-wrapper.component';

const routes: Routes = [
  { path: '', redirectTo: 'map', pathMatch: 'full' },
  { path: 'map', component: MapViewComponent },
  { path: 'upload', component: DataUploadComponent },
  { path: 'datasets', component: DatasetListComponent },
  { path: 'dag', component: DagEditorWrapperComponent },
];

@NgModule({
  declarations: [
    AppComponent,
    MapViewComponent,
    DataUploadComponent,
    DatasetListComponent,
    DagEditorWrapperComponent,
  ],
  imports: [
    BrowserModule,
    HttpClientModule,
    FormsModule,
    ReactiveFormsModule,
    RouterModule.forRoot(routes),
  ],
  providers: [],
  bootstrap: [AppComponent],
})
export class AppModule {}
