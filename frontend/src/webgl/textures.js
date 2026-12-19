import * as THREE from 'three'

const W = 1024
const H = 640
const BG = '#121212'
const FG = '#ecece8'
const DIM = 'rgba(236,236,232,0.45)'
const FONT = '12px "IBM Plex Mono", ui-monospace, Menlo, monospace'

function frame(ctx, title, right) {
  ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H)
  ctx.strokeStyle = 'rgba(236,236,232,0.18)'; ctx.lineWidth = 1
  ctx.strokeRect(0.5, 0.5, W - 1, H - 1)
  ctx.beginPath(); ctx.moveTo(0, 44.5); ctx.lineTo(W, 44.5); ctx.stroke()
  ctx.fillStyle = DIM; ctx.font = FONT; ctx.textBaseline = 'middle'
  ctx.fillText(title.toUpperCase(), 20, 22)
  ctx.textAlign = 'right'; ctx.fillText(right.toUpperCase(), W - 20, 22); ctx.textAlign = 'left'
}

const draw = {
  transcript(ctx) {
    frame(ctx, 'Call transcript', 'Live 00:42')
    const lines = [
      ['AGENT', 'Hi Rahul, this is an AI assistant calling for Acme. Is now a good time?'],
      ['RAHUL', 'Yes, go ahead. What is this about?'],
      ['AGENT', 'We help teams cut missed leads. Can I ask two quick questions?'],
      ['RAHUL', 'Sure. We do lose a few every week.'],
      ['AGENT', 'How many leads come in per week, roughly?'],
      ['RAHUL', 'Maybe forty. Call me Thursday and I will tell you more.'],
    ]
    let y = 90
    lines.forEach(([who, text], i) => {
      ctx.font = FONT; ctx.fillStyle = who === 'AGENT' ? '#5b7bff' : DIM; ctx.fillText(who, 28, y)
      ctx.font = '20px Helvetica, Arial, sans-serif'; ctx.fillStyle = i === lines.length - 1 ? FG : 'rgba(236,236,232,0.75)'
      ctx.fillText(text, 120, y + 1); y += 70
    })
  },
  waveform(ctx) {
    frame(ctx, 'Call audio', '01:12')
    ctx.fillStyle = FG
    for (let i = 0; i < 120; i++) {
      const a = (Math.sin(i * 0.31) + Math.sin(i * 0.77 + 1.3) * 0.7 + Math.sin(i * 0.11) * 0.5) * 0.5
      const h = 20 + Math.abs(a) * 190
      ctx.globalAlpha = i < 70 ? 1 : 0.28
      ctx.fillRect(40 + i * 7.6, H / 2 + 20 - h / 2, 3, h)
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = '#133dfb'; ctx.fillRect(40 + 70 * 7.6, 150, 2, 340)
    ctx.fillStyle = DIM; ctx.font = FONT; ctx.fillText('AGENT', 40, 580); ctx.fillText('CUSTOMER', 160, 580)
  },
  gauge(ctx) {
    frame(ctx, 'Lead score', 'Rahul S.')
    const cx = W / 2; const cy = 400; const r = 210
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(236,236,232,0.18)'
    ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI, 2 * Math.PI); ctx.stroke()
    ctx.strokeStyle = '#133dfb'; ctx.lineWidth = 6
    ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI, Math.PI + Math.PI * 0.85); ctx.stroke()
    ctx.fillStyle = FG; ctx.font = '140px Helvetica, Arial, sans-serif'; ctx.textAlign = 'center'
    ctx.fillText('85', cx, cy - 40)
    ctx.font = FONT; ctx.fillStyle = DIM
    ctx.fillText('INTERESTED. CALLBACK THURSDAY 10:00', cx, cy + 40)
    ctx.fillText('0', cx - r, cy + 30); ctx.fillText('100', cx + r, cy + 30)
    ctx.textAlign = 'left'
  },
  graph(ctx) {
    frame(ctx, 'Workflow', 'Run 014')
    const nodes = [['UPLOAD LIST', 90, 150], ['VOICE CALL', 330, 150], ['SCORE LEAD', 570, 150], ['INTERESTED?', 570, 330], ['FOLLOW-UP', 810, 270], ['SMS', 810, 420]]
    ctx.strokeStyle = 'rgba(236,236,232,0.4)'; ctx.lineWidth = 1
    const edge = (a, b) => { ctx.beginPath(); ctx.moveTo(nodes[a][1] + 150, nodes[a][2] + 30); ctx.lineTo(nodes[b][1], nodes[b][2] + 30); ctx.stroke() }
    edge(0, 1); edge(1, 2); edge(3, 4); edge(3, 5)
    ctx.beginPath(); ctx.moveTo(660, 210); ctx.lineTo(660, 330); ctx.stroke()
    nodes.forEach(([t, x, y], i) => {
      ctx.fillStyle = BG; ctx.fillRect(x, y, 150, 60)
      ctx.strokeStyle = i === 2 ? '#133dfb' : 'rgba(236,236,232,0.55)'; ctx.strokeRect(x + 0.5, y + 0.5, 150, 60)
      ctx.fillStyle = i === 2 ? FG : DIM; ctx.font = FONT; ctx.fillText(t, x + 12, y + 32)
    })
  },
  script(ctx) {
    frame(ctx, 'Call script', 'Ready')
    const rows = [['01 OPENING', 'Hi {{firstName}}, this is an AI assistant from {{company}}.'], ['02 QUESTIONS', 'How many leads do you get a week?'], ['03 OBJECTIONS', '"Not now" -> offer a callback time.'], ['04 CLOSE', 'Thanks, we will call Thursday at 10.']]
    rows.forEach(([k, v], i) => {
      const y = 90 + i * 120
      ctx.fillStyle = DIM; ctx.font = FONT; ctx.fillText(k, 28, y)
      ctx.fillStyle = FG; ctx.font = '22px Helvetica, Arial, sans-serif'; ctx.fillText(v, 28, y + 36)
      ctx.strokeStyle = 'rgba(236,236,232,0.12)'; ctx.beginPath(); ctx.moveTo(28, y + 70.5); ctx.lineTo(W - 28, y + 70.5); ctx.stroke()
    })
  },
  sms(ctx) {
    frame(ctx, 'SMS thread', 'Delivered')
    const bub = (text, x, y, w, me) => {
      ctx.fillStyle = me ? '#133dfb' : '#1e1e1e'; ctx.fillRect(x, y, w, 64)
      ctx.fillStyle = FG; ctx.font = '20px Helvetica, Arial, sans-serif'; ctx.fillText(text, x + 16, y + 34)
    }
    bub('Sorry we missed you. We will call again tomorrow.', 40, 90, 560, true)
    bub('Thanks. Evenings are better for me.', 420, 190, 440, false)
    bub('Noted. Our next call is tomorrow at 18:00.', 40, 290, 520, true)
    ctx.fillStyle = DIM; ctx.font = FONT; ctx.fillText('REPLY STOP TO OPT OUT', 40, 580)
  },
  analytics(ctx) {
    frame(ctx, 'Analytics', 'Last 7 days')
    const stats = [['1,284', 'CALLS'], ['94%', 'ANSWERED'], ['342', 'INTERESTED']]
    stats.forEach(([n, l], i) => {
      ctx.fillStyle = FG; ctx.font = '64px Helvetica, Arial, sans-serif'; ctx.fillText(n, 40 + i * 320, 140)
      ctx.fillStyle = DIM; ctx.font = FONT; ctx.fillText(l, 40 + i * 320, 180)
    })
    const bars = [40, 62, 55, 80, 70, 96, 88]
    bars.forEach((v, i) => { ctx.fillStyle = i === 5 ? '#133dfb' : 'rgba(236,236,232,0.7)'; ctx.fillRect(60 + i * 130, 560 - v * 3, 70, v * 3) })
  },
}

export function makeTexture(kind) {
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const ctx = c.getContext('2d'); ctx.textBaseline = 'middle'
  ;(draw[kind] || draw.transcript)(ctx)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}
