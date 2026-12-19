const field = { width: '100%', boxSizing: 'border-box', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8, color: '#e2e8f0', fontSize: 12, padding: '8px 10px', outline: 'none', fontFamily: 'inherit' }
const label = { display: 'block', fontSize: 11, fontWeight: 600, color: '#94a3b8', margin: '14px 0 6px' }

export const MAX_OPENING = 1000
export const MAX_PITCH = 6000

const EXAMPLE = `Product: SolarMax rooftop solar panels.
Offer: 20% off installation until the end of the month, free site visit.
Who we call: homeowners paying more than ₹3,000/month for electricity.
Key points: saves up to 70% on the bill, 25-year warranty, installed in 2 days.
Goal: find out if they are interested and book a free site visit.
If they ask about price: roughly ₹60,000 per kW before subsidy.`

// The script the AI reads before it calls. It is saved with the workflow and used by every Voice Call node
// (a script typed on a Voice Call node itself overrides it).
export default function ScriptPanel({ script, onChange }) {
  const set = (patch) => onChange({ ...script, ...patch })
  const pitch = script.pitch || ''
  const opening = script.opening || ''

  return (
    <div style={{ padding: '12px 14px 20px' }} data-testid="script-panel">
      <div style={{ fontSize: 10, color: '#475569', fontWeight: 700, letterSpacing: '0.1em', marginBottom: 4 }}>CALL SCRIPT</div>
      <div style={{ fontSize: 11, color: '#64748b', lineHeight: 1.5 }}>
        Write what the AI should know and say. It reads this before each call, pitches from it, and will not invent facts that are not here.
      </div>

      <label style={label} htmlFor="script-opening">Opening line</label>
      <input id="script-opening" style={field} value={opening} maxLength={MAX_OPENING}
        placeholder="Hi {{firstName}}, this is an AI assistant calling from…"
        onChange={(e) => set({ opening: e.target.value })} />
      <div style={{ fontSize: 10, color: '#475569', marginTop: 4 }}>Say it is an AI. {'{{firstName}}'} is replaced with the lead's name.</div>

      <label style={label} htmlFor="script-pitch">Script / pitch</label>
      <textarea id="script-pitch" style={{ ...field, minHeight: 240, resize: 'vertical', lineHeight: 1.5 }} value={pitch} maxLength={MAX_PITCH}
        placeholder={EXAMPLE} onChange={(e) => set({ pitch: e.target.value })} />
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: pitch.length > MAX_PITCH * 0.9 ? '#fbbf24' : '#475569', marginTop: 4 }}>
        <span>{pitch.trim() ? 'The AI will use this on every call.' : 'Empty: the assistant uses its default prompt from Vapi.'}</span>
        <span>{pitch.length}/{MAX_PITCH}</span>
      </div>

      {!pitch.trim() && (
        <button type="button" onClick={() => set({ pitch: EXAMPLE })}
          style={{ marginTop: 10, background: 'rgba(59,130,246,0.12)', border: '1px solid rgba(59,130,246,0.3)', color: '#93c5fd', borderRadius: 8, fontSize: 11, padding: '6px 10px', cursor: 'pointer' }}>
          Insert an example
        </button>
      )}
      <div style={{ fontSize: 10, color: '#475569', marginTop: 14, lineHeight: 1.5 }}>
        Save the workflow to keep the script. Each run uses the script as it was when you pressed Run.
      </div>
    </div>
  )
}
