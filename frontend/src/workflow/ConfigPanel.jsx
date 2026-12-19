import { useState } from 'react'
import { FORMS } from './presentation'
import { messageOf, uploadLeadsCsv } from './api'

const input = { width: '100%', padding: '8px 10px', background: 'var(--bg)', border: '1px solid var(--rule)', borderRadius: 0, color: 'var(--text)', fontSize: 12, boxSizing: 'border-box', marginTop: 4 }
const label = { fontSize: 11, color: 'var(--ghost)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5 }
const hint = { fontSize: 11, color: 'var(--ghost)', marginTop: 4 }

// The Upload List node pins an uploaded CSV by its id, so the workflow is saved with a reference, not a File object
function UploadField({ config, onChange }) {
  const [state, setState] = useState({ busy: false, error: null, report: null })

  const pick = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setState({ busy: true, error: null, report: null })
    try {
      const res = await uploadLeadsCsv(file)
      onChange({ ...config, uploadId: res.uploadId, fileName: file.name, leadCount: res.leads.length })
      setState({ busy: false, error: null, report: res.report })
    } catch (err) {
      setState({ busy: false, error: messageOf(err), report: null })
    }
  }

  const r = state.report
  return (
    <div>
      <div style={label}>CSV file</div>
      <input type="file" accept=".csv" onChange={pick} disabled={state.busy} style={{ ...input, padding: 6 }} />
      <div style={hint}>Needs a phone column. Optional: name, timezone.</div>
      {state.busy && <div style={{ ...hint, color: 'var(--text)' }}>Uploading…</div>}
      {state.error && <div style={{ fontSize: 12, color: '#f87171', marginTop: 8 }}>{state.error}</div>}
      {config.uploadId && !r && <div style={{ fontSize: 12, color: '#34d399', marginTop: 8 }}>✅ {config.fileName} · {config.leadCount ?? '?'} leads</div>}
      {!config.uploadId && !state.busy && <div style={hint}>No file chosen: the workflow will use your most recent upload.</div>}
      {r && (
        <div style={{ fontSize: 12, marginTop: 8, color: 'var(--ghost)', lineHeight: 1.6 }}>
          <div style={{ color: '#34d399' }}>✅ {config.fileName}</div>
          <div>{r.imported} new · {r.alreadyExisted} already known</div>
          {(r.invalid > 0 || r.duplicatesInFile > 0) && <div style={{ color: '#fbbf24' }}>⚠️ {r.invalid} invalid, {r.duplicatesInFile} duplicate rows skipped</div>}
          {r.invalidRows?.slice(0, 3).map((b) => <div key={b.row} style={{ color: '#f87171', fontSize: 11 }}>row {b.row}: {b.reason}</div>)}
        </div>
      )}
    </div>
  )
}

function Field({ field, value, onChange }) {
  const common = { style: input, value: value ?? '', placeholder: field.placeholder }
  return (
    <div>
      {field.type !== 'checkbox' && <div style={label}>{field.label}</div>}
      {field.type === 'text' && <input {...common} onChange={(e) => onChange(e.target.value)} />}
      {field.type === 'textarea' && <textarea {...common} rows={5} onChange={(e) => onChange(e.target.value)} />}
      {field.type === 'number' && <input {...common} type="number" min={field.min} max={field.max} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />}
      {field.type === 'select' && (
        <select {...common} onChange={(e) => onChange(e.target.value)}>
          {field.options.map((o) => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
        </select>
      )}
      {field.type === 'checkbox' && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, color: 'var(--text)', cursor: 'pointer' }}>
          <input type="checkbox" checked={value ?? false} onChange={(e) => onChange(e.target.checked)} /> {field.label}
        </label>
      )}
      {field.hint && <div style={hint}>{field.hint}</div>}
    </div>
  )
}

export default function ConfigPanel({ node, def, onApply, onClose, onDelete }) {
  const [config, setConfig] = useState(node.data.config || {})
  const fields = (FORMS[node.data.nodeType] || []).filter((f) => !f.showIf || f.showIf(config))

  return (
    <div className="wf-drawer" style={{ width: 290, background: 'var(--bg)', borderLeft: '1px solid var(--mute)', padding: 20, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontWeight: 900, fontSize: 14 }}>{node.data.label}</span>
        <button onClick={onClose} style={{ background: 'none', border: 'none', color: 'var(--ghost)', cursor: 'pointer', fontSize: 18 }}>✕</button>
      </div>
      {def?.description && <div style={{ fontSize: 12, color: 'var(--ghost)', lineHeight: 1.5 }}>{def.description}</div>}

      {node.data.nodeType === 'upload_list' && <UploadField config={config} onChange={setConfig} />}
      {fields.map((f) => <Field key={f.key} field={f} value={config[f.key]} onChange={(v) => setConfig({ ...config, [f.key]: v })} />)}
      {fields.length === 0 && node.data.nodeType !== 'upload_list' && <div style={hint}>Nothing to configure. This node works as it is.</div>}

      <div style={{ marginTop: 'auto', display: 'flex', gap: 8 }}>
        <button onClick={() => { onApply(node.id, config); onClose() }} style={{ flex: 1, background: '#fff', border: 'none', color: '#000', padding: 10, borderRadius: 0, cursor: 'pointer', fontWeight: 700, fontSize: 13 }}>Apply</button>
        <button onClick={() => onDelete(node.id)} title="Remove node" style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: '#f87171', padding: '10px 12px', borderRadius: 0, cursor: 'pointer' }}>🗑</button>
      </div>
    </div>
  )
}
