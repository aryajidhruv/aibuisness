import { useState, useEffect } from 'react'
import LandingPage from './pages/LandingPage'
import OnboardingPage from './pages/OnboardingPage'
import DashboardPage from './pages/DashboardPage'
import CampaignPage from './pages/CampaignPage'
import ResultsPage from './pages/ResultsPage'
import Login from './pages/Login'
import Signup from './pages/Signup'
import DialerPage from './pages/DialerPage'
import WorkflowPage from './pages/WorkflowPage'
import GuidePage from './pages/GuidePage'
import React from 'react'
import { CustomCursor, Skeleton, useRouteWipe } from './ui'
import { SiteHeader } from './ui/Header'
import { Loader } from './ui/Loader'
import axios from 'axios'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5001'

// Pages that need a login. The current page lives in the URL hash so a refresh keeps you where you were.
const PRIVATE_PAGES = ['dashboard', 'campaign', 'results', 'dialer', 'workflow', 'onboarding']
// Only a browser refresh restores the page; opening localhost:5173 fresh (even with an old #/workflow in the URL) starts at the landing page
const isReload = () => performance.getEntriesByType?.('navigation')?.[0]?.type === 'reload'
// Public pages that live at their own path (no login). /guide opens the first-time visitor guide.
const PUBLIC_PATHS = { guide: '/guide' }
const pageFromPath = () => Object.keys(PUBLIC_PATHS).find((k) => PUBLIC_PATHS[k] === window.location.pathname.replace(/\/+$/, '')) || null
const pageFromHash = () => {
  if (!isReload()) return null
  const p = window.location.hash.replace(/^#\/?/, '')
  return PRIVATE_PAGES.includes(p) ? p : null
}

export default function App() {
  const [page, setPage] = useState(() => pageFromPath() || 'landing')
  const [loggedIn, setLoggedIn] = useState(false)
  const [campaign, setCampaign] = useState(null)
  const [authChecked, setAuthChecked] = useState(false) // ✅ pehle check karo, phir render karo

  const wipe = useRouteWipe()
  const navigate = (to, data) => wipe.run(() => {
    if (data) setCampaign(data)
    setPage(to)
    if (PRIVATE_PAGES.includes(to)) setLoggedIn(true)
    window.history.replaceState(null, '', PRIVATE_PAGES.includes(to) ? `#/${to}` : (PUBLIC_PATHS[to] || '/'))
    window.scrollTo(0, 0)
  })

  // ✅ App load hote hi cookie check karo
  useEffect(() => {
    const checkAuth = async () => {
      try {
        const res = await axios.get(`${API_BASE}/api/auth/me`, {
          withCredentials: true // cookie automatically jaayegi
        })
        if (res.data.success) {
          // Cookie valid hai — dashboard pe bhejo
          setLoggedIn(true)
          // Bare localhost:5173 shows the landing page; a #/page link (set while you navigate) restores that page
          const wanted = pageFromHash()
          if (wanted) setPage(wanted)
          else window.history.replaceState(null, '', window.location.pathname + window.location.search) // drop a stale #/page
        }
      } catch (err) {
        if (pageFromHash() && err.response?.status === 401) setPage('login') // wanted a private page: ask for login
        // Cookie nahi hai ya expire ho gayi — landing page pe rehne do
        console.log('Not logged in, showing landing page')
      } finally {
        setAuthChecked(true) // check complete
      }
    }
    checkAuth()
  }, [])

  // Any API call that comes back 401 means the session ended: go to the login page instead of failing silently
  useEffect(() => {
    const onUnauthorized = () => setPage((p) => (PRIVATE_PAGES.includes(p) ? 'login' : p))
    window.addEventListener('calliq:unauthorized', onUnauthorized)
    return () => window.removeEventListener('calliq:unauthorized', onUnauthorized)
  }, [])

  // ✅ Jab tak auth check nahi hua, blank screen dikho (flicker avoid)
  if (!authChecked) {
    return (
      <div role="status" aria-label="Loading" style={{ minHeight: '100vh', background: 'var(--bg, #06080F)', padding: '32px var(--m, 32px)' }}>
        <div style={{ fontSize: 22, fontWeight: 900, color: 'var(--text, #fff)', letterSpacing: '-0.02em', marginBottom: 56 }}>Call<span style={{ color: '#60a5fa' }}>IQ</span></div>
        <Skeleton w="min(520px, 80%)" h={56} style={{ marginBottom: 40 }} />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6" style={{ marginBottom: 40 }}>
          {[1, 2, 3, 4].map((i) => <Skeleton key={i} h={110} />)}
        </div>
        <div className="grid gap-3">{[1, 2, 3, 4].map((i) => <Skeleton key={i} h={22} />)}</div>
      </div>
    )
  }

  return (
    <>
      {wipe.node}
      <CustomCursor />
      <Loader />
      {['landing', 'login', 'signup', 'guide'].includes(page) && (
        <SiteHeader
          current={page === 'landing' ? 'home' : page}
          loggedIn={loggedIn}
          onHome={() => (page === 'landing' ? window.scrollTo({ top: 0, behavior: 'smooth' }) : navigate('landing'))}
          onLogin={() => navigate(loggedIn ? 'dashboard' : 'login')}
        />
      )}
      {page === 'guide' && <GuidePage navigate={navigate} loggedIn={loggedIn} />}
      {page === 'landing' && <LandingPage navigate={navigate} loggedIn={loggedIn} />}
      {page === 'onboarding' && <OnboardingPage navigate={navigate} />}
      {page === 'dashboard' && (
        <DashboardPage navigate={navigate} campaign={campaign} />
      )}
      {page === 'campaign' && (
        <CampaignPage navigate={navigate} campaign={campaign} />
      )}
      {page === 'results' && (
        <ResultsPage navigate={navigate} campaign={campaign} />
      )}
      {page === 'login' && <Login navigate={navigate} />}
      {page === 'signup' && <Signup navigate={navigate} />}
      {page === 'dialer' && <DialerPage navigate={navigate} />}
      {page === 'workflow' && <WorkflowPage navigate={navigate} />}
    </>
  )
}