import React from 'react';
import { Handle, Position, NodeProps } from 'reactflow';

export default function TransformNode({ data, selected }: NodeProps) {
  return (
    <div style={{
      background: '#16202a',
      border: selected ? '2px solid #ffd43b' : '1px solid #2f3336',
      borderRadius: 10,
      padding: '12px 16px',
      minWidth: 180,
      boxShadow: selected ? '0 0 12px rgba(255,212,59,0.3)' : 'none',
    }}>
      <Handle type="target" position={Position.Left}
        style={{ background: '#ffd43b', width: 10, height: 10, border: '2px solid #16202a' }} />
      <Handle type="source" position={Position.Right}
        style={{ background: '#ffd43b', width: 10, height: 10, border: '2px solid #16202a' }} />

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <div style={{
          width: 28, height: 28, borderRadius: 6,
          background: 'rgba(255,212,59,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 14,
        }}>🔄</div>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#e7e9ea' }}>{data.label}</div>
          <div style={{ fontSize: 10, color: '#ffd43b' }}>转换</div>
        </div>
      </div>

      {data.config?.transform_type && (
        <div style={{ fontSize: 11, color: '#8b98a5', padding: '4px 8px', background: '#1a2332', borderRadius: 4, marginTop: 4 }}>
          操作: {data.config.transform_type}
        </div>
      )}
      {data.config?.params && Object.keys(data.config.params).length > 0 && (
        <div style={{ fontSize: 11, color: '#536471', padding: '4px 8px', background: '#1a2332', borderRadius: 4, marginTop: 4 }}>
          参数: {Object.keys(data.config.params).join(', ')}
        </div>
      )}
    </div>
  );
}
