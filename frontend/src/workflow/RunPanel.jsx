import { useState } from 'react'

const STATUS = {
  pending: { icon: '○', color: 'var(--ghost)' }, running: { icon: '⏳', color: '#f59e0b' }, completed: { icon: '✓', color: '#10b981' },
  skipped: { icon: '–', color: 'var(--ghost)' }, failed: { icon: '✕', color: '#ef4444' }, cancelled: { icon: '■', color: '#f59e0b' },
}

// The numbers a step reports, as short chips: "connected 5", "high 1"
// `output` is null for steps that failed or never ran
const chips = (output) =>
  Object.entries(output || {}).flatMap(([k, v]) => {
    if (k === 'handles' || k === 'reason') return []
    if (v && typeof v === 'object') return Object.entries(v).map(([k2, v2]) => [`${k} · ${k2}`, v2])
    return [[k, v]]
  })

function Step({ step }) {
  const [open, setOpen] = useState(step.status === 'failed' || (step.errors?.length ?? 0) > 0)
  const s = STATUS[step.status] || STATUS.pending
  const hasDetail = step.input?.sample?.length || step.errors?.length || step.error

  return (
    <div style={{ borderBottom: '1px solid var(--mute)', padding: '6px 0' }}>
      <div onClick={() => hasDetail && setOpen(!open)} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: hasDetail ? 'pointer' : 'default' }}>
        <span style={{ color: s.color, width: 14, textAlign: 'center' }}>{s.icon}</span>
        <span style={{ fontSize: 12, color: 'var(--text)', fontWeight: 600, flex: 1 }}>{step.label}</span>
        {step.input?.count != null && <span style={{ fontSize: 10, color: 'var(--ghost)' }}>{step.input.count} in</span>}
      </div>

      {step.status === 'skipped' && <div style={{ fontSize: 11, color: 'var(--ghost)', marginLeft: 22 }}>{step.output?.reason}</div>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginLeft: 22, marginTop: 3 }}>
        {chips(step.output).map(([k, v]) => (
          <span key={k} style={{ fontSize: 10, background: 'rgba(255,255,255,0.06)', borderRadius: 0, padding: '1px 8px', color: 'var(--ghost)' }}>{k} {String(v)}</span>
        ))}
      </div>

      {open && (
        <div style={{ marginLeft: 22, marginTop: 4, fontSize: 11 }}>
          {step.error && <div style={{ color: '#f87171' }}>{step.error}</div>}
          {step.errors?.slice(0, 5).map((e, i) => <div key={i} style={{ color: '#fbbf24' }}>⚠ {e.message}</div>)}
          {step.input?.sample?.length > 0 && <div style={{ color: 'var(--ghost)', marginTop: 2 }}>e.g. {step.input.sample.map((l) => l.name).join(', ')}</div>}
        </div>
      )}
    </div>
  )
}

export default function RunPanel({ run, onClose }) {
  if (!run) return null
  const head = { running: ['Running…', '#f59e0b'], queued: ['Queued…', '#f59e0b'], completed: ['Completed', '#10b981'], failed: ['Failed', '#ef4444'], cancelled: ['Stopped', '#f59e0b'] }[run.status] || ['', '#94a3b8']

  return (
    <div className="wf-runpanel" style={{ position: 'absolute', bottom: 16, left: 16, zIndex: 10, width: 340, maxHeight: 340, overflowY: 'auto', background: 'var(--bg)', backdropFilter: 'blur(12px)', border: '1px solid var(--mute)', borderRadius: 0, padding: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
        <span style={{ fontSize: 11, fontWeight: 'bold', color: 'var(--ghost)', letterSpacing: 1 }}>RUN LOG · <span style={{ color: head[1] }}>{head[0]}</span></span>
        <button onClick={onClose} style={{ background: 'none', border: 'none', color: 'var(--ghost)', cursor: 'pointer' }}>✕</button>
      </div>
      {run.error && <div style={{ fontSize: 12, color: '#f87171', marginBottom: 6 }}>{run.error}</div>}
      {run.steps.map((s) => <Step key={s.nodeId} step={s} />)}
    </div>
  )
}
