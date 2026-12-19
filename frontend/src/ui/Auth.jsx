import { useEffect, useRef } from 'react'
import { Bracket, MonoLabel, SplitText, prefersReducedMotion, isTestEnv } from './index.jsx'

/** A few faint dots drifting behind the auth pages. Skipped for reduced motion. */
function Dots() {
  const ref = useRef(null)
  useEffect(() => {
    const c = ref.current
    if (!c || prefersReducedMotion() || isTestEnv()) return undefined
    const ctx = c.getContext('2d')
    let raf; const dots = Array.from({ length: 50 }, () => ({ x: Math.random(), y: Math.random(), v: 0.00006 + Math.random() * 0.00012 }))
    const size = () => { c.width = window.innerWidth; c.height = window.innerHeight }
    size(); window.addEventListener('resize', size)
    const tick = () => {
      ctx.clearRect(0, 0, c.width, c.height); ctx.fillStyle = 'rgba(255,255,255,.35)'
      dots.forEach((d) => { d.y -= d.v * 16; if (d.y < 0) d.y = 1; ctx.fillRect(d.x * c.width, d.y * c.height, 1.5, 1.5) })
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', size) }
  }, [])
  return <canvas ref={ref} aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none" />
}

/** Flat page, 420px column framed by Brackets. */
export function AuthShell({ title, subtitle, children, footer }) {
  return (
    <main className="relative min-h-screen flex items-center justify-center px-5" style={{ background: 'var(--bg)', color: 'var(--text)', paddingTop: 140, paddingBottom: 60 }}>
      <Dots />
      <Bracket className="relative w-full" style={{ maxWidth: 420, padding: '36px 32px' }}>
        <SplitText as="h1" text={title} style={{ fontFamily: 'var(--sans)', fontSize: 44, letterSpacing: '-.04em', lineHeight: 1, fontWeight: 500 }} />
        <MonoLabel className="block mt-3 mb-8">{subtitle}</MonoLabel>
        {children}
        {footer && <div className="mt-8">{footer}</div>}
      </Bracket>
    </main>
  )
}

/** Mono label above an underline-only input; the mono error sits under the field. */
export function Field({ label, error, ...input }) {
  return (
    <label className="ds-field mb-6">
      <MonoLabel className="block">{label}</MonoLabel>
      <input aria-invalid={error ? 'true' : undefined} {...input} />
      <span className="ds-line" />
      {error && <span role="alert" className="ds-err block mt-2">{error}</span>}
    </label>
  )
}
