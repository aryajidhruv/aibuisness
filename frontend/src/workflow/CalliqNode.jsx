import { Handle, Position } from '@xyflow/react'
import { CATEGORY_STYLE, HANDLE_COLOR, HANDLE_LABEL, ICONS } from './presentation'

const RUN_COLOR = { running: '#f59e0b', completed: '#10b981', failed: '#ef4444', skipped: '#475569' }

// One renderer for every node type: look and handles come from the catalog, not from per-type components
export default function CalliqNode({ data, selected }) {
  const style = CATEGORY_STYLE[data.category] || CATEGORY_STYLE.action
  const border = selected ? '#f59e0b' : data.error ? '#ef4444' : RUN_COLOR[data.runStatus] || style.color
  const outputs = data.outputs

  return (
    <div style={{
      background: '#0f1622', border: `2px solid ${border}`, borderRadius: '10px', minWidth: '200px',
      boxShadow: data.runStatus === 'running' ? `0 0 0 3px ${RUN_COLOR.running}33` : '0 10px 25px -5px rgba(0,0,0,0.7)',
      cursor: 'pointer', position: 'relative', opacity: data.runStatus === 'skipped' ? 0.55 : 1,
    }}>
      {data.hasInput && <Handle type="target" position={Position.Left} style={{ background: style.color, width: 10, height: 10, left: -6 }} />}

      <div style={{ background: style.tint, padding: '6px 12px', borderRadius: '8px 8px 0 0', display: 'flex', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 10, color: style.text, fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: 1 }}>{style.tag}</span>
        {data.runStatus && <span style={{ fontSize: 10, color: RUN_COLOR[data.runStatus] }}>{data.runStatus === 'running' ? '⏳' : data.runStatus === 'completed' ? '✓' : data.runStatus === 'failed' ? '✕' : '–'}</span>}
      </div>

      <div style={{ padding: '10px 12px', minHeight: outputs.length > 1 ? outputs.length * 22 : 0 }}>
        <div style={{ fontWeight: 'bold', fontSize: 14, color: '#fff', marginBottom: 4 }}>{ICONS[data.nodeType] || '⚙️'} {data.label}</div>
        <div style={{ fontSize: 11, color: data.error ? '#f87171' : '#64748b', maxWidth: 170 }}>{data.error || data.subtitle || 'Click to configure'}</div>
      </div>

      {outputs.map((handle, i) => {
        const top = outputs.length === 1 ? '50%' : `${((i + 1) / (outputs.length + 1)) * 100}%`
        const color = HANDLE_COLOR[handle] || style.color
        return (
          <div key={handle}>
            {outputs.length > 1 && (
              <span style={{ position: 'absolute', right: 14, top, transform: 'translateY(-50%)', fontSize: 9, fontWeight: 'bold', color }}>{HANDLE_LABEL[handle] ?? handle}</span>
            )}
            <Handle id={handle} type="source" position={Position.Right} style={{ background: color, width: 10, height: 10, right: -6, top }} />
          </div>
        )
      })}
    </div>
  )
}
