import React from 'react';
import { Handle, Position, NodeProps } from 'reactflow';

export default function DataSourceNode({ data, selected }: NodeProps) {
  return (
    <div style={{
      background: '#16202a',
      border: selected ? '2px solid #00ba7c' : '1px solid #2f3336',
      borderRadius: 10,
      padding: '12px 16px',
      minWidth: 180,
      boxShadow: selected ? '0 0 12px rgba(0,186,124,0.3)' : 'none',
    }}>
      <Handle type="source" position={Position.Right}
        style={{ background: '#00ba7c', width: 10, height: 10, border: '2px solid #16202a' }} />

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <div style={{
          width: 28, height: 28, borderRadius: 6,
          background: 'rgba(0,186,124,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 14,
        }}>📥</div>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#e7e9ea' }}>{data.label}</div>
          <div style={{ fontSize: 10, color: '#00ba7c' }}>数据源</div>
        </div>
      </div>

      {data.config?.source_type && (
        <div style={{ fontSize: 11, color: '#8b98a5', padding: '4px 8px', background: '#1a2332', borderRadius: 4, marginTop: 4 }}>
          类型: {data.config.source_type}
        </div>
      )}
      {data.config?.crs && (
        <div style={{ fontSize: 11, color: '#8b98a5', padding: '4px 8px', background: '#1a2332', borderRadius: 4, marginTop: 4 }}>
          坐标系: {data.config.crs}
        </div>
      )}
    </div>
  );
}
