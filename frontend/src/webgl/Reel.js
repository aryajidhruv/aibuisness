import * as THREE from 'three'
import gsap from 'gsap'
import { FEATURES } from './features.js'
import { makeTexture } from './textures.js'
import { vertexShader, fragmentShader } from './shaders.js'

const N = FEATURES.length
const FOV = 35
const CAM_Z = 8

/**
 * One shared canvas: a vertical reel of N textured planes driven by one smoothed progress value
 * (wheel, touch drag, arrow keys), RGB split + stretch on velocity, snap with GSAP, drifting particles.
 * Callbacks: onIndex(i), onVelocity(v), onFrame(playhead, total, held).
 */
export class Reel {
  constructor(canvas, { mobile = false, onIndex, onVelocity, onFrame } = {}) {
    this.canvas = canvas
    this.mobile = mobile
    this.cb = { onIndex, onVelocity, onFrame }
    this.state = { target: 0, progress: 0, vel: 0, focus: 0 }
    this.index = 0
    this.held = false
    this.playhead = 0
    this.mouse = { x: 0, y: 0 }
    this.idle = null
    this.dead = false
    this.paused = false

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50)
    this.camera.position.z = CAM_Z

    this.cards = FEATURES.map((f) => {
      const material = new THREE.ShaderMaterial({
        uniforms: { tMap: { value: makeTexture(f.kind) }, uVel: { value: 0 }, uDim: { value: 0 }, uAlpha: { value: 1 }, uBend: { value: 0.35 } },
        vertexShader, fragmentShader, transparent: true,
      })
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.625, 24, 24), material)
      this.scene.add(mesh)
      return mesh
    })

    const count = mobile ? 80 : 240
    const pos = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) { pos[i * 3] = (Math.random() - 0.5) * 16; pos[i * 3 + 1] = (Math.random() - 0.5) * 10; pos[i * 3 + 2] = (Math.random() - 0.5) * 6 - 1 }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 0.025, transparent: true, opacity: 0.7, depthWrite: false }))
    this.scene.add(this.points)

    this.onResize = this.onResize.bind(this)
    this.onWheel = this.onWheel.bind(this)
    this.onKey = this.onKey.bind(this)
    this.onDown = this.onDown.bind(this)
    this.onMove = this.onMove.bind(this)
    this.onUp = this.onUp.bind(this)
    this.onVis = () => { this.paused = document.hidden }
    window.addEventListener('resize', this.onResize)
    window.addEventListener('wheel', this.onWheel, { passive: false })
    window.addEventListener('keydown', this.onKey)
    window.addEventListener('pointerdown', this.onDown)
    window.addEventListener('pointermove', this.onMove)
    window.addEventListener('pointerup', this.onUp)
    document.addEventListener('visibilitychange', this.onVis)
    this.onResize()
    this.raf = requestAnimationFrame(() => this.loop())
  }

  onResize() {
    const w = this.canvas.clientWidth || window.innerWidth
    const h = this.canvas.clientHeight || window.innerHeight
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    const visH = 2 * CAM_Z * Math.tan((FOV * Math.PI) / 360)
    const visW = visH * this.camera.aspect
    this.cardW = Math.min(visW * (this.mobile ? 0.8 : 0.36), visH * 1.1)
    this.cardH = this.cardW * 0.625
    this.gap = this.cardH * 1.3
    this.visW = visW; this.visH = visH
  }

  clamp() { this.state.target = Math.max(0, Math.min(N - 1, this.state.target)) }

  nudge(d) {
    if (this.state.focus > 0.5) return
    gsap.killTweensOf(this.state, 'target')
    this.state.target += d
    this.clamp()
    clearTimeout(this.idle)
    this.idle = setTimeout(() => this.snap(), 140)
  }

  snap() { this.jumpTo(Math.round(this.state.target)) }

  jumpTo(i) {
    gsap.killTweensOf(this.state, 'target')
    gsap.to(this.state, { target: Math.max(0, Math.min(N - 1, i)), duration: 0.9, ease: 'expo.out' })
  }

  // The reel owns the wheel only while the stage is on screen; past the last card the page scrolls on
  atStage() { return window.scrollY < 4 }
  onWheel(e) {
    if (this.state.focus > 0.5 || !this.atStage()) return
    if (e.deltaY > 0 && this.state.target >= N - 1) return
    e.preventDefault(); this.nudge(e.deltaY * 0.0014)
  }
  onKey(e) {
    if (!this.atStage() || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); this.jumpTo(Math.round(this.state.target) + 1) }
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); this.jumpTo(Math.round(this.state.target) - 1) }
  }
  onDown(e) { this.drag = { y: e.clientY, moved: 0 } }
  onMove(e) {
    this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1
    this.mouse.y = (e.clientY / window.innerHeight) * 2 - 1
    if (this.drag && e.pointerType !== 'mouse') {
      const dy = this.drag.y - e.clientY; this.drag.y = e.clientY; this.drag.moved += Math.abs(dy)
      this.nudge(dy * 0.004)
    }
  }
  onUp() { this.drag = null }

  /** Open / close the full-screen info view for the active card. */
  focus(on) { gsap.to(this.state, { focus: on ? 1 : 0, duration: 0.9, ease: 'expo.inOut' }) }

  loop() {
    if (this.dead) return
    this.raf = requestAnimationFrame(() => this.loop())
    if (this.paused) return
    const s = this.state
    const prev = s.progress
    s.progress += (s.target - s.progress) * 0.1
    const raw = (s.progress - prev) * 60
    s.vel += (raw - s.vel) * 0.2
    s.vel += (0 - s.vel) * 0.08                       // lerp back to rest
    const idx = Math.round(s.progress)
    if (idx !== this.index) { this.index = idx; this.cb.onIndex?.(idx) }
    this.cb.onVelocity?.(s.vel)

    if (!this.held) this.playhead = (this.playhead + 1) % 240
    this.cb.onFrame?.(this.playhead, 240, this.held)

    this.cards.forEach((m, i) => {
      const d = i - s.progress
      const ad = Math.abs(d)
      const isActive = i === this.index
      const fs = isActive ? s.focus : 0
      const scale = (1 - Math.min(ad, 2) * 0.14) * (1 + fs * Math.max(1, (this.visW * 0.96) / this.cardW - 1))
      m.scale.set(this.cardW * scale, this.cardW * scale, 1)
      m.position.set(this.mouse.x * 0.05, -d * this.gap * (1 - fs) + this.mouse.y * -0.04, -ad * 0.5 - (isActive ? 0 : 0))
      m.rotation.x = d * 0.32 * (1 - fs)
      m.rotation.y = this.mouse.x * 0.06 * (1 - fs)
      const u = m.material.uniforms
      u.uVel.value = s.vel
      u.uDim.value = Math.min(ad, 1.2) / 1.2
      u.uAlpha.value = fs > 0 && !isActive ? 1 - fs : 1
    })
    this.points.position.x = this.mouse.x * -0.25
    this.points.position.y = this.mouse.y * 0.2
    this.points.rotation.y += 0.0006
    this.renderer.render(this.scene, this.camera)
  }

  /** Screen-space rect of the active card (for the HUD brackets). */
  activeRect() {
    const h = this.canvas.clientHeight || window.innerHeight
    const px = (h / this.visH)
    const f = 1 - Math.min(Math.abs(this.index - this.state.progress), 2) * 0.14
    return { w: this.cardW * f * px, h: this.cardH * f * px }
  }

  dispose() {
    this.dead = true
    cancelAnimationFrame(this.raf); clearTimeout(this.idle)
    gsap.killTweensOf(this.state)
    window.removeEventListener('resize', this.onResize)
    window.removeEventListener('wheel', this.onWheel)
    window.removeEventListener('keydown', this.onKey)
    window.removeEventListener('pointerdown', this.onDown)
    window.removeEventListener('pointermove', this.onMove)
    window.removeEventListener('pointerup', this.onUp)
    document.removeEventListener('visibilitychange', this.onVis)
    this.cards.forEach((m) => { m.geometry.dispose(); m.material.uniforms.tMap.value.dispose(); m.material.dispose() })
    this.points.geometry.dispose(); this.points.material.dispose()
    this.renderer.dispose()
  }
}

export const webglAvailable = () => {
  try {
    const c = document.createElement('canvas')
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')))
  } catch { return false }
}
