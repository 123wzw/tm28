import React from 'react';
import { Handle, Position, NodeProps } from 'reactflow';

export default function OutputNode({ data, selected }: NodeProps) {
  return (
    <div style={{
      background: '#16202a',
      border: selected ? '2px solid #f91880' : '1px solid #2f3336',
      borderRadius: 10,
      padding: '12px 16px',
      minWidth: 180,
      boxShadow: selected ? '0 0 12px rgba(249,24,128,0.3)' : 'none',
    }}>
      <Handle type="target" position={Position.Left}
        style={{ background: '#f91880', width: 10, height: 10, border: '2px solid #16202a' }} />

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <div style={{
          width: 28, height: 28, borderRadius: 6,
          background: 'rgba(249,24,128,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 14,
        }}>📤</div>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#e7e9ea' }}>{data.label}</div>
          <div style={{ fontSize: 10, color: '#f91880' }}>输出</div>
        </div>
      </div>

      {data.config?.output_type && (
        <div style={{ fontSize: 11, color: '#8b98a5', padding: '4px 8px', background: '#1a2332', borderRadius: 4, marginTop: 4 }}>
          格式: {data.config.output_type}
        </div>
      )}
      {data.config?.destination && (
        <div style={{ fontSize: 11, color: '#8b98a5', padding: '4px 8px', background: '#1a2332', borderRadius: 4, marginTop: 4 }}>
          目标: {data.config.destination}
        </div>
      )}
    </div>
  );
}
