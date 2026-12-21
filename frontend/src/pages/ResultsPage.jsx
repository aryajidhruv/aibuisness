import { useState, useEffect } from 'react'
import axios from 'axios'
import { AppBar, AppNav } from '../ui/Header'
import { Bracket, CountUp, MonoLabel, Skeleton, SplitText } from '../ui'

const API_BASE = `${import.meta.env.VITE_API_BASE_URL || 'http://localhost:5001'}/api/voice`

const formatDuration = (sec) => {
  if (!sec) return '—'
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

const Label = ({ children }) => <MonoLabel className="block mb-2">{children}</MonoLabel>

export default function ResultsPage({ navigate, campaign }) {
  const [results, setResults] = useState([])
  const [selected, setSelected] = useState(null)
  const [loading, setLoading] = useState(true)

  const campaignName = campaign?.name || campaign?.campaignName || 'Campaign results'

  useEffect(() => {
    const fetchResults = async () => {
      try {
        const res = await axios.get(`${API_BASE}/results`)
        if (res.data.success) setResults(res.data.results)
      } catch (err) {
        console.error('Results fetch failed:', err.message)
      } finally {
        setLoading(false)
      }
    }
    fetchResults()
    const interval = setInterval(fetchResults, 5000)
    return () => clearInterval(interval)
  }, [])

  const withDur = results.filter((r) => r.duration)
  const stats = {
    total: results.length,
    called: results.filter((r) => r.status === 'called').length,
    failed: results.filter((r) => r.status === 'failed').length,
    avgDur: withDur.length ? Math.round(withDur.reduce((s, r) => s + r.duration, 0) / withDur.length) : 0,
  }

  return (
    <div style={{ background: 'var(--bg)', color: 'var(--text)', minHeight: '100vh', fontFamily: 'var(--sans)' }}>
      <style>{'.ds-row:hover,.ds-row[data-on="true"]{background:var(--text);color:var(--bg)} .ds-row:hover .ds-mono,.ds-row[data-on="true"] .ds-mono{color:var(--bg)}'}</style>
      <AppBar crumb="Results" onHome={() => navigate('landing')}>
        <AppNav current="results" navigate={navigate} />
      </AppBar>

      <main style={{ padding: '56px var(--m) 80px' }}>
        <MonoLabel className="block mb-3">{results.length} calls saved</MonoLabel>
        <SplitText as="h1" text={campaignName} style={{ fontSize: 'clamp(44px,7vw,104px)', letterSpacing: '-.045em', lineHeight: 0.95, fontWeight: 500, marginBottom: 48 }} />

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 mb-14">
          {[['Total calls', stats.total, (n) => Math.round(n)], ['Completed', stats.called, (n) => Math.round(n)], ['Failed', stats.failed, (n) => Math.round(n)], ['Avg duration', stats.avgDur, (n) => formatDuration(Math.round(n))]].map(([label, value, format]) => (
            <Bracket key={label} className="p-5">
              <MonoLabel>{label}</MonoLabel>
              <div style={{ fontSize: 'clamp(34px,3.6vw,56px)', letterSpacing: '-.04em', lineHeight: 1.15, marginTop: 10 }}>
                {loading ? <Skeleton w="60%" h={40} /> : <CountUp value={value} format={format} />}
              </div>
            </Bracket>
          ))}
        </div>

        {loading && <div className="grid gap-3" aria-label="Loading results">{[1, 2, 3, 4, 5].map((i) => <Skeleton key={i} h={22} />)}</div>}

        {!loading && results.length === 0 && (
          <Bracket className="py-10 px-6"><MonoLabel>No call results yet. Fire a campaign.</MonoLabel></Bracket>
        )}

        {!loading && results.length > 0 && (
          <div className="grid gap-x-12 gap-y-10" style={{ gridTemplateColumns: selected ? 'minmax(0, 5fr) minmax(0, 7fr)' : 'minmax(0, 1fr)' }}>
            <section aria-label="Calls" style={{ borderTop: '1px solid var(--rule)', maxHeight: 620, overflowY: 'auto' }}>
              <div className="py-4"><MonoLabel active>Calls</MonoLabel></div>
              {results.map((r) => (
                <button key={r._id} type="button" data-on={selected?._id === r._id} onClick={() => setSelected(selected?._id === r._id ? null : r)} data-hover
                  className="ds-row w-full flex items-center justify-between gap-4 py-3 px-1 text-left" style={{ borderTop: '1px solid var(--mute)', transition: 'background-color .25s var(--quart), color .25s var(--quart)' }}>
                  <span className="min-w-0">
                    <span className="block truncate">{r.customerName || 'Unknown'}</span>
                    <MonoLabel>{r.phone}</MonoLabel>
                  </span>
                  <span className="text-right flex-shrink-0">
                    <MonoLabel block active={r.status === 'called'} className="block">{r.status}</MonoLabel>
                    <MonoLabel>{formatDuration(r.duration)}</MonoLabel>
                  </span>
                </button>
              ))}
            </section>

            {selected && (
              <Bracket as="section" aria-label="Call detail" className="p-6 md:p-8 min-w-0" style={{ animation: 'ds-fade-up .7s var(--expo)' }}>
                <style>{'@keyframes ds-fade-up{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}'}</style>
                <div className="flex justify-between items-start mb-6">
                  <div>
                    <div style={{ fontSize: 32, letterSpacing: '-.03em' }}>{selected.customerName || 'Unknown'}</div>
                    <MonoLabel>{selected.phone} · {formatDuration(selected.duration)}</MonoLabel>
                  </div>
                  <button type="button" onClick={() => setSelected(null)}><MonoLabel active>Close</MonoLabel></button>
                </div>

                <div className="flex gap-2 flex-wrap mb-8">
                  <MonoLabel block active={selected.status === 'called'}>{selected.status}</MonoLabel>
                  {selected.endedReason && <MonoLabel block style={{ boxShadow: 'inset 0 0 0 1px var(--rule)' }}>{selected.endedReason}</MonoLabel>}
                </div>

                {selected.summary && (
                  <div className="mb-8"><Label>AI summary</Label><p style={{ lineHeight: 1.55, maxWidth: 640 }}>{selected.summary}</p></div>
                )}
                {selected.transcript && (
                  <div className="mb-8">
                    <Label>Transcript</Label>
                    <p style={{ fontSize: 13, lineHeight: 1.6, opacity: 0.75, whiteSpace: 'pre-wrap', maxHeight: 220, overflowY: 'auto', borderTop: '1px solid var(--mute)', paddingTop: 12 }}>{selected.transcript}</p>
                  </div>
                )}
                {selected.recordingUrl && (
                  <div className="mb-8"><Label>Recording</Label><audio controls src={selected.recordingUrl} className="w-full" /></div>
                )}
                <div><Label>Call ID</Label><MonoLabel>{selected.callId}</MonoLabel></div>
              </Bracket>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
