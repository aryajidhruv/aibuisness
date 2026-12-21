import { forwardRef, useEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import { prefersReducedMotion, isTestEnv, useTheme } from './theme.jsx'

export { ThemeProvider, useTheme, prefersReducedMotion, isTestEnv } from './theme.jsx'

const pad = (n, w = 3) => String(Math.max(0, Math.round(n))).padStart(w, '0')

/** Mono micro-UI text. `active` makes it 100% (and an inverted block with `block`). */
export function MonoLabel({ as: Tag = 'span', active = false, block = false, className = '', children, ...rest }) {
  return (
    <Tag data-active={active ? 'true' : undefined} className={`ds-mono ${block ? 'ds-block' : ''} ${className}`} {...rest}>
      {children}
    </Tag>
  )
}

/** Shimmering placeholder block shown while data loads. Size it with w/h; decorative, so hidden from screen readers. */
export function Skeleton({ w = '100%', h = 14, className = '', style }) {
  return <div aria-hidden="true" className={`ds-skel ${className}`} style={{ width: w, height: h, ...style }} />
}

/** Four corner ticks around any element. */
export const Bracket = forwardRef(function Bracket({ as: Tag = 'div', className = '', children, ...rest }, ref) {
  return (
    <Tag ref={ref} className={`ds-bracket ${className}`} {...rest}>
      <i /><i /><i /><i />
      {children}
    </Tag>
  )
})

/** "002 / 008" */
export function Counter({ value, total, width = 3, className = '' }) {
  return <MonoLabel className={className}>{pad(value, width)} / {pad(total, width)}</MonoLabel>
}

/** HH:MM:SS plus the time zone, ticking every second. */
export function LiveClock({ className = '' }) {
  const fmt = () => {
    const d = new Date()
    const tz = new Intl.DateTimeFormat('en', { timeZoneName: 'short' }).formatToParts(d).find((p) => p.type === 'timeZoneName')?.value || ''
    return `${[d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => pad(n, 2)).join(':')} ${tz}`
  }
  const [text, setText] = useState(fmt)
  useEffect(() => {
    const t = setInterval(() => setText(fmt()), 1000)
    return () => clearInterval(t)
  }, [])
  return <MonoLabel className={className} data-testid="live-clock">{text}</MonoLabel>
}

/**
 * Line-masked reveal: each line (split on "\n") sits in an overflow-hidden mask and its words
 * slide up from translateY(100%), stagger .03s, expo.out.
 */
export function SplitText({ text, as: Tag = 'div', className = '', style, delay = 0, onView = false, stagger = 0.03, duration = 1.1 }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const inners = el.querySelectorAll('.ds-split-inner')
    if (prefersReducedMotion() || isTestEnv()) { gsap.set(inners, { yPercent: 0 }); return undefined }
    gsap.set(inners, { yPercent: 110 })
    let tween
    const play = () => { tween = gsap.to(inners, { yPercent: 0, duration, stagger, delay, ease: 'expo.out' }) }
    if (!onView || typeof IntersectionObserver === 'undefined') { play(); return () => tween?.kill() }
    const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) { play(); io.disconnect() } }, { threshold: 0.3 })
    io.observe(el)
    return () => { io.disconnect(); tween?.kill() }
  }, [text, delay, onView, stagger, duration])

  return (
    <Tag ref={ref} style={style} className={className} aria-label={text.replace(/\n/g, ' ')}>
      {String(text).split('\n').map((line, i) => (
        <span key={i} className="ds-split-line" aria-hidden="true">
          {line.split(' ').map((w, j, arr) => (
            <span key={j} className="ds-split-inner">{w}{j < arr.length - 1 ? '\u00a0' : ''}</span>
          ))}
        </span>
      ))}
    </Tag>
  )
}

/** Accent button: hover darkens to --deep and scales 1.02. */
export function Pill({ as: Tag = 'button', outline = false, className = '', children, ...rest }) {
  const { tick } = useTheme()
  return (
    <Tag className={`ds-pill ${outline ? 'ds-outline' : ''} ${className}`} onMouseEnter={() => tick(640)} {...rest}>
      {children}
    </Tag>
  )
}

/** Text link whose underline draws in on hover. */
export function UnderlineLink({ as: Tag = 'button', className = '', children, ...rest }) {
  return <Tag className={`ds-ul ${className}`} {...rest}>{children}</Tag>
}

/** A number that counts up when it appears. */
export function CountUp({ value, duration = 1.4, format = (n) => Math.round(n).toLocaleString(), className = '' }) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() || isTestEnv() ? value : 0))
  useEffect(() => {
    if (prefersReducedMotion() || isTestEnv()) { setShown(value); return undefined }
    const o = { v: 0 }
    const tw = gsap.to(o, { v: Number(value) || 0, duration, ease: 'expo.out', onUpdate: () => setShown(o.v) })
    return () => tw.kill()
  }, [value, duration])
  return <span className={className} style={{ fontVariantNumeric: 'tabular-nums' }}>{format(shown)}</span>
}

/** White dot that becomes a ring over interactive elements. Mouse only, never with reduced motion. */
export function CustomCursor() {
  const dot = useRef(null)
  const [ring, setRing] = useState(false)
  useEffect(() => {
    const fine = window.matchMedia?.('(hover: hover) and (pointer: fine)').matches
    if (!fine || prefersReducedMotion() || isTestEnv()) return undefined
    document.documentElement.classList.add('has-cursor')
    const x = gsap.quickTo(dot.current, 'x', { duration: 0.25, ease: 'expo.out' })
    const y = gsap.quickTo(dot.current, 'y', { duration: 0.25, ease: 'expo.out' })
    const move = (e) => { x(e.clientX); y(e.clientY); setRing(!!e.target.closest?.('a,button,[role="button"],[data-hover],input,textarea,select,label')) }
    window.addEventListener('mousemove', move)
    return () => { window.removeEventListener('mousemove', move); document.documentElement.classList.remove('has-cursor') }
  }, [])
  if (typeof window !== 'undefined' && (isTestEnv() || !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches)) return null
  return <div ref={dot} className="ds-cursor" data-ring={ring} aria-hidden="true" />
}

/** Black clip-path wipe between routes. `run(fn)` covers the screen, runs fn, then uncovers. */
export function useRouteWipe() {
  const el = useRef(null)
  const node = <div ref={el} className="ds-wipe" aria-hidden="true" />
  const run = (change) => {
    if (!el.current || prefersReducedMotion() || isTestEnv()) { change(); return }
    gsap.timeline()
      .set(el.current, { clipPath: 'inset(100% 0 0 0)' })
      .to(el.current, { clipPath: 'inset(0% 0 0 0)', duration: 0.3, ease: 'power3.inOut' })
      .add(change)
      .to(el.current, { clipPath: 'inset(0 0 100% 0)', duration: 0.3, ease: 'power3.inOut' })
  }
  return { node, run }
}
