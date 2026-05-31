import React from 'react';

interface Props {
  dagName: string;
  setDagName: (name: string) => void;
  onSave: () => void;
  onExecute: () => void;
  onDelete: () => void;
  onClear: () => void;
  selectedDagId: string | null;
  isExecuting: boolean;
}

export default function Toolbar({
  dagName, setDagName, onSave, onExecute, onDelete, onClear,
  selectedDagId, isExecuting,
}: Props) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 12,
      padding: '10px 16px', background: '#16202a',
      borderBottom: '1px solid #2f3336',
    }}>
      <input
        value={dagName}
        onChange={(e) => setDagName(e.target.value)}
        style={{
          padding: '6px 12px', background: '#1a2332',
          border: '1px solid #2f3336', borderRadius: 6,
          color: '#e7e9ea', fontSize: 14, fontWeight: 600, width: 200,
          outline: 'none',
        }}
      />

      <div style={{ flex: 1 }} />

      <button onClick={onSave} style={primaryBtn}>💾 保存</button>
      <button onClick={onExecute} disabled={!selectedDagId || isExecuting}
        style={{
          ...primaryBtn,
          opacity: (!selectedDagId || isExecuting) ? 0.5 : 1,
          background: isExecuting ? '#ffd43b' : '#00ba7c',
          color: isExecuting ? '#16202a' : 'white',
        }}>
        {isExecuting ? '⏳ 执行中...' : '▶ 执行'}
      </button>
      <button onClick={onDelete} disabled={!selectedDagId}
        style={{ ...secondaryBtn, opacity: !selectedDagId ? 0.5 : 1 }}>
        🗑 删除
      </button>
      <button onClick={onClear} style={secondaryBtn}>🧹 清空</button>
    </div>
  );
}

const primaryBtn: React.CSSProperties = {
  padding: '6px 14px', border: 'none', borderRadius: 6,
  fontSize: 13, fontWeight: 600, cursor: 'pointer',
  background: '#1d9bf0', color: 'white',
};

const secondaryBtn: React.CSSProperties = {
  padding: '6px 14px', border: '1px solid #2f3336', borderRadius: 6,
  fontSize: 13, cursor: 'pointer', background: '#1a2332', color: '#8b98a5',
};
