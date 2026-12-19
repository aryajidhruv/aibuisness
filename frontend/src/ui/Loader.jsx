import { useEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import { MonoLabel, prefersReducedMotion, isTestEnv } from './index.jsx'

const KEY = 'calliq.loaded'
export const loaderAlreadyPlayed = () => { try { return sessionStorage.getItem(KEY) === '1' } catch { return false } }

/**
 * Once-per-session loader: a 000 / 100 counter, two viewfinder brackets that expand when it hits 100,
 * then the page is revealed. It waits for fonts before it starts.
 */
export function Loader({ onDone }) {
  const root = useRef(null)
  const num = useRef(null)
  const left = useRef(null)
  const right = useRef(null)
  const [gone, setGone] = useState(false)

  useEffect(() => {
    const finish = () => { try { sessionStorage.setItem(KEY, '1') } catch { /* private mode */ } setGone(true); onDone?.() }
    if (loaderAlreadyPlayed() || isTestEnv()) { finish(); return undefined }
    if (prefersReducedMotion()) { finish(); return undefined }
    let tl; let dead = false
    const fonts = document.fonts?.ready ?? Promise.resolve()
    Promise.race([fonts, new Promise((r) => setTimeout(r, 2500))]).then(() => {
      if (dead) return
      const o = { v: 0 }
      tl = gsap.timeline({ onComplete: finish })
      tl.to(o, { v: 100, duration: 1.4, ease: 'power2.inOut', onUpdate: () => { if (num.current) num.current.textContent = String(Math.round(o.v)).padStart(3, '0') + ' / 100' } })
        .to(left.current, { x: '-38vw', duration: 1.2, ease: 'expo.inOut' }, '+=0.1')
        .to(right.current, { x: '38vw', duration: 1.2, ease: 'expo.inOut' }, '<')
        .to(root.current, { clipPath: 'inset(0 0 100% 0)', duration: 1.0, ease: 'expo.inOut' }, '<0.15')
    })
    return () => { dead = true; tl?.kill() }
  }, [])

  if (gone) return null
  const tick = { width: 34, height: 54, border: '1px solid #fff', position: 'absolute', top: '50%', marginTop: -27 }
  return (
    <div ref={root} role="status" aria-label="Loading" className="fixed inset-0 z-[9995]" style={{ background: '#0b0b0b', color: '#fff' }}>
      <div style={{ position: 'absolute', left: 'var(--m)', bottom: 'var(--m)' }}><span ref={num} className="ds-mono" style={{ opacity: 1 }}>000 / 100</span></div>
      <div style={{ position: 'absolute', right: 'var(--m)', bottom: 'var(--m)' }}><MonoLabel active>CallIQ, loading</MonoLabel></div>
      <div ref={left} style={{ ...tick, left: 'calc(50% - 40px)', borderRight: 0 }} />
      <div ref={right} style={{ ...tick, left: 'calc(50% + 6px)', borderLeft: 0 }} />
    </div>
  )
}
