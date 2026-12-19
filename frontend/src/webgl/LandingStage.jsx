import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import gsap from 'gsap'
import { Reel, webglAvailable } from './Reel.js'
import { FEATURES } from './features.js'
import { Bracket, Counter, MonoLabel, Pill, SplitText, UnderlineLink, prefersReducedMotion, isTestEnv } from '../ui/index.jsx'

const chunk3 = (text) => {
  const w = text.split(' '); const per = Math.ceil(w.length / 3)
  return [w.slice(0, per), w.slice(per, per * 2), w.slice(per * 2)].map((a) => a.join(' ')).filter(Boolean).join('\n')
}
const dateLabel = () => new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase()

/** No WebGL or reduced motion: the same copy as a plain vertical list. */
function StaticList({ onGetStarted, onSeeDashboard }) {
  return (
    <section aria-label="Features" data-testid="static-stage" className="relative" style={{ padding: 'calc(var(--top) + 90px) var(--m) 80px' }}>
      <SplitText as="h1" text={'Next-gen outreach\nwith AI Voice Agents'} className="font-medium" />
      <style>{'.ds-h1{font-size:clamp(44px,8vw,120px);letter-spacing:-.04em;line-height:.98;font-family:var(--sans)}'}</style>
      <div className="mt-10 flex flex-wrap gap-4">
        <Pill onClick={onGetStarted} style={{ width: 220 }}>Get Started</Pill>
        <Pill outline onClick={onSeeDashboard} style={{ width: 220 }}>Log in</Pill>
      </div>
      <ol className="mt-24" style={{ borderTop: '1px solid var(--rule)' }}>
        {FEATURES.map((f, i) => (
          <li key={f.name} className="grid grid-cols-12 gap-6 py-6" style={{ borderBottom: '1px solid var(--rule)' }}>
            <Counter value={i + 1} total={FEATURES.length} className="col-span-3 md:col-span-2" />
            <div className="col-span-9 md:col-span-4" style={{ fontFamily: 'var(--sans)', fontSize: 24, letterSpacing: '-.02em' }}>{f.name}</div>
            <MonoLabel className="col-span-12 md:col-span-2">{f.tag}</MonoLabel>
            <p className="col-span-12 md:col-span-4" style={{ opacity: 0.7, fontSize: 14, lineHeight: 1.5 }}>{f.desc}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}

export default function LandingStage({ onGetStarted, onSeeDashboard, ready = true }) {
  const useGl = useMemo(() => !isTestEnv() && !prefersReducedMotion() && webglAvailable(), [])
  const canvas = useRef(null)
  const reel = useRef(null)
  const frameBox = useRef(null)
  const ghostTrack = useRef(null)
  const ghostWrap = useRef(null)
  const frameNum = useRef(null)
  const holdLabel = useRef(null)
  const bar = useRef(null)
  const [index, setIndex] = useState(0)
  const [info, setInfo] = useState(false)
  const mobile = typeof window !== 'undefined' && window.innerWidth < 768

  useEffect(() => {
    if (!useGl || !canvas.current) return undefined
    const r = new Reel(canvas.current, {
      mobile,
      onIndex: (i) => setIndex(i),
      onVelocity: (v) => { if (ghostWrap.current) ghostWrap.current.style.setProperty('--split', `${Math.min(Math.abs(v) * 6, 14).toFixed(2)}px`) },
      onFrame: (p, total, held) => {
        if (frameNum.current) frameNum.current.textContent = `F ${String(p).padStart(3, '0')} / ${total}`
        if (holdLabel.current) holdLabel.current.textContent = held ? 'Held' : 'Playing. Hover to hold'
        if (bar.current) bar.current.style.transform = `scaleX(${p / total})`
        if (frameBox.current && reel.current) {
          const b = reel.current.activeRect()
          frameBox.current.style.width = `${b.w}px`; frameBox.current.style.height = `${b.h}px`
        }
      },
    })
    reel.current = r
    return () => { r.dispose(); reel.current = null }
  }, [useGl, mobile])

  // Ghost title: slide the track so the active name is centred; neighbours are dimmed
  useLayoutEffect(() => {
    const track = ghostTrack.current
    if (!track) return
    const el = track.children[index * 2]
    if (!el) return
    const x = window.innerWidth / 2 - (el.offsetLeft + el.offsetWidth / 2)
    gsap.to(track, { x, duration: prefersReducedMotion() ? 0 : 1.1, ease: 'expo.out' })
  }, [index])

  // The site header steps aside while a card is open full screen
  useEffect(() => {
    document.documentElement.classList.toggle('stage-open', info)
    return () => document.documentElement.classList.remove('stage-open')
  }, [info])

  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape' && info) { setInfo(false); reel.current?.focus(false) } }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [info])

  if (!useGl) return <StaticList onGetStarted={onGetStarted} onSeeDashboard={onSeeDashboard} />

  const f = FEATURES[index]
  const first = index === 0 && !info
  const openInfo = () => { setInfo(true); reel.current?.focus(true) }
  const closeInfo = () => { setInfo(false); reel.current?.focus(false) }


  return (
    <section aria-label="Features" data-testid="stage" className="relative overflow-hidden" style={{ height: '100vh', touchAction: 'none' }}>
      {/* ghost title behind the reel */}
      <div ref={ghostWrap} aria-hidden="true" className="absolute inset-0 flex items-center pointer-events-none" style={{ zIndex: 1, mixBlendMode: 'difference', color: '#fff', ['--split']: '0px' }}>
        <div ref={ghostTrack} className="flex whitespace-nowrap" style={{ fontFamily: 'var(--sans)', fontWeight: 500, fontSize: '22vw', letterSpacing: '-.05em', lineHeight: 1, textShadow: 'calc(var(--split) * -1) 0 rgba(255,0,60,.9), var(--split) 0 rgba(0,200,255,.9)' }}>
          {FEATURES.map((x, i) => (
            <Fragment key={x.name}>
              <span style={{ opacity: i === index ? 0.6 : 0.1, transition: 'opacity .8s var(--expo)' }}>{x.name.toUpperCase()}</span>
              <span style={{ opacity: 0.12, padding: '0 .3em' }}>/</span>
            </Fragment>
          ))}
        </div>
      </div>

      <canvas ref={canvas} aria-label="Product feature reel" className="absolute inset-0 w-full h-full" style={{ zIndex: 2 }} />

      {/* the framed hit area over the active card */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none" style={{ zIndex: 3 }}>
        <Bracket ref={frameBox} className="pointer-events-auto" style={{ width: '36vw', height: '22.5vw', opacity: info ? 0 : 1, transition: 'opacity .6s var(--expo)', margin: 0 }}>
          <button type="button" aria-label={`Open ${f.name}`} data-hover className="absolute inset-0 w-full h-full" style={{ background: 'transparent' }}
            onMouseEnter={() => { if (reel.current) reel.current.held = true }}
            onMouseLeave={() => { if (reel.current) reel.current.held = false }}
            onClick={openInfo} />
          <MonoLabel key={f.tag} className="absolute" style={{ top: -22, left: 0, animation: 'ds-fade .6s var(--expo)' }}>{f.tag}</MonoLabel>
        </Bracket>
      </div>

      {/* HUD */}
      <div className="absolute inset-0 pointer-events-none" style={{ zIndex: 4, opacity: info ? 0 : 1, transition: 'opacity .6s var(--expo)' }}>
        <div className="absolute" style={{ left: 'var(--m)', top: mobile ? '22vh' : '50%', transform: mobile ? 'none' : 'translateY(-50%)' }}><Counter value={index + 1} total={FEATURES.length} /></div>
        <div className="absolute" style={{ right: 'var(--m)', top: mobile ? '22vh' : '50%', transform: mobile ? 'none' : 'translateY(-50%)' }}><MonoLabel>{dateLabel()}</MonoLabel></div>

        <div className="absolute pointer-events-auto" style={{ left: 'var(--m)', bottom: 'var(--m)', width: 'min(34vw, 420px)' }}>
          <MonoLabel className="block mb-2">Index</MonoLabel>
          <div role="list" className={mobile ? 'flex gap-5 overflow-x-auto' : ''}>
            {FEATURES.map((x, i) => (
              <button key={x.name} type="button" role="listitem" onClick={() => reel.current?.jumpTo(i)} data-hover
                className="grid w-full text-left" style={{ gridTemplateColumns: mobile ? 'auto' : 'minmax(0,22ch) 1fr', columnGap: 20, whiteSpace: 'nowrap' }}>
                <MonoLabel block active={i === index}>{x.name}</MonoLabel>
                {!mobile && <MonoLabel active={i === index}>{x.tag}</MonoLabel>}
              </button>
            ))}
          </div>
        </div>

        <div className="absolute pointer-events-auto hidden md:block" style={{ right: 'var(--m)', bottom: 'var(--m)', width: 'min(26vw, 340px)' }}>
          <MonoLabel className="flex justify-between mb-3"><span ref={holdLabel}>Playing. Hover to hold</span><span ref={frameNum}>F 000 / 240</span></MonoLabel>
          <SplitText key={index} text={chunk3(f.desc)} className="text-[14px] leading-[1.45]" />
          <div className="mt-3"><UnderlineLink onClick={onSeeDashboard}><MonoLabel active>See it in the dashboard</MonoLabel></UnderlineLink></div>
        </div>
      </div>

      {/* hero copy over the first card */}
      <div className="absolute inset-x-0 flex flex-col items-center text-center pointer-events-none" style={{ zIndex: 5, top: 'max(11vh, 128px)', opacity: first ? 1 : 0, transition: 'opacity .8s var(--expo)', color: '#ecece8' }}>
        <h1 aria-label="Next-gen outreach with AI Voice Agents">
          <SplitText text="Next-gen outreach" delay={ready ? 0.1 : 99} />
          <span style={{ display: 'inline-block', background: '#ecece8', color: '#0b0b0b', padding: '0 .22em', marginTop: '.06em' }}>
            <SplitText text="with AI Voice Agents" delay={ready ? 0.3 : 99} />
          </span>
        </h1>
      </div>
      <style>{'[data-testid="stage"] h1{font-family:var(--sans);font-size:clamp(28px,3.6vw,56px);letter-spacing:-.04em;line-height:1}@keyframes ds-fade{from{opacity:0}to{opacity:.6}}'}</style>
      <div className="absolute inset-x-0 flex justify-center gap-4" style={{ zIndex: 6, bottom: mobile ? 'calc(var(--m) + 54px)' : 'calc(var(--m) + 6px)', opacity: first ? 1 : 0, pointerEvents: first ? 'auto' : 'none', transition: 'opacity .8s var(--expo)' }}>
        <Pill onClick={onGetStarted} style={{ width: 168 }}>Get Started</Pill>
        <Pill outline onClick={onSeeDashboard} style={{ width: 168 }}>Log in</Pill>
      </div>

      {/* full-screen feature info */}
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between" style={{ zIndex: 7, padding: 'var(--m)', opacity: info ? 1 : 0, pointerEvents: info ? 'auto' : 'none', transition: 'opacity .6s var(--expo) .3s' }}>
        <div style={{ maxWidth: 520, background: 'rgba(11,11,11,.82)', color: '#ecece8', padding: 24 }}>
          <MonoLabel>{f.tag}</MonoLabel>
          <h2 style={{ fontFamily: 'var(--sans)', fontSize: 40, letterSpacing: '-.03em', margin: '8px 0 12px' }}>{f.name}</h2>
          <p style={{ fontSize: 15, lineHeight: 1.5, opacity: 0.8 }}>{f.desc}</p>
          <div style={{ height: 1, background: 'rgba(236,236,232,.2)', marginTop: 20 }}><div ref={bar} style={{ height: 1, background: '#fff', transformOrigin: 'left', transform: 'scaleX(0)' }} /></div>
        </div>
        <button type="button" onClick={closeInfo} data-hover aria-label="Close" style={{ background: '#ecece8', color: '#0b0b0b', padding: '10px 18px', fontFamily: 'var(--mono)', fontSize: 12, letterSpacing: '.06em', textTransform: 'uppercase', boxShadow: '0 0 0 1px #ecece8' }}>Close / Esc</button>
      </div>
    </section>
  )
}
