import { useMemo, useState } from 'react'
import * as api from './api'
import { previewPieces } from './script'

const field = { width: '100%', boxSizing: 'border-box', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--rule)', borderRadius: 0, color: 'var(--text)', fontSize: 13, padding: '8px 10px', outline: 'none', fontFamily: 'inherit' }
const bad = { border: '1px solid rgba(239,68,68,0.7)' }
const labelStyle = { display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--ghost)', margin: '10px 0 5px' }
const smallBtn = { background: 'rgba(255,255,255,0.05)', border: '1px solid var(--rule)', color: 'var(--ghost)', borderRadius: 0, fontSize: 11, padding: '4px 9px', cursor: 'pointer' }

function Section({ n, title, hint, children }) {
  return (
    <section id={`script-sec-${n}`} style={{ borderTop: '1px solid var(--mute)', padding: '14px 0 6px' }}>
      <h3 style={{ margin: 0, fontSize: 13, color: 'var(--text)' }}><span style={{ color: 'var(--text)' }}>{n}.</span> {title}</h3>
      {hint && <div style={{ fontSize: 11, color: 'var(--ghost)', marginTop: 3 }}>{hint}</div>}
      {children}
    </section>
  )
}

export default function ScriptModal({ script, onChange, validation, onClose }) {
  const [generating, setGenerating] = useState(false)
  const [genError, setGenError] = useState(null)
  const [leadName, setLeadName] = useState('Asha')
  const [persona, setPersona] = useState('interested')
  const [testing, setTesting] = useState(false)
  const [transcript, setTranscript] = useState(null)
  const [testError, setTestError] = useState(null)

  const errors = validation?.errors || []
  const errorsAt = (path) => errors.filter((e) => e.path === path)
  const FieldError = ({ path }) => errorsAt(path).map((e, i) => <div key={i} role="alert" style={{ color: '#fca5a5', fontSize: 11, marginTop: 3 }}>{e.message}</div>)
  const style = (path) => (errorsAt(path).length ? { ...field, ...bad } : field)

  const set = (patch) => onChange({ ...script, ...patch })
  const setIn = (key, patch) => onChange({ ...script, [key]: { ...script[key], ...patch } })

  const setQuestion = (i, v) => set({ questions: script.questions.map((q, k) => (k === i ? v : q)) })
  const moveQuestion = (i, d) => {
    const j = i + d
    if (j < 0 || j >= script.questions.length) return
    const next = [...script.questions];
    [next[i], next[j]] = [next[j], next[i]]
    set({ questions: next })
  }
  const setObjection = (i, patch) => set({ objections: script.objections.map((o, k) => (k === i ? { ...o, ...patch } : o)) })

  const b = script.business
  const canGenerate = b.company.trim() && b.offer.trim() && b.agentName.trim()

  const generate = async () => {
    if (script.pitch.trim() && !window.confirm('Replace the sections below with a new AI draft? Your current text will be overwritten.')) return
    setGenerating(true); setGenError(null)
    try {
      const drafted = await api.generateScript(script.business)
      onChange({ ...drafted, business: script.business })
    } catch (err) {
      setGenError(api.messageOf(err))
    } finally { setGenerating(false) }
  }

  const runTest = async () => {
    setTesting(true); setTestError(null)
    try { setTranscript(await api.testScript(script, persona, leadName)) } catch (err) { setTestError(api.messageOf(err)); setTranscript(null) } finally { setTesting(false) }
  }

  const vars = useMemo(() => ({ name: leadName, firstName: leadName.split(' ')[0], company: b.company, agentName: b.agentName }), [leadName, b.company, b.agentName])
  const Preview = ({ text }) => <>{previewPieces(text, vars).map((p, i) => (p.unknown ? <mark key={i} style={{ background: 'rgba(239,68,68,0.25)', color: '#fca5a5' }}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>

  return (
    <div className="wf-modal" role="dialog" aria-modal="true" aria-label="Call script" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div className="wf-modal-card" style={{ background: 'var(--bg)', border: '1px solid var(--rule)', borderRadius: 0, width: 'min(1100px, 100%)', height: 'min(88vh, 900px)', display: 'flex', flexDirection: 'column', color: 'var(--text)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 20px', borderBottom: '1px solid var(--mute)' }}>
          <div style={{ fontWeight: 800, fontSize: 16 }}>Call script</div>
          <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 0, background: validation?.ready ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)', color: validation?.ready ? '#34d399' : '#fca5a5' }}>
            {validation?.ready ? 'Ready to run' : `${errors.length} thing${errors.length === 1 ? '' : 's'} to fix`}
          </span>
          <button onClick={onClose} style={{ ...smallBtn, marginLeft: 'auto', fontSize: 13, padding: '6px 14px' }}>Done</button>
        </div>

        <div className="wf-modal-body" style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          {/* ---- section index ---- */}
          <nav className="wf-modal-index" aria-label="Script sections" style={{ width: 150, padding: '14px 16px', borderRight: '1px solid var(--mute)', display: 'flex', flexDirection: 'column', gap: 2, flexShrink: 0 }}>
            {['Business', 'Opening', 'Pitch', 'Questions', 'Objections', 'Closing line', 'Rules'].map((name, i) => (
              <button key={name} type="button" className="wf-pal" onClick={() => document.getElementById(`script-sec-${i + 1}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                style={{ border: 0, textAlign: 'left', padding: '5px 6px', background: 'transparent', cursor: 'pointer', color: 'var(--ghost)' }}>{`0${i + 1} ${name}`}</button>
            ))}
          </nav>

          {/* ---- editor ---- */}
          <div className="wf-modal-editor" style={{ flex: 1.3, overflowY: 'auto', padding: '4px 20px 24px', minWidth: 0 }}>
            <Section n={1} title="Business info" hint="Tell the AI who it is and what it is calling about.">
              <label style={labelStyle} htmlFor="s-company">Company name</label>
              <input id="s-company" style={style('business.company')} value={b.company} onChange={(e) => setIn('business', { company: e.target.value })} />
              <FieldError path="business.company" />
              <label style={labelStyle} htmlFor="s-offer">What you offer</label>
              <textarea id="s-offer" style={{ ...style('business.offer'), minHeight: 64 }} value={b.offer} onChange={(e) => setIn('business', { offer: e.target.value })} />
              <FieldError path="business.offer" />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div>
                  <label style={labelStyle} htmlFor="s-agent">Agent name</label>
                  <input id="s-agent" style={style('business.agentName')} value={b.agentName} onChange={(e) => setIn('business', { agentName: e.target.value })} />
                  <FieldError path="business.agentName" />
                </div>
                <div>
                  <label style={labelStyle} htmlFor="s-lang">Language</label>
                  <select id="s-lang" style={field} value={b.language} onChange={(e) => setIn('business', { language: e.target.value })}>
                    {['English', 'Hindi', 'Hinglish'].map((l) => <option key={l}>{l}</option>)}
                  </select>
                </div>
                <div>
                  <label style={labelStyle} htmlFor="s-tone">Tone</label>
                  <select id="s-tone" style={field} value={b.tone} onChange={(e) => setIn('business', { tone: e.target.value })}>
                    {['friendly', 'professional', 'casual'].map((t) => <option key={t}>{t}</option>)}
                  </select>
                </div>
              </div>
              <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" onClick={generate} disabled={!canGenerate || generating}
                  title={canGenerate ? 'Draft every section below from this business info' : 'Fill in company, offer and agent name first'}
                  style={{ ...smallBtn, background: canGenerate ? 'rgba(139,92,246,0.18)' : undefined, color: canGenerate ? '#c4b5fd' : '#475569', borderColor: 'rgba(139,92,246,0.4)', padding: '7px 14px', fontSize: 12, cursor: canGenerate && !generating ? 'pointer' : 'not-allowed' }}>
                  {generating ? '⏳ Drafting…' : '✨ Generate with AI'}
                </button>
                <span style={{ fontSize: 10, color: 'var(--ghost)' }}>Only the business info above is sent. You can edit everything afterwards.</span>
              </div>
              {genError && <div role="alert" style={{ color: '#fca5a5', fontSize: 12, marginTop: 8 }}>Could not draft the script: {genError}</div>}
            </Section>

            <Section n={2} title="Opening line" hint="Greeting, plus a line that tells the customer they are talking to an AI. The AI line is required.">
              <label style={labelStyle} htmlFor="s-greeting">Greeting</label>
              <input id="s-greeting" style={style('opening.greeting')} value={script.opening.greeting} placeholder="Hi {{name}}, this is {{agentName}} from {{company}}." onChange={(e) => setIn('opening', { greeting: e.target.value })} />
              <FieldError path="opening.greeting" />
              <label style={labelStyle} htmlFor="s-ai">AI disclosure (required)</label>
              <input id="s-ai" style={style('opening.aiDisclosure')} value={script.opening.aiDisclosure} onChange={(e) => setIn('opening', { aiDisclosure: e.target.value })} />
              <FieldError path="opening.aiDisclosure" />
              <div style={{ fontSize: 10, color: 'var(--ghost)', marginTop: 4 }}>Placeholders: {'{{name}} {{company}} {{agentName}}'}. Anything else is flagged.</div>
            </Section>

            <Section n={3} title="Main pitch / purpose of the call">
              <textarea aria-label="Main pitch" style={{ ...style('pitch'), minHeight: 90 }} value={script.pitch} onChange={(e) => set({ pitch: e.target.value })} />
              <FieldError path="pitch" />
            </Section>

            <Section n={4} title="Questions to ask" hint="In this order. The answers tell the AI whether the customer is interested.">
              {script.questions.map((q, i) => (
                <div key={i} style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'flex-start' }}>
                  <span style={{ color: 'var(--ghost)', fontSize: 12, paddingTop: 9, width: 18 }}>{i + 1}.</span>
                  <div style={{ flex: 1 }}>
                    <input aria-label={`Question ${i + 1}`} style={style(`questions.${i}`)} value={q} onChange={(e) => setQuestion(i, e.target.value)} />
                    <FieldError path={`questions.${i}`} />
                  </div>
                  <button type="button" aria-label={`Move question ${i + 1} up`} style={smallBtn} onClick={() => moveQuestion(i, -1)} disabled={i === 0}>↑</button>
                  <button type="button" aria-label={`Move question ${i + 1} down`} style={smallBtn} onClick={() => moveQuestion(i, 1)} disabled={i === script.questions.length - 1}>↓</button>
                  <button type="button" aria-label={`Remove question ${i + 1}`} style={smallBtn} onClick={() => set({ questions: script.questions.filter((_, k) => k !== i) })}>✕</button>
                </div>
              ))}
              <FieldError path="questions" />
              <button type="button" style={{ ...smallBtn, marginTop: 8 }} disabled={script.questions.length >= 10} onClick={() => set({ questions: [...script.questions, ''] })}>＋ Add question</button>
            </Section>

            <Section n={5} title="Objection handling" hint="What the AI says when the customer pushes back.">
              {script.objections.map((o, i) => (
                <div key={i} style={{ display: 'flex', gap: 6, marginTop: 8, alignItems: 'flex-start' }}>
                  <div style={{ flex: 1 }}>
                    <input aria-label={`Objection ${i + 1}`} style={style(`objections.${i}.objection`)} placeholder='e.g. "too expensive"' value={o.objection} onChange={(e) => setObjection(i, { objection: e.target.value })} />
                    <FieldError path={`objections.${i}.objection`} />
                  </div>
                  <span style={{ color: 'var(--ghost)', paddingTop: 8 }}>→</span>
                  <div style={{ flex: 2 }}>
                    <input aria-label={`Response ${i + 1}`} style={style(`objections.${i}.response`)} placeholder="Response" value={o.response} onChange={(e) => setObjection(i, { response: e.target.value })} />
                    <FieldError path={`objections.${i}.response`} />
                    <FieldError path={`objections.${i}`} />
                  </div>
                  <button type="button" aria-label={`Remove objection ${i + 1}`} style={smallBtn} onClick={() => set({ objections: script.objections.filter((_, k) => k !== i) })}>✕</button>
                </div>
              ))}
              <button type="button" style={{ ...smallBtn, marginTop: 8 }} disabled={script.objections.length >= 10} onClick={() => set({ objections: [...script.objections, { objection: '', response: '' }] })}>＋ Add objection</button>
            </Section>

            <Section n={6} title="Closing">
              <label style={labelStyle} htmlFor="s-close-yes">If the customer is interested (offer a follow-up)</label>
              <textarea id="s-close-yes" style={{ ...style('closing.interested'), minHeight: 56 }} value={script.closing.interested} onChange={(e) => setIn('closing', { interested: e.target.value })} />
              <FieldError path="closing.interested" />
              <label style={labelStyle} htmlFor="s-close-no">If the customer is not interested (polite goodbye)</label>
              <textarea id="s-close-no" style={{ ...style('closing.notInterested'), minHeight: 56 }} value={script.closing.notInterested} onChange={(e) => setIn('closing', { notInterested: e.target.value })} />
              <FieldError path="closing.notInterested" />
            </Section>

            <Section n={7} title="Rules">
              <label style={{ display: 'flex', gap: 8, fontSize: 12, color: 'var(--ghost)', marginTop: 8 }}><input type="checkbox" checked disabled /> Never be pushy (always on)</label>
              <label style={{ display: 'flex', gap: 8, fontSize: 12, color: 'var(--ghost)', marginTop: 6 }}><input type="checkbox" checked disabled /> Stop immediately if the customer says "don't call me" (always on)</label>
              <label style={labelStyle} htmlFor="s-max">Maximum call length (minutes)</label>
              <input id="s-max" type="number" min={1} max={30} style={{ ...field, width: 100 }} value={script.rules.maxCallMinutes}
                onChange={(e) => setIn('rules', { maxCallMinutes: Math.min(30, Math.max(1, Number(e.target.value) || 1)) })} />
              <label style={labelStyle} htmlFor="s-extra">Other rules (optional)</label>
              <textarea id="s-extra" style={{ ...style('rules.extra'), minHeight: 50 }} value={script.rules.extra} onChange={(e) => setIn('rules', { extra: e.target.value })} />
              <FieldError path="rules.extra" />
            </Section>
          </div>

          {/* ---- preview ---- */}
          <aside className="wf-modal-aside" style={{ flex: 1, borderLeft: '1px solid var(--mute)', overflowY: 'auto', padding: '14px 18px 24px', background: 'rgba(255,255,255,0.015)', minWidth: 0 }}>
            <div style={{ fontSize: 10, color: 'var(--ghost)', fontWeight: 700, letterSpacing: '0.1em' }}>LIVE PREVIEW</div>
            <label style={labelStyle} htmlFor="s-sample">Sample lead name</label>
            <input id="s-sample" style={{ ...field, width: 180 }} value={leadName} onChange={(e) => setLeadName(e.target.value)} />

            <div data-testid="preview" style={{ marginTop: 14, fontSize: 13, lineHeight: 1.6, color: 'var(--text)' }}>
              <div style={{ color: 'var(--text)', fontSize: 11, fontWeight: 700 }}>AI SAYS FIRST</div>
              <div><Preview text={`${script.opening.greeting} ${script.opening.aiDisclosure}`} /></div>
              <div style={{ color: 'var(--text)', fontSize: 11, fontWeight: 700, marginTop: 10 }}>PITCH</div>
              <div><Preview text={script.pitch} /></div>
              <div style={{ color: 'var(--text)', fontSize: 11, fontWeight: 700, marginTop: 10 }}>QUESTIONS</div>
              <ol style={{ margin: '4px 0 0 18px', padding: 0 }}>{script.questions.filter((q) => q.trim()).map((q, i) => <li key={i}><Preview text={q} /></li>)}</ol>
              <div style={{ color: 'var(--text)', fontSize: 11, fontWeight: 700, marginTop: 10 }}>CLOSINGS</div>
              <div>✅ <Preview text={script.closing.interested} /></div>
              <div>👋 <Preview text={script.closing.notInterested} /></div>
            </div>

            <div style={{ borderTop: '1px solid var(--mute)', marginTop: 18, paddingTop: 14 }}>
              <div style={{ fontSize: 10, color: 'var(--ghost)', fontWeight: 700, letterSpacing: '0.1em' }}>TEST WITH MOCK CALL</div>
              <div style={{ fontSize: 11, color: 'var(--ghost)', margin: '4px 0 8px' }}>Walks through your script with a pretend customer. Free: no AI and no real call.</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <select aria-label="Customer type" style={{ ...field, flex: 1 }} value={persona} onChange={(e) => setPersona(e.target.value)}>
                  <option value="interested">Interested customer</option>
                  <option value="objection">Customer with an objection</option>
                  <option value="not_interested">Not interested</option>
                </select>
                <button type="button" onClick={runTest} disabled={testing} style={{ ...smallBtn, color: '#93c5fd', borderColor: 'rgba(59,130,246,0.4)', padding: '6px 12px' }}>{testing ? '⏳…' : '▶ Test with mock call'}</button>
              </div>
              {testError && <div role="alert" style={{ color: '#fca5a5', fontSize: 12, marginTop: 8 }}>{testError}</div>}
              {transcript && (
                <div data-testid="mock-transcript" style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {transcript.map((t, i) => (
                    <div key={i} style={{ alignSelf: t.speaker === 'AI' ? 'flex-start' : 'flex-end', maxWidth: '90%', background: t.speaker === 'AI' ? 'var(--mute)' : 'var(--mute)', borderRadius: 0, padding: '6px 10px', fontSize: 12 }}>
                      <div style={{ fontSize: 9, color: 'var(--ghost)', fontWeight: 700 }}>{t.speaker.toUpperCase()}</div>{t.text}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}
