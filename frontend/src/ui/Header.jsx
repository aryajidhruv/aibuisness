import { useEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import { MonoLabel, LiveClock, UnderlineLink, useTheme, prefersReducedMotion, isTestEnv } from './index.jsx'

const scrollToId = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })

/**
 * Fixed 4-column mono header. `loggedIn` decides where "Log in" goes (App owns the rule, the header
 * only calls onLogin / onHome). `current` inverts the matching nav item.
 */
export function SiteHeader({ current = 'home', onHome, onLogin, loggedIn = false }) {
  const { theme, toggleTheme, sound, toggleSound, tick } = useTheme()
  const [open, setOpen] = useState(false)
  const overlay = useRef(null)
  const [hidden, setHidden] = useState(false)
  const [solid, setSolid] = useState(false)

  // Over the page content the header slides away on scroll down and returns (on a solid bar) on scroll up
  useEffect(() => {
    let last = window.scrollY
    const onScroll = () => {
      const y = window.scrollY
      setSolid(y > 80)
      setHidden(y > 120 && y > last)
      last = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const nav = [
    { id: 'product', label: 'Product', go: () => { onHome?.(); setTimeout(() => scrollToId('features'), 50) } },
    { id: 'pricing', label: 'Pricing', go: () => { onHome?.(); setTimeout(() => scrollToId('pricing'), 50) } },
    { id: 'login', label: 'Log in', go: () => onLogin?.() },
  ]

  // Menu overlay: links stagger in through a clip-path mask
  useEffect(() => {
    if (!open || !overlay.current || prefersReducedMotion() || isTestEnv()) return undefined
    const links = overlay.current.querySelectorAll('[data-mm]')
    gsap.fromTo(overlay.current, { clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0% 0)', duration: 0.7, ease: 'expo.out' })
    const tw = gsap.fromTo(links, { clipPath: 'inset(0 0 100% 0)', y: 24 }, { clipPath: 'inset(0 0 0% 0)', y: 0, duration: 0.9, stagger: 0.07, delay: 0.15, ease: 'expo.out' })
    return () => tw.kill()
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open])

  const item = (n) => (
    <button key={n.id} type="button" onMouseEnter={() => tick()} onClick={() => { setOpen(false); n.go() }} className="text-left">
      <MonoLabel block active={current === n.id}>{n.label}</MonoLabel>
    </button>
  )

  return (
    <>
      <header role="banner" className="ds-header fixed top-0 inset-x-0 z-50 pointer-events-none mix-blend-normal" style={{ paddingTop: 22, paddingBottom: solid ? 14 : 0, color: 'var(--text)', background: solid ? 'var(--bg)' : 'transparent', transform: hidden ? 'translateY(-110%)' : 'none', transition: 'transform .6s var(--expo), background-color .4s' }}>
        <div className="ds-grid pointer-events-none" style={{ alignItems: 'start' }}>
          <div className="col-span-6 md:col-span-3 pointer-events-auto">
            <button type="button" onClick={onHome} className="text-left" aria-label="CallIQ home">
              <span style={{ display: 'inline-block', background: 'var(--text)', color: 'var(--bg)', fontFamily: 'var(--mono)', fontSize: 14, fontWeight: 500, letterSpacing: '.06em', textTransform: 'uppercase', padding: '0 10px', lineHeight: '24px' }}>CallIQ</span><br />
              <MonoLabel className="inline-flex items-center gap-2"><span className="pulse-dot" aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: '#22c55e', display: 'inline-block' }} />Live</MonoLabel>
            </button>
          </div>

          <div className="hidden md:block col-span-3 pointer-events-auto">
            <MonoLabel>Available worldwide</MonoLabel><br />
            <LiveClock />
          </div>

          <div className="hidden md:flex col-span-3 flex-col items-start pointer-events-auto">
            <button type="button" onClick={toggleTheme} aria-pressed={theme === 'paper'} data-hover>
              <MonoLabel>Lights {theme === 'paper' ? 'on' : 'off'}</MonoLabel>
            </button>
            <button type="button" onClick={toggleSound} aria-pressed={sound} data-hover>
              <MonoLabel>Sound {sound ? 'on' : 'off'}</MonoLabel>
            </button>
          </div>

          <nav aria-label="Primary" className="hidden md:flex col-span-3 flex-col items-start gap-0.5 pointer-events-auto">
            {nav.map(item)}
          </nav>

          {/* narrow widths: logo | menu | Log in */}
          <div className="md:hidden col-span-6 flex justify-end items-start gap-5 pointer-events-auto">
            <button type="button" onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open}><MonoLabel active>Menu</MonoLabel></button>
            <button type="button" onClick={() => onLogin?.()}><MonoLabel block active={current === 'login'}>Log in</MonoLabel></button>
          </div>
        </div>
      </header>

      {open && (
        <div ref={overlay} role="dialog" aria-modal="true" aria-label="Menu" className="fixed inset-0 z-[60] flex flex-col" style={{ background: '#0b0b0b', color: '#ecece8', padding: 'var(--top) var(--m)' }}>
          <div className="flex justify-between">
            <MonoLabel active>CallIQ</MonoLabel>
            <button type="button" onClick={() => setOpen(false)}><MonoLabel active>Close / Esc</MonoLabel></button>
          </div>
          <div className="mt-16 flex flex-col gap-3" style={{ fontFamily: 'var(--sans)' }}>
            {nav.map((n) => (
              <div key={n.id} data-mm style={{ overflow: 'hidden' }}>
                <button type="button" onClick={() => { setOpen(false); n.go() }} className="text-left" style={{ fontSize: 'clamp(40px, 12vw, 72px)', letterSpacing: '-0.03em', lineHeight: 1.05 }}>{n.label}</button>
              </div>
            ))}
          </div>
          <div className="mt-auto flex gap-6" data-mm>
            <button type="button" onClick={toggleTheme}><MonoLabel>Lights {theme === 'paper' ? 'on' : 'off'}</MonoLabel></button>
            <button type="button" onClick={toggleSound}><MonoLabel>Sound {sound ? 'on' : 'off'}</MonoLabel></button>
          </div>
        </div>
      )}
    </>
  )
}

/** 48px bar used inside the app (dashboard, builder): logo, breadcrumb, run status, user menu. */
export function AppBar({ crumb = '', status = '', onHome, onLogout, children }) {
  const { theme, toggleTheme } = useTheme()
  return (
    <header role="banner" className="sticky top-0 z-40 flex items-center gap-6" style={{ height: 48, padding: '0 var(--m)', background: 'var(--bg)', borderBottom: '1px solid var(--mute)' }}>
      <button type="button" onClick={onHome}><MonoLabel active>CallIQ</MonoLabel></button>
      <MonoLabel>/ {crumb}</MonoLabel>
      <div className="ml-auto flex items-center gap-6">
        {status && <MonoLabel data-testid="run-status">{status}</MonoLabel>}
        <button type="button" onClick={toggleTheme}><MonoLabel>Lights {theme === 'paper' ? 'on' : 'off'}</MonoLabel></button>
        {children}
        {onLogout && <UnderlineLink onClick={onLogout}><MonoLabel active>Log out</MonoLabel></UnderlineLink>}
      </div>
    </header>
  )
}

const APP_NAV = [
  { label: 'Dashboard', target: 'dashboard' },
  { label: 'Workflow builder', target: 'workflow' },
  { label: 'Auto-dialer', target: 'dialer' },
  { label: 'Results', target: 'results' },
]

/** In-app page links for the AppBar; the current page is an inverted block. */
export function AppNav({ current, navigate }) {
  return (
    <nav className="hidden md:flex gap-4" aria-label="App">
      {APP_NAV.map((n) => (
        <button key={n.label} type="button" onClick={() => navigate(n.target)}><MonoLabel block active={n.target === current}>{n.label}</MonoLabel></button>
      ))}
    </nav>
  )
}
