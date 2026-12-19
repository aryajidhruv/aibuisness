import { useState, useEffect } from 'react'
import axios from 'axios'
import { AppBar } from '../ui/Header'
import { Bracket, CountUp, MonoLabel, Pill, SplitText, UnderlineLink } from '../ui'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5001'

const NAV_ITEMS = [
  { label: 'Dashboard', target: 'dashboard' },
  { label: 'Workflow builder', target: 'workflow' },
  { label: 'Auto-dialer', target: 'dialer' },
  { label: 'Results', target: 'results' },
]

/** Thin line through the given values (only drawn when there is real data). */
function Sparkline({ values }) {
  if (!values || values.length < 2) return <div style={{ height: 24, borderBottom: '1px solid var(--mute)' }} />
  const max = Math.max(...values, 1); const min = Math.min(...values, 0)
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${22 - ((v - min) / (max - min || 1)) * 20}`).join(' ')
  return <svg viewBox="0 0 100 24" preserveAspectRatio="none" style={{ width: '100%', height: 24 }} aria-hidden="true"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" /></svg>
}

const Skeleton = ({ w = '100%', h = 14 }) => <div aria-hidden="true" style={{ width: w, height: h, background: 'var(--mute)', animation: 'ds-pulse 1.4s var(--quart) infinite' }} />

function Panel({ label, aria, children }) {
  return (
    <section aria-label={aria || label} style={{ borderTop: '1px solid var(--rule)' }}>
      <div className="flex justify-between py-4"><MonoLabel active>{label}</MonoLabel></div>
      {children}
    </section>
  )
}

const Empty = ({ children }) => (
  <Bracket className="py-8 px-6 my-2"><MonoLabel>{children}</MonoLabel></Bracket>
)

export default function DashboardPage({ navigate, campaign }) {
  const [stats, setStats]       = useState(null)
  const [loading, setLoading]   = useState(true)

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const res = await axios.get(`${API_BASE}/api/dashboard/stats`, {
          withCredentials: true
        })
        if (res.data.success) setStats(res.data.stats)
      } catch (err) {
        console.error('Dashboard stats fetch failed:', err.message)
      } finally {
        setLoading(false)
      }
    }
    fetchStats()
  }, [])

  const recentCalls = stats?.recentCalls || []
  const newCampaignRow = campaign ? [{
    id: 99,
    customerName: campaign.campaignName || 'New Campaign',
    phone: `${campaign.contacts?.length || 0} contacts`,
    status: 'scheduled',
    endedReason: campaign.goal || 'Custom',
    createdAt: new Date().toISOString()
  }] : []

  const allRows = [...newCampaignRow, ...recentCalls]

  const statCards = [
    { label: 'Calls made',          value: stats?.totalCalls || 0,         icon: '📞' },
    { label: 'Interested rate',     value: `${stats?.interestedRate || 0}%`, spark: true, hint: `${stats?.interested || 0} of ${stats?.scored || 0} scored` },
    { label: 'Follow-ups scheduled', value: stats?.followUpsScheduled || 0 },
    { label: 'SMS sent',            value: stats?.smsSent || 0,            icon: '💬' },
    { label: 'Not interested',      value: stats?.notInterestedCount || 0 },
    { label: 'Unreachable',         value: stats?.unreachable || 0,        icon: '📵' },
    { label: 'Average score',       value: stats?.averageScore ?? '—',     spark: true },
    { label: 'Leads',               value: stats?.totalLeads || 0,         icon: '👥' },
  ]
  const fmt = (d) => d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'

  const handleLogout = async () => {
    try {
      await axios.get(`${API_BASE}/api/auth/logout`, { withCredentials: true })
    } catch (e) {}
    navigate('landing')
  }

  const scoreSeries = recentCalls.map((c) => c.score).filter((v) => typeof v === 'number').reverse()
  const bar = (v) => (
    <div className="flex items-center gap-3" style={{ minWidth: 90 }}>
      <div style={{ height: 1, width: 56, background: 'var(--mute)' }}><div style={{ height: 1, width: `${Math.min(100, Math.max(0, v))}%`, background: 'var(--text)' }} /></div>
      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{v}</span>
    </div>
  )

  return (
    <div style={{ background: 'var(--bg)', color: 'var(--text)', minHeight: '100vh', fontFamily: 'var(--sans)' }}>
      <style>{'@keyframes ds-pulse{0%,100%{opacity:.5}50%{opacity:1}} .ds-row:hover{background:var(--text);color:var(--bg)} .ds-row:hover .ds-mono{color:var(--bg)}'}</style>
      <AppBar crumb="Dashboard" onHome={() => navigate('landing')} onLogout={handleLogout}>
        <nav className="hidden md:flex gap-4" aria-label="App">
          {NAV_ITEMS.map((n) => (
            <button key={n.label} type="button" onClick={() => navigate(n.target)}><MonoLabel block active={n.target === 'dashboard'}>{n.label}</MonoLabel></button>
          ))}
        </nav>
      </AppBar>

      <main style={{ padding: '56px var(--m) 80px' }}>
        <div className="flex items-end justify-between flex-wrap gap-6 mb-14">
          <div>
            <MonoLabel className="block mb-3">Live overview</MonoLabel>
            <SplitText as="h1" text="Dashboard" style={{ fontSize: 'clamp(44px,7vw,104px)', letterSpacing: '-.045em', lineHeight: 0.95, fontWeight: 500 }} />
          </div>
          <div className="flex gap-3">
            <Pill outline onClick={() => navigate('workflow')}>Build workflow</Pill>
            <Pill onClick={() => navigate('onboarding')}>+ New campaign</Pill>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 mb-14" aria-label="Loading stats">
            {[1, 2, 3, 4].map((i) => (
              <Bracket key={i} className="p-5"><Skeleton w="40%" h={10} /><div className="my-4"><Skeleton w="60%" h={36} /></div><Skeleton h={20} /></Bracket>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 mb-14">
            {statCards.map((st) => (
              <Bracket key={st.label} className="p-5" style={{ transition: 'color .3s', color: 'color-mix(in srgb, var(--text) 70%, transparent)' }}
                onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--text)' }} onMouseLeave={(e) => { e.currentTarget.style.color = 'color-mix(in srgb, var(--text) 70%, transparent)' }}>
                <MonoLabel>{st.label}</MonoLabel>
                <div style={{ fontSize: 'clamp(34px,3.6vw,56px)', letterSpacing: '-.04em', lineHeight: 1.15, margin: '10px 0', color: 'var(--text)' }}>
                  {typeof st.value === 'number' ? <CountUp value={st.value} /> : typeof st.value === 'string' && st.value.endsWith('%') ? <CountUp value={parseInt(st.value, 10)} format={(n) => `${Math.round(n)}%`} /> : st.value}
                </div>
                {st.hint && <MonoLabel className="block mb-2">{st.hint}</MonoLabel>}
                <Sparkline values={st.spark ? scoreSeries : null} />
              </Bracket>
            ))}
          </div>
        )}

        <Panel label="Recent calls">
          <div className="flex gap-6 mb-4"><UnderlineLink onClick={() => navigate('results')}><MonoLabel active>View all</MonoLabel></UnderlineLink><UnderlineLink onClick={() => navigate('onboarding')}><MonoLabel active>+ New</MonoLabel></UnderlineLink></div>
          {loading ? (
            <div className="grid gap-3">{[1, 2, 3, 4].map((i) => <Skeleton key={i} h={22} />)}</div>
          ) : allRows.length === 0 ? (
            <Empty>No calls yet. Launch your first campaign.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full" style={{ fontSize: 14, borderCollapse: 'collapse' }}>
                <thead>
                  <tr>{['Name', 'Phone', 'Outcome', 'Score', 'Decision', 'Date', ''].map((h) => <th key={h} className="text-left py-3 pr-6 whitespace-nowrap" style={{ borderBottom: '1px solid var(--rule)' }}><MonoLabel>{h}</MonoLabel></th>)}</tr>
                </thead>
                <tbody>
                  {allRows.map((row, i) => (
                    <tr key={row._id || row.id || i} className="ds-row" style={{ borderBottom: '1px solid var(--mute)', transition: 'background-color .25s var(--quart), color .25s var(--quart)' }}>
                      <td className="py-3 pr-6 px-1">{row.customerName || '—'}</td>
                      <td className="py-3 pr-6"><MonoLabel>{row.phone || '—'}</MonoLabel></td>
                      <td className="py-3 pr-6"><MonoLabel active>{row.status || '—'}</MonoLabel></td>
                      <td className="py-3 pr-6">{typeof row.score === 'number' ? bar(row.score) : '—'}</td>
                      <td className="py-3 pr-6" title={row.decision?.reason}><MonoLabel>{row.decision ? row.decision.action.replace(/_/g, ' ') : (row.endedReason || '—')}</MonoLabel></td>
                      <td className="py-3 pr-6"><MonoLabel>{row.createdAt ? new Date(row.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}</MonoLabel></td>
                      <td className="py-3"><UnderlineLink onClick={() => navigate('results')}><MonoLabel active>View</MonoLabel></UnderlineLink></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {!loading && (
          <div className="grid lg:grid-cols-2 gap-x-12 gap-y-10 mt-14">
            <Panel label="Upcoming follow-ups" aria="Upcoming follow-ups">
              {(stats?.upcomingFollowUps || []).length === 0 ? (
                <Empty>No follow-ups scheduled.</Empty>
              ) : (
                <ul>
                  {stats.upcomingFollowUps.map((f) => (
                    <li key={f.id} className="ds-row flex justify-between gap-3 py-3 px-1" style={{ borderTop: '1px solid var(--mute)' }}>
                      <span>{f.name} <MonoLabel>{f.phone}</MonoLabel></span>
                      <MonoLabel active>{fmt(f.at)}</MonoLabel>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel label="Not interested (never called again)" aria="Not interested">
              {(stats?.notInterested || []).length === 0 ? (
                <Empty>Nobody yet.</Empty>
              ) : (
                <ul>
                  {stats.notInterested.map((n) => (
                    <li key={n.id} className="ds-row py-3 px-1" style={{ borderTop: '1px solid var(--mute)' }}>
                      <div className="flex justify-between gap-3">
                        <span>{n.name || 'Unknown'} <MonoLabel>{n.phone}</MonoLabel></span>
                        {n.doNotCall && <span className="ds-err">do not call</span>}
                      </div>
                      <div style={{ fontSize: 13, opacity: 0.6, marginTop: 2 }}>{n.reason}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        )}
      </main>
    </div>
  )
}
