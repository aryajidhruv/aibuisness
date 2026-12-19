import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

const Ctx = createContext(null)

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// jsdom (tests) has no real layout or timing: skip decorative waits there
export const isTestEnv = () => typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)

const read = (k, d) => { try { return localStorage.getItem(k) ?? d } catch { return d } }
const write = (k, v) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(() => (read('calliq.theme', 'dark') === 'paper' ? 'paper' : 'dark'))
  const [sound, setSound] = useState(() => read('calliq.sound', 'off') === 'on')
  const audio = useRef(null)

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    write('calliq.theme', theme)
  }, [theme])
  useEffect(() => { write('calliq.sound', sound ? 'on' : 'off') }, [sound])

  // The colour transition is only switched on for a toggle, so first paint never animates
  const toggleTheme = useCallback(() => {
    const root = document.documentElement
    root.classList.add('themed')
    setTheme((t) => (t === 'dark' ? 'paper' : 'dark'))
    setTimeout(() => root.classList.remove('themed'), 700)
  }, [])

  // A soft UI tick, only when Sound is on
  const tick = useCallback((freq = 520) => {
    if (!sound || prefersReducedMotion()) return
    try {
      const AC = window.AudioContext || window.webkitAudioContext
      if (!AC) return
      audio.current = audio.current || new AC()
      const ac = audio.current
      const o = ac.createOscillator(); const g = ac.createGain()
      o.type = 'sine'; o.frequency.value = freq
      g.gain.setValueAtTime(0.0001, ac.currentTime)
      g.gain.exponentialRampToValueAtTime(0.03, ac.currentTime + 0.01)
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.08)
      o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.09)
    } catch { /* audio not allowed yet */ }
  }, [sound])

  const value = useMemo(() => ({ theme, toggleTheme, sound, toggleSound: () => setSound((s) => !s), tick }), [theme, toggleTheme, sound, tick])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

const fallback = { theme: 'dark', toggleTheme() {}, sound: false, toggleSound() {}, tick() {} }
export const useTheme = () => useContext(Ctx) || fallback
