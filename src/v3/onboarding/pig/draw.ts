/**
 * Draws Benjour 本本猪 with vector paths on a 512 × 512 logical canvas.
 * Character spec: square-ish tan body, large dark-brown muzzle patch, white forehead blaze,
 * dark round ears, two solid black dot eyes (no whites), short dark limbs, dark outline;
 * plus the blue beret and round glasses. Line widths stay constant under squash & stretch
 * because every point is mapped by hand instead of scaling the context.
 */
import { activeFx, BEAT, type Fx, type Pose } from './story'

export const SIZE = 512
const INK = '#3a2f2a'
const TAN_LIGHT = '#f1cfab', TAN = '#e2b088', TAN_DARK = '#d29c70'
const MUZZLE = '#7b5d4c', MUZZLE_DARK = '#6c5040'
const BLAZE = '#fffaf3'
const BERET = '#3f61b2', BERET_LIGHT = '#6f8fd8', BERET_DARK = '#2c4588'
const GOLD = '#e0a944', GOLD_LIGHT = '#f6d27a', GOLD_DARK = '#b97c25'
const W = 104, H = 196, GROUND = 470, CX = 256, LINE = 5, ZOOM = 1.22

type Ctx = CanvasRenderingContext2D
type Pt = [number, number]

const rnd = (i: number, salt = 0) => { const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453; return v - Math.floor(v) }
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const lerp = (a: number, b: number, u: number) => a + (b - a) * u

/** Smooth closed curve through points (quadratic through midpoints). */
function smooth(ctx: Ctx, pts: Pt[]) {
  const n = pts.length
  const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const start = mid(pts[n - 1], pts[0])
  ctx.beginPath(); ctx.moveTo(start[0], start[1])
  for (let i = 0; i < n; i++) { const m = mid(pts[i], pts[(i + 1) % n]); ctx.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]) }
  ctx.closePath()
}
function ellipse(ctx: Ctx, x: number, y: number, rx: number, ry: number, rot = 0) {
  ctx.beginPath(); ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot, 0, Math.PI * 2)
}
function ink(ctx: Ctx, w = LINE, color = INK) { ctx.lineWidth = w; ctx.strokeStyle = color; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke() }

export function drawFrame(ctx: Ctx, pose: Pose) {
  ctx.clearRect(0, 0, SIZE, SIZE)
  const fx = activeFx(pose.t)
  backdrop(ctx)
  // Frame the character larger; effects and the giant tower still fit above.
  ctx.save(); ctx.translate(CX, GROUND); ctx.scale(ZOOM, ZOOM); ctx.translate(-CX, -GROUND)
  bigTower(ctx, pose)
  shadow(ctx, pose)
  pig(ctx, pose)
  flyingBeret(ctx, pose)
  crumbFlight(ctx, pose)
  effects(ctx, pose, fx)
  ctx.restore()
}

function backdrop(ctx: Ctx) {
  const g = ctx.createRadialGradient(CX, 300, 20, CX, 300, 250)
  g.addColorStop(0, 'rgba(255, 250, 240, 0.55)'); g.addColorStop(1, 'rgba(255, 250, 240, 0)')
  ctx.fillStyle = g; ctx.fillRect(0, 0, SIZE, SIZE)
}

function shadow(ctx: Ctx, p: Pose) {
  const lift = clamp(p.y / 90, 0, 1)
  const rx = (W * 1.05 / Math.sqrt(p.sq)) * (1 - lift * 0.35), ry = 14 * (1 - lift * 0.3)
  const g = ctx.createRadialGradient(CX + p.x, GROUND + 4, 2, CX + p.x, GROUND + 4, rx)
  g.addColorStop(0, `rgba(92, 66, 44, ${0.24 * (1 - lift * 0.5)})`); g.addColorStop(1, 'rgba(92, 66, 44, 0)')
  ctx.save(); ctx.translate(CX + p.x, GROUND + 4); ctx.scale(1, ry / rx); ctx.translate(-(CX + p.x), -(GROUND + 4))
  ctx.fillStyle = g; ellipse(ctx, CX + p.x, GROUND + 4, rx, rx); ctx.fill(); ctx.restore()
}

/* ─────────────────────────── the pig ─────────────────────────── */

function pig(ctx: Ctx, p: Pose) {
  const t = p.t
  // Breathing, plus a small bounce on every beat while the band plays (bars 3–18).
  const band = t > 4.8 && t < 43.2 ? 1 : 0
  const pulse = band * 0.018 * Math.exp(-((t % BEAT) / 0.11))
  const breath = 1 + Math.sin((t * Math.PI * 2) / 2.4) * (0.012 + 0.03 * p.zzz) - pulse
  const sy = p.sq * breath, sx = 1 / Math.sqrt(sy)
  const bob = p.walk * Math.abs(Math.sin((t * Math.PI) / 0.3)) * 7
  const P = (x: number, y: number): Pt => [x * sx, -y * sy]
  const fs = p.turn * 0.34 * W

  ctx.save()
  ctx.translate(CX + p.x, GROUND - p.y - bob)
  ctx.rotate(p.rot)

  const armAt = (side: 1 | -1, angle: number) => {
    const s = P(side * 0.84 * W, 0.4 * H)
    const len = 40
    return { s, h: [s[0] + side * Math.sin(angle) * len, s[1] + Math.cos(angle) * len] as Pt }
  }
  const armA = armAt(-1, p.armA), armB = armAt(1, p.armB)

  // Behind the body: an arm reaching back, with whatever it is holding.
  if (p.backA === '1') arm(ctx, armA.s, armA.h)
  if (p.backB === '1') { prop(ctx, p, armB.h); arm(ctx, armB.s, armB.h) }

  feet(ctx, p, P)

  // Body.
  const body: Pt[] = [
    P(-W + 10, 0), P(-W - 6, 0.3 * H), P(-W + 2, 0.78 * H), P(-0.62 * W, 0.97 * H), P(-0.2 * W, 1.03 * H),
    P(0.2 * W, 1.03 * H), P(0.62 * W, 0.97 * H), P(W - 2, 0.78 * H), P(W + 6, 0.3 * H), P(W - 10, 0), P(0, -0.035 * H),
  ]
  smooth(ctx, body)
  const g = ctx.createLinearGradient(...P(-W, H), ...P(W * 0.9, 0))
  g.addColorStop(0, TAN_LIGHT); g.addColorStop(0.45, TAN); g.addColorStop(1, TAN_DARK)
  ctx.fillStyle = g; ctx.fill()

  ctx.save(); smooth(ctx, body); ctx.clip()
  // Soft top-left light and a warm shade under the belly.
  const hl = ctx.createRadialGradient(...P(-0.4 * W, 0.8 * H), 4, ...P(-0.4 * W, 0.8 * H), 0.9 * W)
  hl.addColorStop(0, 'rgba(255, 245, 228, 0.55)'); hl.addColorStop(1, 'rgba(255, 245, 228, 0)')
  ctx.fillStyle = hl; ctx.fillRect(-2 * W, -2 * H, 4 * W, 3 * H)
  const sh = ctx.createLinearGradient(0, P(0, 0.25 * H)[1], 0, 0)
  sh.addColorStop(0, 'rgba(150, 95, 55, 0)'); sh.addColorStop(1, 'rgba(150, 95, 55, 0.22)')
  ctx.fillStyle = sh; ctx.fillRect(-2 * W, -2 * H, 4 * W, 3 * H)
  // Blaze.
  smooth(ctx, [
    P(fs * 0.62 - 0.14 * W, 1.08 * H), P(fs * 0.62 + 0.12 * W, 1.08 * H), P(fs * 0.76 + 0.09 * W, 0.88 * H),
    P(fs * 0.86 + 0.05 * W, 0.71 * H), P(fs * 0.86 - 0.06 * W, 0.7 * H), P(fs * 0.74 - 0.1 * W, 0.88 * H),
  ])
  ctx.fillStyle = BLAZE; ctx.fill()
  // Muzzle patch: big, slightly irregular, fuller at the bottom.
  const mrx = 0.74 * W * (1 - 0.12 * Math.abs(p.turn)), mry = 0.21 * H, mcy = 0.45 * H
  const muzzle: Pt[] = []
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2
    const r = 1 + 0.045 * Math.sin(3 * a + 1.2) + 0.03 * Math.sin(5 * a + 0.4)
    const yScale = Math.sin(a) < 0 ? 1.08 : 0.95
    muzzle.push(P(fs + Math.cos(a) * mrx * r, mcy - Math.sin(a) * mry * r * yScale))
  }
  smooth(ctx, muzzle)
  const mg = ctx.createLinearGradient(...P(fs, mcy + mry), ...P(fs, mcy - mry))
  mg.addColorStop(0, MUZZLE); mg.addColorStop(1, MUZZLE_DARK)
  ctx.fillStyle = mg; ctx.fill()
  // Cheek blush on the tan, just outside the muzzle.
  if (p.blush > 0.01) {
    for (const side of [-1, 1]) {
      const c = P(fs + side * 0.86 * W * (1 - 0.15 * Math.abs(p.turn)), 0.5 * H)
      const bg = ctx.createRadialGradient(c[0], c[1], 1, c[0], c[1], 20)
      bg.addColorStop(0, `rgba(240, 112, 112, ${0.55 * Math.min(1, p.blush)})`); bg.addColorStop(1, 'rgba(240, 112, 112, 0)')
      ctx.fillStyle = bg; ellipse(ctx, c[0], c[1], 22, 14); ctx.fill()
    }
  }
  ctx.restore()
  smooth(ctx, body); ink(ctx)

  ears(ctx, p, P, fs)
  face(ctx, p, P, fs)
  if (p.beret >= 0.999) beret(ctx, P(fs * 0.45, 1.0 * H), p.bTilt - 0.18 + clamp(-p.vy * 0.0009, -0.25, 0.25), 1)
  if (p.cover > 0.01) flagCover(ctx, p, P, fs)

  if (p.backA !== '1') arm(ctx, armA.s, armA.h)
  if (p.backB !== '1') { arm(ctx, armB.s, armB.h); prop(ctx, p, armB.h) }
  ctx.restore()
}

function feet(ctx: Ctx, p: Pose, P: (x: number, y: number) => Pt) {
  for (const side of [-1, 1]) {
    const phase = side > 0 ? 0 : Math.PI
    const lift = p.walk * Math.max(0, Math.sin((p.t * Math.PI * 2) / 0.6 + phase)) * 9
    const c = P(side * 0.5 * W, 0)
    ctx.fillStyle = INK; ellipse(ctx, c[0] + side * 4, c[1] + 2 - lift, 21, 9, side * 0.08); ctx.fill()
  }
}

function ears(ctx: Ctx, p: Pose, P: (x: number, y: number) => Pt, fs: number) {
  const lag = clamp(p.vy * 0.0035, -0.55, 0.55)
  for (const side of [-1, 1] as const) {
    const far = side * p.turn < 0 ? 1 - 0.18 * Math.abs(p.turn) : 1 + 0.06 * Math.abs(p.turn)
    const c = P(side * 0.74 * W + fs * 0.32, 0.93 * H)
    const rot = side * (0.55 + lag) + Math.sin(p.t * 1.7 + side) * 0.03
    ctx.save(); ctx.translate(c[0], c[1]); ctx.rotate(rot); ctx.scale(far, far)
    smooth(ctx, [[-26, -8], [-8, -24], [21, -19], [31, 2], [15, 18], [-13, 15]])
    ctx.fillStyle = INK; ctx.fill()
    ctx.restore()
  }
}

function face(ctx: Ctx, p: Pose, P: (x: number, y: number) => Pt, fs: number) {
  const spread = 0.31 * W * (1 - 0.18 * Math.abs(p.turn))
  const ey = 0.665 * H
  const lx = clamp(p.lookX, -6, 6), ly = clamp(p.lookY, -8, 8)
  const blink = p.eyes === 'dot' || p.eyes === 'side' ? ((p.t % 3.7) < 0.13 ? 0.12 : 1) : 1
  const eyes = [-1, 1].map((side) => {
    const base = P(fs + side * spread, ey)
    return { side, base, c: [base[0] + lx, base[1] + ly * 0.7] as Pt }
  })
  ctx.fillStyle = '#120d0b'; ctx.strokeStyle = '#120d0b'
  for (const e of eyes) {
    const [x, y] = e.c
    switch (p.eyes) {
      case 'happy': ctx.beginPath(); ctx.moveTo(x - 8, y + 3); ctx.quadraticCurveTo(x, y - 8, x + 8, y + 3); ink(ctx, 3.6, '#120d0b'); break
      case 'closed': ctx.beginPath(); ctx.moveTo(x - 8, y); ctx.quadraticCurveTo(x, y + 5, x + 8, y); ink(ctx, 3.4, '#120d0b'); break
      case 'squint': ctx.beginPath(); ctx.moveTo(x - 7 * e.side, y - 5); ctx.lineTo(x + 6 * e.side, y); ctx.lineTo(x - 7 * e.side, y + 5); ink(ctx, 3.4, '#120d0b'); break
      case 'wide': ellipse(ctx, x, y, 8.5, 9.5); ctx.fill(); break
      case 'side': ellipse(ctx, x + 2, y + 1.5, 6.5, 5.5); ctx.fill(); ctx.beginPath(); ctx.moveTo(x - 9, y - 3.5); ctx.lineTo(x + 9, y - 3.5); ink(ctx, 3, '#120d0b'); break
      default: ellipse(ctx, x, y, 6.5, 7 * blink); ctx.fill()
    }
  }
  // Round glasses, drawn around the eye sockets (not the pupils), and slipping when knocked.
  const gy = p.glassY
  ctx.save()
  for (const e of eyes) {
    const [x, y] = e.base
    ellipse(ctx, x, y + gy, 19, 18)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)'; ctx.fill(); ink(ctx, 3.2, '#2a211d')
    ctx.beginPath(); ctx.arc(x, y + gy, 14, -1.25, -0.55); ink(ctx, 2.4, 'rgba(255, 255, 255, 0.55)')
  }
  const [a, b] = [eyes[0].base, eyes[1].base]
  ctx.beginPath(); ctx.moveTo(a[0] + 19, a[1] + gy - 2); ctx.quadraticCurveTo((a[0] + b[0]) / 2, a[1] + gy - 10, b[0] - 19, b[1] + gy - 2); ink(ctx, 3.2, '#2a211d')
  ctx.restore()

  // Mouth: a small white line, as on the character sheet.
  const [mx, my] = P(fs + lx * 0.3, 0.535 * H)
  ctx.strokeStyle = '#fff6ec'; ctx.fillStyle = '#fff6ec'
  switch (p.mouth) {
    case 'smile': ctx.beginPath(); ctx.moveTo(mx - 9, my - 2); ctx.quadraticCurveTo(mx, my + 7, mx + 9, my - 2); ink(ctx, 3, '#fff6ec'); break
    case 'grin': ctx.beginPath(); ctx.moveTo(mx - 12, my - 3); ctx.quadraticCurveTo(mx, my + 13, mx + 12, my - 3); ctx.closePath(); ctx.fillStyle = '#2a1d17'; ctx.fill(); ink(ctx, 2.6, '#fff6ec'); break
    case 'frown': ctx.beginPath(); ctx.moveTo(mx - 8, my + 3); ctx.quadraticCurveTo(mx, my - 4, mx + 8, my + 3); ink(ctx, 3, '#fff6ec'); break
    case 'o': ellipse(ctx, mx, my + 1, 5, 6); ctx.fillStyle = '#2a1d17'; ctx.fill(); ink(ctx, 2.4, '#fff6ec'); break
    case 'open': ellipse(ctx, mx, my + 2, 10, 9); ctx.fillStyle = '#2a1d17'; ctx.fill(); ink(ctx, 2.6, '#fff6ec'); break
    case 'yawn': ellipse(ctx, mx, my + 4, 11, 14); ctx.fillStyle = '#2a1d17'; ctx.fill(); ellipse(ctx, mx, my + 11, 6, 4); ctx.fillStyle = '#e9858a'; ctx.fill(); ellipse(ctx, mx, my + 4, 11, 14); ink(ctx, 2.6, '#fff6ec'); break
    case 'chew': { const k = Math.sin(p.t * 22); ellipse(ctx, mx, my + 1, 7 + k * 2, 3.5 + k * 2.5); ctx.fillStyle = '#2a1d17'; ctx.fill(); ink(ctx, 2.4, '#fff6ec'); break }
    case 'tongue': ctx.beginPath(); ctx.moveTo(mx - 9, my); ctx.lineTo(mx + 9, my); ink(ctx, 3, '#fff6ec'); ellipse(ctx, mx + 1, my + 8 + Math.sin(p.t * 30) * 1.5, 6, 8); ctx.fillStyle = '#ec7b86'; ctx.fill(); ink(ctx, 2, '#3a2f2a'); break
    case 'blow': ellipse(ctx, mx + 2, my + 1, 4, 4); ctx.fillStyle = '#2a1d17'; ctx.fill(); ink(ctx, 2.4, '#fff6ec'); break
    default: ctx.beginPath(); ctx.moveTo(mx - 7, my); ctx.lineTo(mx + 7, my - 1); ink(ctx, 3, '#fff6ec')
  }
}

function beret(ctx: Ctx, at: Pt, rot: number, scale: number) {
  ctx.save(); ctx.translate(at[0], at[1]); ctx.rotate(rot); ctx.scale(scale, scale)
  // Stalk on top.
  ctx.beginPath(); ctx.moveTo(4, -30); ctx.quadraticCurveTo(7, -40, 3, -45); ink(ctx, 4.5, INK)
  smooth(ctx, [[-66, -6], [-48, -30], [-6, -38], [40, -32], [70, -12], [60, 4], [10, 9], [-46, 6]])
  const g = ctx.createLinearGradient(-50, -36, 40, 8)
  g.addColorStop(0, BERET_LIGHT); g.addColorStop(0.45, BERET); g.addColorStop(1, BERET_DARK)
  ctx.fillStyle = g; ctx.fill(); ink(ctx, 4.5)
  ctx.beginPath(); ctx.moveTo(-36, -22); ctx.quadraticCurveTo(-14, -32, 14, -30); ink(ctx, 3, 'rgba(255,255,255,0.35)')
  ctx.restore()
}

function flyingBeret(ctx: Ctx, p: Pose) {
  if (p.beret >= 0.999) return
  const u = 1 - p.beret
  const x = CX + p.x + 14 + Math.sin(u * 5) * 18, y = GROUND - p.y - H * p.sq - 4 - u * 330
  beret(ctx, [x, y], -0.18 + u * 5.2, 1)
}

function arm(ctx: Ctx, s: Pt, h: Pt) {
  // A short tapered paw: wide at the shoulder, rounded at the hand.
  const dx = h[0] - s[0], dy = h[1] - s[1], len = Math.hypot(dx, dy) || 1
  const nx = -dy / len, ny = dx / len, w0 = 10, w1 = 7.5
  ctx.beginPath()
  ctx.moveTo(s[0] + nx * w0, s[1] + ny * w0)
  ctx.quadraticCurveTo(s[0] + dx * 0.55 + nx * (w0 + 1.5), s[1] + dy * 0.55 + ny * (w0 + 1.5), h[0] + nx * w1, h[1] + ny * w1)
  ctx.arc(h[0], h[1], w1, Math.atan2(ny, nx), Math.atan2(-ny, -nx))
  ctx.quadraticCurveTo(s[0] + dx * 0.55 - nx * (w0 + 1.5), s[1] + dy * 0.55 - ny * (w0 + 1.5), s[0] - nx * w0, s[1] - ny * w0)
  ctx.closePath(); ctx.fillStyle = INK; ctx.fill()
}

/* ─────────────────────────── props ─────────────────────────── */

function prop(ctx: Ctx, p: Pose, at: Pt) {
  if (p.prop === 'none') return
  ctx.save(); ctx.translate(at[0], at[1]); ctx.rotate(p.ptilt); ctx.scale(1.2, 1.2)
  switch (p.prop) {
    case 'book': book(ctx, p); break
    case 'croissant': croissant(ctx, Math.round(p.p1)); break
    case 'coffee': coffee(ctx, p); break
    case 'flag': flag(ctx, p); break
    case 'tower': ctx.translate(0, 8); tower(ctx, 72, 1); break
    case 'wine': wine(ctx, p); break
  }
  ctx.restore()
}

function book(ctx: Ctx, p: Pose) {
  const open = clamp(p.p1, 0, 1.15), w = 50, h = 66
  ctx.translate(-12, h / 2 - 18)
  if (open < 0.04) {
    ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, 5); ctx.fillStyle = '#3456a6'; ctx.fill(); ink(ctx, 3.5)
    ctx.beginPath(); ctx.moveTo(-w / 2 + 8, -h / 2 + 2); ctx.lineTo(-w / 2 + 8, h / 2 - 2); ink(ctx, 2.5, 'rgba(255,255,255,0.5)')
    ctx.beginPath(); ctx.roundRect(-8, -14, 22, 12, 3); ctx.fillStyle = '#f6e7c8'; ctx.fill()
    return
  }
  const half = w * open
  // Covers.
  ctx.beginPath(); ctx.roundRect(-half - 4, -h / 2 - 3, half * 2 + 8, h + 6, 5); ctx.fillStyle = '#3456a6'; ctx.fill(); ink(ctx, 3.5)
  // Pages.
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(0, -h / 2 + 2); ctx.quadraticCurveTo(side * half * 0.5, -h / 2 - 4, side * half, -h / 2 + 2)
    ctx.lineTo(side * half, h / 2 - 1); ctx.quadraticCurveTo(side * half * 0.5, h / 2 - 6, 0, h / 2 - 1); ctx.closePath()
    ctx.fillStyle = '#fffaf0'; ctx.fill(); ink(ctx, 2.5)
    for (let i = 0; i < 5; i++) {
      const y = -h / 2 + 14 + i * 9
      ctx.beginPath(); ctx.moveTo(side * 7, y); ctx.lineTo(side * (half - 7) * (0.7 + 0.3 * rnd(i, side)), y); ink(ctx, 1.8, 'rgba(90, 70, 60, 0.45)')
    }
  }
  // A page turning over the spine.
  if (p.flip > 0.001 && p.flip < 0.999) {
    const x = Math.cos(p.flip * Math.PI) * half
    ctx.beginPath(); ctx.moveTo(0, -h / 2 + 2); ctx.quadraticCurveTo(x * 0.5, -h / 2 - 10 * Math.sin(p.flip * Math.PI), x, -h / 2 + 2)
    ctx.lineTo(x, h / 2 - 1); ctx.quadraticCurveTo(x * 0.5, h / 2 - 6, 0, h / 2 - 1); ctx.closePath()
    ctx.fillStyle = p.flip < 0.5 ? '#fffdf6' : '#f3ead8'; ctx.fill(); ink(ctx, 2.5)
  }
}

function croissant(ctx: Ctx, bites: number) {
  const keep = 5 - bites
  ctx.translate(-4, -18)
  const segs: { x: number; y: number; r: number; a: number }[] = []
  for (let i = 0; i < 5; i++) {
    const u = (i - 2) / 2
    segs.push({ x: u * 30, y: -Math.cos(u * 1.2) * 14 + 6, r: 15 - Math.abs(u) * 6, a: u * 0.9 })
  }
  for (let i = 0; i < keep; i++) {
    const s = segs[i]
    ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.a)
    const g = ctx.createLinearGradient(0, -s.r, 0, s.r)
    g.addColorStop(0, GOLD_LIGHT); g.addColorStop(0.6, GOLD); g.addColorStop(1, GOLD_DARK)
    ellipse(ctx, 0, 0, s.r * 0.95, s.r); ctx.fillStyle = g; ctx.fill(); ink(ctx, 3)
    ctx.beginPath(); ctx.moveTo(-s.r * 0.25, -s.r * 0.8); ctx.quadraticCurveTo(s.r * 0.2, 0, -s.r * 0.25, s.r * 0.8); ink(ctx, 1.8, 'rgba(120, 70, 20, 0.5)')
    ctx.restore()
  }
  if (bites > 0 && keep > 0) {
    // Bitten edge: little scallops where the next segment used to be.
    const s = segs[keep - 1]
    for (let k = -1; k <= 1; k++) { ellipse(ctx, s.x + s.r * 0.9, s.y + k * 6, 3, 3); ctx.fillStyle = '#f7e2b4'; ctx.fill() }
  }
}

function coffee(ctx: Ctx, p: Pose) {
  ctx.translate(-6, -22)
  ellipse(ctx, 0, 22, 30, 7); ctx.fillStyle = '#fbf6ee'; ctx.fill(); ink(ctx, 3)
  ctx.beginPath(); ctx.moveTo(-20, -14); ctx.lineTo(20, -14); ctx.quadraticCurveTo(19, 18, 6, 20); ctx.lineTo(-6, 20); ctx.quadraticCurveTo(-19, 18, -20, -14); ctx.closePath()
  const g = ctx.createLinearGradient(-20, 0, 20, 0); g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#ecdfcf')
  ctx.fillStyle = g; ctx.fill(); ink(ctx, 3)
  ctx.beginPath(); ctx.arc(22, 0, 8, -1.3, 1.3); ink(ctx, 4)
  ellipse(ctx, 0, -14, 20, 4.5); ctx.fillStyle = '#7a4b2e'; ctx.fill(); ink(ctx, 2.6)
  ctx.beginPath(); ctx.moveTo(-8, 4); ctx.bezierCurveTo(-4, 0, 4, 8, 8, 4); ink(ctx, 2.2, '#e46a6a')
  if (p.steam > 0.01) {
    for (let i = 0; i < 3; i++) {
      const ph = (p.t * 0.9 + i / 3) % 1
      ctx.globalAlpha = p.steam * Math.sin(ph * Math.PI) * 0.75
      ctx.beginPath()
      for (let k = 0; k <= 10; k++) {
        const y = -22 - ph * 40 - k * 3.4, x = (i - 1) * 10 + Math.sin(k * 0.8 + p.t * 4 + i) * 4
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
      }
      ink(ctx, 3, 'rgba(160, 150, 145, 0.9)')
    }
    ctx.globalAlpha = 1
  }
}

function flag(ctx: Ctx, p: Pose) {
  ctx.beginPath(); ctx.moveTo(0, 26); ctx.lineTo(0, -118); ink(ctx, 5, '#8b6a3e')
  ellipse(ctx, 0, -122, 6, 6); ctx.fillStyle = GOLD; ctx.fill(); ink(ctx, 2.5)
  flagCloth(ctx, 0, -114, 86, 56, p.t, 1)
}

function flagCloth(ctx: Ctx, x0: number, y0: number, w: number, h: number, t: number, wind: number) {
  const N = 12
  const wave = (u: number) => Math.sin(u * 5.5 - t * 9) * 5 * u * wind
  const colors = ['#2f56a8', '#fffaf3', '#e2463d']
  for (let band = 0; band < 3; band++) {
    ctx.beginPath()
    const u0 = band / 3, u1 = (band + 1) / 3
    for (let k = 0; k <= N; k++) { const u = lerp(u0, u1, k / N); ctx.lineTo(x0 + u * w, y0 + wave(u)) }
    for (let k = N; k >= 0; k--) { const u = lerp(u0, u1, k / N); ctx.lineTo(x0 + u * w, y0 + h + wave(u) * 1.1) }
    ctx.closePath(); ctx.fillStyle = colors[band]; ctx.fill()
  }
  ctx.beginPath()
  for (let k = 0; k <= N; k++) { const u = k / N; ctx.lineTo(x0 + u * w, y0 + wave(u)) }
  for (let k = N; k >= 0; k--) { const u = k / N; ctx.lineTo(x0 + u * w, y0 + h + wave(u) * 1.1) }
  ctx.closePath(); ink(ctx, 3)
}

function flagCover(ctx: Ctx, p: Pose, P: (x: number, y: number) => Pt, fs: number) {
  // The gust wraps the flag over the face; at cover < 1 the right side lifts to let him peek.
  const c = p.cover
  const top = P(fs - 0.9 * W, 1.02 * H), bottom = P(fs + 0.9 * W, 0.4 * H)
  ctx.save()
  ctx.globalAlpha = clamp(c * 1.6, 0, 1)
  ctx.translate(lerp(160, 0, clamp(c, 0, 1)), 0)
  const w = bottom[0] - top[0], h = (bottom[1] - top[1]) * clamp(0.3 + c * 0.7, 0, 1)
  flagCloth(ctx, top[0], top[1], w * clamp(c * 1.2, 0, 1), h, p.t * 1.6, 1.6)
  ctx.restore()
}

function wine(ctx: Ctx, p: Pose) {
  ctx.translate(-2, -10)
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 22); ink(ctx, 3.5)
  ellipse(ctx, 0, 24, 15, 4); ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fill(); ink(ctx, 3)
  const bowl = () => { ctx.beginPath(); ctx.moveTo(-20, -46); ctx.bezierCurveTo(-22, -10, -10, 0, 0, 0); ctx.bezierCurveTo(10, 0, 22, -10, 20, -46); ctx.closePath() }
  bowl(); ctx.fillStyle = 'rgba(255, 255, 255, 0.35)'; ctx.fill()
  ctx.save(); bowl(); ctx.clip()
  const slosh = Math.sin(p.p1 * 2.2) * 0.32 * clamp(p.p1, 0, 1)
  ctx.translate(0, -22); ctx.rotate(slosh)
  ctx.beginPath(); ctx.rect(-40, 0, 80, 40)
  const g = ctx.createLinearGradient(0, 0, 0, 24); g.addColorStop(0, '#a3284a'); g.addColorStop(1, '#6e1430')
  ctx.fillStyle = g; ctx.fill()
  ctx.restore()
  bowl(); ink(ctx, 3)
  ctx.beginPath(); ctx.moveTo(-13, -38); ctx.quadraticCurveTo(-15, -20, -8, -10); ink(ctx, 2.4, 'rgba(255,255,255,0.75)')
}

function tower(ctx: Ctx, h: number, alpha: number) {
  // Golden Eiffel silhouette, base centred at the origin.
  ctx.save(); ctx.globalAlpha *= alpha
  const w = h * 0.42
  const legs = () => {
    ctx.beginPath()
    ctx.moveTo(-w / 2, 0); ctx.quadraticCurveTo(-w * 0.2, -h * 0.35, -w * 0.07, -h * 0.72); ctx.lineTo(-w * 0.025, -h * 0.94)
    ctx.lineTo(w * 0.025, -h * 0.94); ctx.lineTo(w * 0.07, -h * 0.72); ctx.quadraticCurveTo(w * 0.2, -h * 0.35, w / 2, 0)
    ctx.lineTo(w * 0.3, 0); ctx.quadraticCurveTo(0, -h * 0.2, -w * 0.3, 0); ctx.closePath()
  }
  legs()
  const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0)
  g.addColorStop(0, GOLD_DARK); g.addColorStop(0.45, GOLD_LIGHT); g.addColorStop(1, GOLD)
  ctx.fillStyle = g; ctx.fill(); ink(ctx, Math.max(2, h / 40))
  ctx.save(); legs(); ctx.clip()
  for (let i = 1; i < 9; i++) {
    const y = -h * (i / 10)
    ctx.beginPath(); ctx.moveTo(-w, y); ctx.lineTo(w, y - h * 0.08); ctx.moveTo(w, y); ctx.lineTo(-w, y - h * 0.08)
    ink(ctx, Math.max(1, h / 110), 'rgba(140, 90, 25, 0.5)')
  }
  ctx.restore()
  for (const [y, k] of [[0.3, 0.62], [0.56, 0.34]] as const) {
    ctx.beginPath(); ctx.roundRect(-w * k / 2 - 3, -h * y - 3, w * k + 6, 7, 2); ctx.fillStyle = GOLD_DARK; ctx.fill(); ink(ctx, Math.max(1.6, h / 60))
  }
  ctx.beginPath(); ctx.moveTo(0, -h * 0.94); ctx.lineTo(0, -h); ink(ctx, Math.max(2, h / 50))
  ctx.restore()
}

function bigTower(ctx: Ctx, p: Pose) {
  if (p.tower < 0.005) return
  const s = p.tower
  ctx.save(); ctx.translate(CX + 112, GROUND + 2); ctx.rotate(p.towerTilt)
  tower(ctx, 330 * s, 0.9)
  // Twinkles on the giant tower.
  if (s > 0.8) for (let i = 0; i < 6; i++) {
    const tw = Math.max(0, Math.sin(p.t * 6 + i * 2.1))
    star(ctx, (rnd(i, 3) - 0.5) * 60 * s, -330 * s * (0.15 + rnd(i, 5) * 0.75), 4 + tw * 5, `rgba(255, 244, 200, ${tw})`)
  }
  ctx.restore()
}

/* ─────────────────────────── effects ─────────────────────────── */

function star(ctx: Ctx, x: number, y: number, r: number, color: string) {
  ctx.beginPath()
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, rr = i % 2 ? r * 0.38 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) }
  ctx.closePath(); ctx.fillStyle = color; ctx.fill()
}
function heart(ctx: Ctx, x: number, y: number, r: number, color: string) {
  ctx.beginPath(); ctx.moveTo(x, y + r * 0.9)
  ctx.bezierCurveTo(x - r * 1.6, y - r * 0.2, x - r * 0.6, y - r * 1.3, x, y - r * 0.35)
  ctx.bezierCurveTo(x + r * 0.6, y - r * 1.3, x + r * 1.6, y - r * 0.2, x, y + r * 0.9)
  ctx.fillStyle = color; ctx.fill()
}
function glyph(ctx: Ctx, text: string, x: number, y: number, size: number, rot: number, color = INK) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot)
  ctx.font = `700 ${size}px ui-rounded, "SF Pro Rounded", "PingFang SC", system-ui, sans-serif`
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  ctx.lineWidth = size * 0.16; ctx.strokeStyle = '#fffaf3'; ctx.lineJoin = 'round'; ctx.strokeText(text, 0, 0)
  ctx.fillStyle = color; ctx.fillText(text, 0, 0); ctx.restore()
}
const popIn = (age: number, dur: number) => {
  const a = clamp(age / 0.18, 0, 1), out = clamp((dur - age) / 0.2, 0, 1)
  const c1 = 1.7, c3 = c1 + 1
  return { s: a >= 1 ? 1 : 1 + c3 * (a - 1) ** 3 + c1 * (a - 1) ** 2, o: out }
}

function headTop(p: Pose): Pt { return [CX + p.x, GROUND - p.y - H * p.sq] }
function mouthAt(p: Pose): Pt { return [CX + p.x + p.turn * 0.34 * W, GROUND - p.y - 0.54 * H * p.sq] }

function effects(ctx: Ctx, p: Pose, list: { fx: Fx; age: number }[]) {
  // Sleeping Zs.
  if (p.zzz > 0.01) {
    for (let i = 0; i < 3; i++) {
      const ph = ((p.t / 1.6) + i / 3) % 1
      const [hx, hy] = headTop(p)
      ctx.globalAlpha = p.zzz * Math.sin(ph * Math.PI)
      glyph(ctx, 'z', hx - 80 - ph * 40, hy - 10 - ph * 70, 18 + ph * 14, -0.2)
      ctx.globalAlpha = 1
    }
  }
  for (const { fx, age } of list) {
    const u = age / fx.dur
    const [hx, hy] = headTop(p)
    switch (fx.kind) {
      case 'mark': { const { s, o } = popIn(age, fx.dur); ctx.globalAlpha = o; glyph(ctx, '!', hx + 96, hy - 26, 50 * s, 0.15 + Math.sin(age * 30) * 0.06 * (1 - u), '#e2463d'); ctx.globalAlpha = 1; break }
      case 'think': { const { s, o } = popIn(age, fx.dur); ctx.globalAlpha = o; glyph(ctx, '?', hx + 92, hy - 30 - age * 8, 48 * s, Math.sin(age * 4) * 0.2, '#3f61b2'); ctx.globalAlpha = 1; break }
      case 'bulb': {
        const { s, o } = popIn(age, fx.dur), x = hx + 6, y = hy - 74
        ctx.save(); ctx.globalAlpha = o; ctx.translate(x, y); ctx.scale(s, s)
        const g = ctx.createRadialGradient(0, -4, 2, 0, -4, 46); g.addColorStop(0, 'rgba(255, 230, 120, 0.85)'); g.addColorStop(1, 'rgba(255, 230, 120, 0)')
        ctx.fillStyle = g; ellipse(ctx, 0, -4, 46, 46); ctx.fill()
        for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + age; ctx.beginPath(); ctx.moveTo(Math.cos(a) * 26, -4 + Math.sin(a) * 26); ctx.lineTo(Math.cos(a) * 36, -4 + Math.sin(a) * 36); ink(ctx, 3, '#f0b72f') }
        ellipse(ctx, 0, -6, 15, 16); ctx.fillStyle = '#ffe58a'; ctx.fill(); ink(ctx, 3)
        ctx.beginPath(); ctx.roundRect(-8, 9, 16, 10, 3); ctx.fillStyle = '#9aa3b5'; ctx.fill(); ink(ctx, 3)
        ctx.restore(); break
      }
      case 'crumbs': {
        const [mx, my] = mouthAt(p)
        for (let i = 0; i < 9; i++) {
          const vx = (rnd(i, 1) - 0.3) * 160, vy = -40 - rnd(i, 2) * 120
          const x = mx + 30 + vx * age, y = my + vy * age + 520 * age * age
          if (y > GROUND + 4) continue
          ctx.save(); ctx.translate(x, y); ctx.rotate(age * 8 * (rnd(i, 4) - 0.5))
          ellipse(ctx, 0, 0, 3 + rnd(i, 5) * 3, 2.4 + rnd(i, 6) * 2); ctx.fillStyle = rnd(i, 7) > 0.5 ? GOLD : GOLD_LIGHT; ctx.fill(); ctx.restore()
        }
        break
      }
      case 'sparkle': {
        const x = fx.x ?? hx, y = fx.y ?? hy
        for (let i = 0; i < 5; i++) {
          const local = clamp((age - i * 0.08) / 0.5, 0, 1)
          const r = Math.sin(local * Math.PI) * (8 + rnd(i, 8) * 8)
          if (r > 0.2) star(ctx, x + (rnd(i, 9) - 0.5) * 90, y + (rnd(i, 10) - 0.5) * 70, r, i % 2 ? '#f6c945' : '#ffffff')
        }
        break
      }
      case 'hearts': {
        for (let i = 0; i < 4; i++) {
          const local = clamp((age - i * 0.15) / 0.9, 0, 1)
          if (local <= 0 || local >= 1) continue
          ctx.globalAlpha = Math.sin(local * Math.PI)
          heart(ctx, hx + 70 + (i - 1.5) * 26 + Math.sin(local * 6 + i) * 8, hy + 10 - local * 80, 9 + i * 1.5, '#ef7b8f')
          ctx.globalAlpha = 1
        }
        break
      }
      case 'notes': {
        for (let i = 0; i < 4; i++) {
          const local = clamp((age - i * 0.35) / 1.1, 0, 1)
          if (local <= 0 || local >= 1) continue
          ctx.globalAlpha = Math.sin(local * Math.PI)
          glyph(ctx, i % 2 ? '♪' : '♫', hx - 90 + i * 14 + Math.sin(local * 5) * 10, hy + 20 - local * 90, 26, Math.sin(local * 4) * 0.3, '#3f61b2')
          ctx.globalAlpha = 1
        }
        break
      }
      case 'gust': {
        for (let i = 0; i < 6; i++) {
          const local = clamp((age - i * 0.06) / 0.6, 0, 1)
          if (local <= 0 || local >= 1) continue
          const y = 150 + i * 34, x = -60 + local * 640
          ctx.globalAlpha = Math.sin(local * Math.PI) * 0.7
          ctx.beginPath(); ctx.moveTo(x - 70, y); ctx.quadraticCurveTo(x - 20, y - 10, x, y); ctx.arc(x, y - 9, 9, Math.PI / 2, -Math.PI / 2, true)
          ink(ctx, 3.4, '#9ab3d6'); ctx.globalAlpha = 1
        }
        break
      }
      case 'puff': {
        const [mx, my] = mouthAt(p)
        for (let i = 0; i < 4; i++) {
          const local = clamp((age - i * 0.07) / 0.6, 0, 1)
          if (local <= 0 || local >= 1) continue
          ctx.globalAlpha = Math.sin(local * Math.PI) * 0.8
          ellipse(ctx, mx + 30 + local * 70, my - 10 - local * 30 + i * 6, 7 + local * 10, 6 + local * 8)
          ctx.fillStyle = '#ffffff'; ctx.fill(); ink(ctx, 2, 'rgba(150, 160, 180, 0.7)'); ctx.globalAlpha = 1
        }
        break
      }
      case 'clink': {
        const x = hx + 110, y = hy + 30, k = clamp(age / 0.5, 0, 1)
        ctx.globalAlpha = 1 - k
        for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * (10 + k * 20), y + Math.sin(a) * (10 + k * 20)); ctx.lineTo(x + Math.cos(a) * (18 + k * 30), y + Math.sin(a) * (18 + k * 30)); ink(ctx, 3, '#f0b72f') }
        ctx.globalAlpha = 1; break
      }
      case 'confetti': {
        const colors = ['#2f56a8', '#fffaf3', '#e2463d', '#f6c945']
        for (let i = 0; i < 46; i++) {
          const delay = rnd(i, 11) * 0.6, local = age - delay
          if (local < 0) continue
          const x = rnd(i, 12) * SIZE + Math.sin(local * 3 + i) * 24
          const y = -20 + local * (150 + rnd(i, 13) * 120)
          if (y > GROUND + 10) continue
          ctx.save(); ctx.globalAlpha = clamp((fx.dur - age) / 0.4, 0, 1); ctx.translate(x, y); ctx.rotate(local * (3 + rnd(i, 14) * 5))
          ctx.scale(1, Math.cos(local * 7 + i)); ctx.fillStyle = colors[i % 4]
          ctx.fillRect(-5, -3, 10, 6); ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(58,47,42,0.35)'; ctx.strokeRect(-5, -3, 10, 6); ctx.restore()
        }
        break
      }
    }
  }
}

/** The big crumb: falls from the mouth, bounces off the floor and flies back into the mouth. */
function crumbFlight(ctx: Ctx, p: Pose) {
  if (p.crumb <= 0.001 || p.crumb >= 1.999) return
  const [mx, my] = mouthAt(p)
  let x: number, y: number
  if (p.crumb <= 1) { const u = p.crumb; x = mx + 40 - u * 120; y = my + 10 + (GROUND - 8 - my - 10) * u * u }
  else { const u = p.crumb - 1; const sx = mx + 40 - 120, sy = GROUND - 8; x = lerp(sx, mx, u); y = lerp(sy, my, u) - Math.sin(u * Math.PI) * 90 }
  ctx.save(); ctx.translate(x, y); ctx.rotate(p.crumb * 9)
  ellipse(ctx, 0, 0, 8, 6); ctx.fillStyle = GOLD; ctx.fill(); ink(ctx, 2.4); ctx.restore()
}
