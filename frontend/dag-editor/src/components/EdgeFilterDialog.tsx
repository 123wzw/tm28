import React, { useState } from 'react';
import { Edge } from 'reactflow';

interface FilterCondition {
  field: string;
  operator: string;
  value: string;
}

interface Props {
  edge: Edge;
  onSave: (conditions: FilterCondition[]) => void;
  onClose: () => void;
}

const OPERATORS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'not_contains', 'is_null', 'is_not_null'];

export default function EdgeFilterDialog({ edge, onSave, onClose }: Props) {
  const existingConditions: FilterCondition[] = edge.data?.filterConditions || [];
  const [conditions, setConditions] = useState<FilterCondition[]>(
    existingConditions.length > 0 ? existingConditions : [{ field: '', operator: 'eq', value: '' }]
  );

  const addCondition = () => {
    setConditions([...conditions, { field: '', operator: 'eq', value: '' }]);
  };

  const removeCondition = (index: number) => {
    setConditions(conditions.filter((_, i) => i !== index));
  };

  const updateCondition = (index: number, key: keyof FilterCondition, val: string) => {
    const updated = [...conditions];
    updated[index] = { ...updated[index], [key]: val };
    setConditions(updated);
  };

  const handleSave = () => {
    const validConditions = conditions.filter((c) => c.field.trim() !== '');
    onSave(validConditions);
  };

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 9999,
    }}>
      <div style={{
        background: '#16202a', border: '1px solid #2f3336', borderRadius: 12,
        padding: 24, width: 480, maxHeight: '80vh', overflowY: 'auto',
        boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
      }}>
        <h3 style={{ color: '#e7e9ea', fontSize: 16, marginBottom: 4 }}>边过滤条件</h3>
        <p style={{ color: '#536471', fontSize: 12, marginBottom: 16 }}>
          边: {edge.source} → {edge.target} &nbsp;|&nbsp; 双击边可编辑
        </p>

        {conditions.map((cond, index) => (
          <div key={index} style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>
            <input
              value={cond.field}
              onChange={(e) => updateCondition(index, 'field', e.target.value)}
              placeholder="字段名"
              style={inputStyle}
            />
            <select
              value={cond.operator}
              onChange={(e) => updateCondition(index, 'operator', e.target.value)}
              style={{ ...inputStyle, width: 120 }}
            >
              {OPERATORS.map((op) => (
                <option key={op} value={op}>{op}</option>
              ))}
            </select>
            <input
              value={cond.value}
              onChange={(e) => updateCondition(index, 'value', e.target.value)}
              placeholder="值"
              style={inputStyle}
              disabled={cond.operator === 'is_null' || cond.operator === 'is_not_null'}
            />
            <button onClick={() => removeCondition(index)} style={removeBtnStyle}>✕</button>
          </div>
        ))}

        <button onClick={addCondition} style={{
          background: 'transparent', border: '1px dashed #2f3336', borderRadius: 6,
          color: '#536471', padding: '6px 12px', cursor: 'pointer', width: '100%',
          fontSize: 12, marginBottom: 16,
        }}>
          + 添加条件
        </button>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onClose} style={cancelBtnStyle}>取消</button>
          <button onClick={handleSave} style={saveBtnStyle}>保存</button>
        </div>
      </div>
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  flex: 1, padding: '8px 10px', background: '#1a2332',
  border: '1px solid #2f3336', borderRadius: 6, color: '#e7e9ea', fontSize: 12,
  outline: 'none',
};

const removeBtnStyle: React.CSSProperties = {
  background: 'transparent', border: 'none', color: '#f91880', cursor: 'pointer',
  padding: '4px 8px', fontSize: 14,
};

const cancelBtnStyle: React.CSSProperties = {
  padding: '8px 16px', background: '#1a2332', border: '1px solid #2f3336',
  borderRadius: 6, color: '#8b98a5', cursor: 'pointer', fontSize: 13,
};

const saveBtnStyle: React.CSSProperties = {
  padding: '8px 16px', background: '#1d9bf0', border: 'none',
  borderRadius: 6, color: 'white', cursor: 'pointer', fontSize: 13, fontWeight: 600,
};
