import { Component } from '@angular/core';

@Component({
  selector: 'app-dag-editor-wrapper',
  template: `
    <div style="width:100%;height:100%;position:relative;">
      <iframe
        src="/dag-editor/index.html"
        style="width:100%;height:100%;border:none;"
        title="DAG Editor"
      ></iframe>
    </div>
  `,
})
export class DagEditorWrapperComponent {}
