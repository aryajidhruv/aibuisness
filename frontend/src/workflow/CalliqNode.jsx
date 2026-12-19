import { Handle, Position } from '@xyflow/react'
import { CATEGORY_STYLE, HANDLE_LABEL, ICONS } from './presentation'

const RUN_GLYPH = { running: '…', completed: '✓', failed: '✕', skipped: '–' }

// One renderer for every node type: look and handles come from the catalog, not from per-type components.
// Hairline rectangle, mono header, corner ticks, square handles.
export default function CalliqNode({ data, selected }) {
  const style = CATEGORY_STYLE[data.category] || CATEGORY_STYLE.action
  const live = data.runStatus === 'running' || data.runStatus === 'completed'
  const border = selected ? 'var(--text)' : data.error ? '#ff6b5e' : live ? 'var(--accent)' : 'var(--rule)'
  const outputs = data.outputs
  const tick = { position: 'absolute', width: 7, height: 7, borderColor: border, borderStyle: 'solid', borderWidth: 0 }

  return (
    <div className={data.runStatus === 'running' ? 'wf-node-running' : ''} style={{
      background: 'var(--bg)', border: `1px solid ${border}`, borderRadius: 0, minWidth: 200, color: 'var(--text)',
      cursor: 'pointer', position: 'relative', opacity: data.runStatus === 'skipped' ? 0.5 : 1, transition: 'border-color .4s var(--expo)',
    }}>
      <i style={{ ...tick, top: -4, left: -4, borderTopWidth: 1, borderLeftWidth: 1 }} />
      <i style={{ ...tick, top: -4, right: -4, borderTopWidth: 1, borderRightWidth: 1 }} />
      <i style={{ ...tick, bottom: -4, left: -4, borderBottomWidth: 1, borderLeftWidth: 1 }} />
      <i style={{ ...tick, bottom: -4, right: -4, borderBottomWidth: 1, borderRightWidth: 1 }} />

      {data.hasInput && <Handle type="target" position={Position.Left} style={{ background: 'var(--text)', left: -5 }} />}

      <div className="ds-mono" style={{ padding: '6px 12px', borderBottom: '1px solid var(--mute)', display: 'flex', justifyContent: 'space-between' }}>
        <span>{style.tag.replace(/^\S+\s/, '')}</span>
        {data.runStatus && (
          <span data-testid="node-run">
            {data.runCount != null ? `${data.runCount} in · ` : ''}{RUN_GLYPH[data.runStatus] || ''}
          </span>
        )}
      </div>

      <div style={{ padding: '10px 12px', minHeight: outputs.length > 1 ? outputs.length * 22 : 0 }}>
        <div style={{ fontWeight: 500, fontSize: 14, letterSpacing: '-.01em', marginBottom: 4 }}>{ICONS[data.nodeType] || '⚙️'} {data.label}</div>
        <div style={{ fontSize: 11, color: data.error ? '#ff6b5e' : 'var(--ghost)', maxWidth: 170 }}>{data.error || data.subtitle || 'Click to configure'}</div>
      </div>

      {outputs.map((handle, i) => {
        const top = outputs.length === 1 ? '50%' : `${((i + 1) / (outputs.length + 1)) * 100}%`
        return (
          <div key={handle}>
            {outputs.length > 1 && (
              <span className="ds-mono" style={{ position: 'absolute', right: 12, top, transform: 'translateY(-50%)', fontSize: 9 }}>{HANDLE_LABEL[handle] ?? handle}</span>
            )}
            <Handle id={handle} type="source" position={Position.Right} style={{ background: 'var(--text)', right: -5, top }} />
          </div>
        )
      })}
    </div>
  )
}
