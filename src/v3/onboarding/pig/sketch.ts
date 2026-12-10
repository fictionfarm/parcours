import {
  activeFx,
  LOOP,
  PROP_BEATS,
  poseAt,
  type Pose,
  type Prop,
} from "./story";

export const SIZE = 512;
export const FPS = 25;
export const FRAME_COUNT = LOOP * FPS;
// 32.76–34.48s at 25fps. Only the single flag may intentionally cover the eyes.
export const FLAG_FACE_COVER = { first: 819, last: 862 } as const;
export const COLORS = {
  body: "#DCA87C",
  mask: "#72594D",
  ink: "#3D3532",
  blaze: "#FEFEFE",
  eye: "#111111",
} as const;
const GROUND = 454;
const W = 140;
const H = 280;
export type Point = { x: number; y: number };
export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface Hand {
  side: "left" | "right";
  points: Point[];
  end: Point;
  behind: boolean;
}
export interface SketchProp {
  kind: Exclude<Prop, "none">;
  polygon: Point[];
  strokes: Point[][];
  details: { polygon: Point[]; color: string }[];
  grips: Point[];
  behind: boolean;
  grounded: boolean;
  bound: Bounds;
}
export interface SketchScene {
  frame: number;
  pose: Pose;
  seed: number;
  body: Point[];
  ears: Point[][];
  feet: Point[][];
  mask: Point[];
  blaze: Point[];
  eyes: {
    center: Point;
    radius: number;
    box: Bounds;
    closed: boolean;
    side: boolean;
  }[];
  mouth: Point;
  hands: Hand[];
  props: SketchProp[];
  bodyBounds: Bounds;
  map: (u: number, v: number) => Point;
}
const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, t: number) => {
  const u = clamp((t - a) / (b - a));
  return u * u * (3 - 2 * u);
};
const blend = (a: Point, b: Point, t: number): Point => ({
  x: mix(a.x, b.x, t),
  y: mix(a.y, b.y, t),
});
const at = (x: number, y: number): Point => ({ x, y });
function random(seed: number, salt: number) {
  let n = Math.imul(seed + 17, 0x45d9f3b) ^ Math.imul(salt + 31, 0x27d4eb2d);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 0xffffffff;
}
export function frameAt(time: number) {
  return Math.floor((((time % LOOP) + LOOP) % LOOP) * FPS + 1e-8) % FRAME_COUNT;
}
export function bounds(points: Point[]): Bounds {
  return {
    left: Math.min(...points.map((p) => p.x)),
    top: Math.min(...points.map((p) => p.y)),
    right: Math.max(...points.map((p) => p.x)),
    bottom: Math.max(...points.map((p) => p.y)),
  };
}
export function overlaps(a: Bounds, b: Bounds) {
  return (
    a.left <= b.right &&
    a.right >= b.left &&
    a.top <= b.bottom &&
    a.bottom >= b.top
  );
}
function curve(points: Point[], closed = true): Point[] {
  const result: Point[] = [];
  for (let i = 0; i < (closed ? points.length : points.length - 1); i++) {
    const a = points[(i + points.length - 1) % points.length],
      b = points[i],
      c = points[(i + 1) % points.length],
      d = points[(i + 2) % points.length];
    for (let j = 0; j < 5; j++) {
      const t = j / 5,
        t2 = t * t,
        t3 = t2 * t;
      const coordinate = (key: "x" | "y") =>
        0.5 *
        (2 * b[key] +
          (-a[key] + c[key]) * t +
          (2 * a[key] - 5 * b[key] + 4 * c[key] - d[key]) * t2 +
          (-a[key] + 3 * b[key] - 3 * c[key] + d[key]) * t3);
      result.push(at(coordinate("x"), coordinate("y")));
    }
  }
  if (!closed) result.push(points.at(-1)!);
  return result;
}
function path(ctx: CanvasRenderingContext2D, points: Point[], closed = true) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (const p of points.slice(1)) ctx.lineTo(p.x, p.y);
  if (closed) ctx.closePath();
}
function fill(ctx: CanvasRenderingContext2D, points: Point[], color: string) {
  path(ctx, points);
  ctx.fillStyle = color;
  ctx.fill();
}
/** Uneven pressure and a few missed joins, with one local retrace, never a grain overlay. */
function pen(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  seed: number,
  width = 4.2,
  color: string = COLORS.ink,
  closed = true,
  gaps = false,
) {
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const total = points.length - (closed ? 0 : 1);
  for (let i = 0; i < total; i++) {
    if (gaps && (i === 9 || i === 37)) continue;
    const a = points[i],
      b = points[(i + 1) % points.length];
    const pressure =
      0.58 +
      0.78 * random(seed, Math.floor(i / 3) + 100) +
      Math.sin(i * 0.73) * 0.08;
    ctx.lineWidth = width * pressure;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
}
function oval(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seed = 0,
): Point[] {
  return curve(
    Array.from({ length: 9 }, (_, i) => {
      const angle = (i / 9) * Math.PI * 2,
        n = (random(seed, i) - 0.5) * 0.8;
      return at(
        cx + Math.cos(angle) * (rx + n),
        cy + Math.sin(angle) * (ry + n),
      );
    }),
  );
}
const UPRIGHT = [
  [-1.02, 0.02],
  [-1.11, 0.16],
  [-1.1, 0.4],
  [-1.02, 0.72],
  [-0.76, 0.94],
  [-0.18, 1.035],
  [0.48, 1.01],
  [0.83, 0.88],
  [1.0, 0.64],
  [0.99, 0.29],
  [0.84, 0.025],
  [0.4, -0.015],
  [-0.14, 0.015],
  [-0.7, -0.02],
];
const LYING = [
  [-1.12, 0.03],
  [-1.04, 0.19],
  [-0.85, 0.44],
  [-0.52, 0.74],
  [-0.28, 0.98],
  [0.17, 1.07],
  [0.56, 0.98],
  [0.86, 0.76],
  [0.98, 0.52],
  [0.98, 0.18],
  [0.9, 0.02],
  [0.48, 0.01],
  [-0.27, 0],
  [-0.78, 0.01],
];

/** Every contour point is rebuilt from this pose. The torso bends more near the head. */
export function sketchScene(pose: Pose, frame: number): SketchScene {
  const index = ((frame % FRAME_COUNT) + FRAME_COUNT) % FRAME_COUNT;
  const seed = index >= FRAME_COUNT - 2 ? 0 : Math.floor(index / 2);
  const p = pose,
    lie = 1 - smooth(0.56, 0.83, p.sq);
  const sy = p.sq * (1 + Math.sin((p.t * Math.PI * 2) / 2.4) * 0.008);
  const sx = 1 / Math.sqrt(sy);
  const catchBend = smooth(19.85, 20.3, p.t) * (1 - smooth(20.6, 21.3, p.t));
  const smug = smooth(6.95, 7.4, p.t) * (1 - smooth(9.4, 9.8, p.t));
  const sad =
    smooth(25.55, 25.9, p.t) * (1 - smooth(26.55, 26.95, p.t)) +
    smooth(32.6, 32.95, p.t) * (1 - smooth(35.0, 35.3, p.t));
  const shrug = smooth(41.55, 41.92, p.t) * (1 - smooth(42.0, 42.3, p.t));
  const map = (u: number, v: number): Point => {
    // Rebuild a bent, leaning mass, then retain the full authored tilt around the feet.
    const headLean = (smug * 5 + shrug * 15 - sad * 8) * v * v;
    let x = u * W * sx + headLean - catchBend * 38 * v * v + p.turn * 9 * v * v;
    let y =
      -v * H * sy +
      catchBend * 25 * v * (1 - v) * (u + 1) -
      smug * u * v * 3 +
      sad * 5 * v;
    // The upper mass nods around its own center while the belly stays upright.
    const nod = -smug * 0.12 * smooth(0.42, 0.8, v),
      relativeY = y + 0.65 * H * sy;
    const headX = x * Math.cos(nod) - relativeY * Math.sin(nod);
    y = x * Math.sin(nod) + relativeY * Math.cos(nod) - 0.65 * H * sy;
    x = headX;
    return at(
      224 + lie * 32 + p.x + x * Math.cos(p.rot) - y * Math.sin(p.rot),
      GROUND -
        p.y +
        x * Math.sin(p.rot) +
        y * Math.cos(p.rot) -
        p.walk * Math.abs(Math.sin((p.t * Math.PI) / 0.3)) * 7,
    );
  };
  const body = curve(
    UPRIGHT.map(([u, v], i) => {
      const q = LYING[i],
        n = (random(seed, i + 40) - 0.5) * 0.006;
      const belly = Math.sin(Math.PI * clamp(v / 0.82));
      const hip = u * smug * 0.1 * belly - sad * u * 0.075 * v;
      const slouch = shrug * 0.06 * v * v;
      return map(
        mix(u + hip + slouch, q[0], lie) + n,
        mix(v, q[1], lie) + n * 0.5,
      );
    }),
  );
  for (let i = 0; i < body.length; i++) {
    body[i].x += Math.sin(i * 1.31) * 1.15;
    body[i].y += Math.cos(i * 1.83) * 0.85;
  }
  const faceU = -0.3 * lie + p.turn * 0.34;
  const faceDrop = lie * 0.31;
  const mask = curve(
    [
      [-0.6, 0.4],
      [-0.64, 0.47],
      [-0.55, 0.56],
      [-0.4, 0.64],
      [-0.16, 0.67],
      [0.09, 0.665],
      [0.34, 0.64],
      [0.51, 0.57],
      [0.6, 0.49],
      [0.58, 0.37],
      [0.37, 0.32],
      [0.1, 0.31],
      [-0.21, 0.335],
      [-0.48, 0.35],
    ].map(([u, v]) =>
      map(faceU + u * (1 - Math.abs(p.turn) * 0.08), v - faceDrop),
    ),
  );
  for (let i = 0; i < mask.length; i++) {
    mask[i].x += Math.sin(i * 1.7) * 1.25;
    mask[i].y += Math.cos(i * 1.21) * 1.15;
  }
  const longBlaze =
    smooth(21.35, 21.65, p.t) * (1 - smooth(21.95, 22.15, p.t)) + shrug;
  const blaze = [
    [-0.14, 1.06],
    [0.13, 1.04],
    [0.11, 0.99],
    [0.15, 0.95],
    [0.1, 0.91],
    [0.08, 0.86],
    [-0.08, 0.85],
    [-0.14, 0.89],
    [-0.12, 0.95],
    [-0.16, 1.0],
  ].map(([u, v]) =>
    map(faceU * 0.8 + u, v - faceDrop - longBlaze * (1.06 - v) * 0.45),
  );
  const earLag = clamp(p.vy / 700, -0.1, 0.1);
  const ears = [-1, 1].map((side, i) =>
    curve(
      [
        [-0.2, -0.02],
        [-0.16, 0.06],
        [-0.05, 0.08],
        [0.17, 0.03],
        [0.19, -0.06],
        [0.03, -0.105],
      ].map(([u, v]) =>
        map(
          faceU * 0.16 + side * (0.61 - lie * 0.16) + u,
          0.92 -
            lie * 0.12 +
            v +
            u * (i ? -0.2 : 0.3) +
            earLag * (i ? 1 : -0.6) * clamp((v + 0.105) / 0.185) * 0.45,
        ),
      ),
    ),
  );
  const feet = [-1, 1].map((side, i) => {
    const lift =
      p.walk *
      Math.max(0, Math.sin((p.t * Math.PI * 2) / 0.6 + i * Math.PI)) *
      11;
    return curve(
      [
        [-0.18, 0.008],
        [-0.13, -0.025],
        [0.08, -0.04],
        [0.2, -0.018],
        [0.16, 0.013],
        [-0.02, 0.022],
      ].map(([u, v]) => {
        const q = map(side * 0.63 + u, v);
        q.y -= lift;
        return q;
      }),
    );
  });
  const blink = [5.2, 11.6, 15.6, 18.3, 24.6, 31.6, 40.5, 43.7].some(
    (t) => Math.abs(p.t - t) < 0.07,
  );
  const radius = clamp(
    (bounds(body).right - bounds(body).left) *
      (p.eyes === "wide" ? 0.025 : 0.023),
    6.5,
    8.8,
  );
  const eyes = [-1, 1].map((side) => {
    const c = map(
      faceU + side * 0.35 + p.lookX * 0.007,
      0.705 - faceDrop - p.lookY * 0.003,
    );
    const size = radius + 3;
    return {
      center: c,
      radius,
      box: {
        left: c.x - size,
        top: c.y - size,
        right: c.x + size,
        bottom: c.y + size,
      },
      closed:
        blink ||
        p.eyes === "closed" ||
        p.eyes === "happy" ||
        (p.t > 6.0 && p.t < 6.95),
      side:
        p.eyes === "side" ||
        p.eyes === "squint" ||
        p.mouth === "tongue" ||
        p.cover > 0.2,
    };
  });
  const mouth = map(faceU, 0.465 - faceDrop + smug * 0.065);
  const scene: SketchScene = {
    frame: index,
    pose: p,
    seed,
    body,
    mask,
    blaze,
    ears,
    feet,
    eyes,
    mouth,
    hands: [],
    props: [],
    bodyBounds: bounds(body),
    map,
  };
  scene.hands = restingHands(scene);
  if (p.prop !== "none") {
    const prop = makeProp(scene, p.prop as Exclude<Prop, "none">);
    scene.props.push(prop);
    if (!prop.grounded) {
      const right = holdingHand(
        scene,
        prop.grips.at(-1)!,
        "right",
        prop.behind,
      );
      scene.hands[1] = right;
      if (prop.kind === "book")
        scene.hands[0] = holdingHand(scene, prop.grips[0], "left", prop.behind);
    }
  }
  return scene;
}
function restingHands(s: SketchScene): Hand[] {
  const p = s.pose,
    rub = smooth(5.9, 6.2, p.t) * (1 - smooth(6.7, 6.95, p.t));
  const bellyRub = smooth(16.4, 16.55, p.t) * (1 - smooth(16.68, 16.82, p.t));
  const lie = 1 - smooth(0.56, 0.83, p.sq);
  return ([-1, 1] as const).map((side, i) => {
    const angle = i ? p.armB : p.armA;
    const shrug = smooth(0.65, 1.45, angle) * (1 - smooth(1.9, 2.6, angle));
    const smug = smooth(6.95, 7.3, p.t) * (1 - smooth(9.5, 9.8, p.t));
    const stretch = smooth(1.7, 2.7, angle);
    let a = s.map(side * 0.7, 0.37 + i * 0.015),
      b = s.map(side * (0.8 + shrug * 0.22 + smug * 0.15), 0.26 + shrug * 0.13),
      c = s.map(side * (0.73 + shrug * 0.4), 0.15 + i * 0.025 + shrug * 0.28);
    if (smug > 0.01) {
      b = blend(b, s.map(side * 1.05, 0.33), smug);
      c = blend(c, s.map(side * 0.78, 0.2 + i * 0.02), smug);
    }
    if (stretch > 0.01) {
      a = blend(a, s.map(side * 0.63, 0.54), stretch);
      b = blend(b, s.map(side * 0.92, 0.79), stretch);
      c = blend(c, s.map(side * 0.76, 0.96), stretch);
    }
    if (rub > 0.01) {
      const eye = s.eyes[i].center,
        circle = p.t * 26 + i;
      a = blend(a, at(eye.x + side * 4, eye.y + 19), rub);
      b = blend(b, at(eye.x + side * 7, eye.y + 10), rub);
      c = blend(
        c,
        at(eye.x + Math.sin(circle) * 3, eye.y + Math.cos(circle) * 2),
        rub,
      );
    }
    if (lie > 0.01) {
      a = blend(a, s.map(side < 0 ? -0.64 : 0.67, 0.17), lie);
      b = blend(b, s.map(side < 0 ? -0.86 : 0.82, 0.11), lie);
      c = blend(c, s.map(side < 0 ? -0.79 : 0.76, 0.06), lie);
    }
    if (bellyRub > 0.01) {
      a = blend(a, s.map(side * 0.38, 0.24), bellyRub);
      b = blend(b, s.map(side * 0.22, 0.36), bellyRub);
      c = blend(
        c,
        s.map(side * 0.07 + Math.sin(p.t * 32 + i) * 0.018, 0.29),
        bellyRub,
      );
    }
    if (i === 0) {
      const dive = smooth(19.95, 20.3, p.t) * (1 - smooth(21.0, 21.4, p.t));
      a = blend(a, s.map(-0.65, 0.3), dive);
      b = blend(b, s.map(-0.92, 0.22), dive);
      c = blend(c, s.map(-0.88, 0.1), dive);
      const chuckle = smooth(21.4, 21.6, p.t) * (1 - smooth(21.95, 22.15, p.t));
      a = blend(a, s.map(-0.26, 0.32), chuckle);
      b = blend(b, at(s.mouth.x - 22, s.mouth.y + 28), chuckle);
      c = blend(c, at(s.mouth.x - 7, s.mouth.y + 10), chuckle);
    }
    if (i === 1) {
      const poke = smooth(40.35, 40.65, p.t) * (1 - smooth(40.7, 41.1, p.t));
      a = blend(a, s.map(0.72, 0.4), poke);
      b = blend(b, s.map(1.02, 0.46), poke);
      c = blend(c, at(383, GROUND + 1 - 390 * 0.37), poke);
    }
    // A small paw, with an elbow, not a long rigid rectangular arm.
    return {
      side: i ? "right" : "left",
      points: curve([a, b, c], false),
      end: c,
      behind: i === 1 && p.backB === "1" && bellyRub < 0.5,
    };
  });
}
function holdingHand(
  s: SketchScene,
  grip: Point,
  side: Hand["side"],
  behind: boolean,
): Hand {
  const direction = Math.sign(s.map(0, 0).x - grip.x) || 1;
  const y = clamp(grip.y + 19, s.bodyBounds.top + 50, s.bodyBounds.bottom - 10);
  const intersections: number[] = [];
  for (let i = 0; i < s.body.length; i++) {
    const a = s.body[i],
      b = s.body[(i + 1) % s.body.length];
    if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y))
      intersections.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
  }
  const left = Math.min(...intersections),
    right = Math.max(...intersections);
  const a = at(clamp(grip.x + direction * 20, left + 5, right - 5), y);
  const b = at(
    mix(a.x, grip.x, 0.55) + direction * 4,
    mix(a.y, grip.y, 0.55) - 4,
  );

  return { side, points: curve([a, b, grip], false), end: grip, behind };
}
function makeProp(s: SketchScene, kind: Exclude<Prop, "none">): SketchProp {
  const p = s.pose,
    beat = PROP_BEATS.find((b) => b.prop === kind)!;
  const visibility =
    p.t < beat.shown
      ? smooth(beat.from, beat.shown, p.t)
      : 1 - smooth(beat.stow, beat.to, p.t);
  let width =
    kind === "book"
      ? mix(24, 140, clamp(p.p1))
      : kind === "flag"
        ? 110
        : kind === "croissant"
          ? 74
          : kind === "tower"
            ? 45
            : 65;
  if (kind === "croissant") width *= 1 - Math.min(3, p.p1) * 0.12;
  const sip = clamp(-p.ptilt / 0.3),
    bite = clamp((-p.armB - 1.85) / 0.3);
  const rotated = (x: number, y: number) =>
    at(
      x * Math.cos(p.ptilt) - y * Math.sin(p.ptilt),
      x * Math.sin(p.ptilt) + y * Math.cos(p.ptilt),
    );
  const rimContact = (x: number, y: number) => {
    const q = rotated(x, y);
    return at(s.mouth.x + 5 - q.x, s.mouth.y + 1 - q.y);
  };
  let center = at(s.mouth.x + 78, s.mouth.y + 27);
  if (kind === "book") center = at(s.map(0, 0).x, GROUND - p.y - 53);
  if (kind === "croissant")
    center = blend(
      at(s.mouth.x + 74, s.mouth.y + 20),
      at(s.mouth.x + 5 + width / 2, s.mouth.y + 1 - (3 * width) / 74),
      bite,
    );
  if (kind === "coffee")
    center = blend(
      at(s.mouth.x + 82, s.mouth.y + 28),
      rimContact(-28, -27),
      sip,
    );
  if (kind === "wine") {
    const toast = clamp((-p.armB - 1.8) / 0.9) * (1 - smooth(0, 0.48, sip));
    center = blend(
      at(s.mouth.x + 83, s.mouth.y + 6),
      at(
        s.bodyBounds.right + 37,
        Math.min(...s.eyes.map((e) => e.center.y)) - 55,
      ),
      toast,
    );
    center = blend(center, rimContact(-25, -37), smooth(0.4, 1, sip));
  }
  if (kind === "flag") center = at(s.mouth.x + 83, s.mouth.y + 56);
  let behind = visibility < 0.45,
    grounded = false;
  const outside = at(
    s.bodyBounds.right +
      (kind === "flag" ? 9 : kind === "coffee" ? 49 : width / 2 + 9),
    center.y + 8,
  );
  const concealed = at(s.map(0, 0).x, center.y + 9);
  center =
    visibility < 0.45
      ? blend(concealed, outside, smooth(0, 0.45, visibility))
      : blend(outside, center, smooth(0.45, 1, visibility));
  let towerHeight = 77;
  if (kind === "tower" && p.t >= 36.75 && p.t < 41.05) {
    const plant = smooth(36.75, 37.35, p.t),
      growth = clamp((p.tower - 0.12) / 0.88, 0, 1.12);
    center = blend(center, at(350, GROUND + 1), plant);
    towerHeight = mix(77, 390, growth);
    behind = plant === 1;
    grounded = plant === 1;
  }
  if (kind === "tower" && p.t >= 41.05) {
    const lift = smooth(41.05, 41.28, p.t),
      stow = smooth(41.28, 41.55, p.t);
    const edge = at(s.bodyBounds.right + 32, GROUND - 59);
    center =
      p.t < 41.28
        ? blend(at(350, GROUND + 1), edge, lift)
        : blend(edge, at(s.map(0, 0).x, GROUND - 59), stow);
    towerHeight = mix(77, 48, smooth(41.05, 41.55, p.t));
    grounded = false;
    behind = p.t >= 41.28;
  }
  const polygon: Point[] = [],
    strokes: Point[][] = [],
    details: SketchProp["details"] = [];
  const angle = kind === "coffee" || kind === "wine" ? p.ptilt : 0;
  const local = (x: number, y: number): Point =>
    at(
      center.x + x * Math.cos(angle) - y * Math.sin(angle),
      center.y + x * Math.sin(angle) + y * Math.cos(angle),
    );
  let grips: Point[];
  if (kind === "book") {
    const half = width / 2;
    polygon.push(
      ...[
        [-half, -40],
        [2, -35],
        [half, -42],
        [half - 2, 29],
        [0, 36],
        [-half + 1, 28],
      ].map(([x, y]) => local(x, y)),
    );
    details.push({
      color: "#FEFEFE",
      polygon: [
        [-half + 5, -35],
        [0, -30],
        [half - 5, -36],
        [half - 6, 21],
        [0, 28],
        [-half + 5, 22],
      ].map(([x, y]) => local(x, y)),
    });
    strokes.push([local(0, -30), local(0, 28)]);
    if (width > 45) {
      for (const side of [-1, 1])
        for (let i = 0; i < 3; i++)
          strokes.push([
            local(side * 8, -13 + i * 10),
            local(side * (half - 12), -17 + i * 10),
          ]);
      // Page vertices never leave the book polygon; the painter clips them too.
      const flip = clamp(p.flip),
        edge = mix(half - 5, -half + 5, flip);
      details.push({
        color: "#F4EFE7",
        polygon: [
          local(0, -30),
          local(edge, -35 + Math.sin(flip * Math.PI) * 8),
          local(edge, 20),
          local(0, 28),
        ],
      });
    }
    grips = [local(-half + 4, 25), local(half - 4, 24)];
  } else if (kind === "croissant") {
    const k = width / 74;
    polygon.push(
      ...[
        [-37, 3],
        [-28, -13],
        [-13, -22],
        [3, -24],
        [22, -17],
        [35, -3],
        [29, 12],
        [16, 15],
        [4, 7],
        [-7, 11],
        [-22, 16],
      ].map(([x, y]) => local(x * k, y * k)),
    );
    for (const x of [-18, -2, 16])
      strokes.push([
        local((x - 4) * k, -15 * k),
        local((x + 3) * k, 1 * k),
        local((x - 2) * k, 10 * k),
      ]);
    grips = [local(-15 * k, 13 * k)];
  } else if (kind === "coffee") {
    polygon.push(
      ...[
        [-28, -27],
        [24, -25],
        [22, 19],
        [10, 25],
        [-19, 21],
      ].map(([x, y]) => local(x, y)),
    );
    strokes.push(
      curve(
        [
          [-25, -17],
          [-39, -16],
          [-41, -1],
          [-26, 8],
        ].map(([x, y]) => local(x, y)),
        false,
      ),
      [local(-23, -22), local(18, -21)],
    );
    details.push({
      color: "#72594D",
      polygon: [
        [-22, -24],
        [18, -24],
        [15, -19],
        [-19, -18],
      ].map(([x, y]) => local(x, y)),
    });
    grips = [local(-33, -2)];
  } else if (kind === "flag") {
    const eyeBottom = Math.max(...s.eyes.map((e) => e.box.bottom));
    const lift = smooth(32.76, 32.88, p.t) * (1 - smooth(34.2, 34.5, p.t));
    const top = at(
      center.x,
      mix(
        Math.max(center.y - 112, eyeBottom + 23),
        Math.min(...s.eyes.map((e) => e.box.top)) - 27,
        lift,
      ),
    );
    const cover = smooth(32.55, 32.85, p.t) * (1 - smooth(34.8, 35.1, p.t));
    const reach = mix(104, 170, cover) * Math.cos(cover * Math.PI);
    const grid = (u: number, v: number) =>
      at(
        top.x + u * reach + Math.sin(u * Math.PI) * cover * 18,
        top.y +
          v * (62 + lift * 80) +
          Math.sin(u * Math.PI * 2 + p.t * 8) * 5 +
          cover * u * 19,
      );
    for (let i = 0; i <= 8; i++) polygon.push(grid(i / 8, 0));
    for (let i = 8; i >= 0; i--) polygon.push(grid(i / 8, 1));
    const colors = ["#45619D", "#FEFEFE", "#CF5C4C"];
    for (let stripe = 0; stripe < 3; stripe++)
      details.push({
        color: colors[stripe],
        polygon: [
          grid(stripe / 3, 0),
          grid((stripe + 1) / 3, 0),
          grid((stripe + 1) / 3, 1),
          grid(stripe / 3, 1),
        ],
      });
    strokes.push([at(top.x - 1, top.y - 5), at(center.x + 2, center.y + 12)]);
    grips = [at(center.x + 2, center.y + 1)];
  } else if (kind === "tower") {
    const h = towerHeight,
      w = mix(43, 108, smooth(77, 170, h)),
      lean = p.towerTilt * 360;
    const T = (x: number, y: number) =>
      at(
        center.x + x + lean * (-y / h) + Math.sin((y / h) * 17) * 1.6,
        center.y + y,
      );
    polygon.push(
      ...[
        [-w / 2, 0],
        [-w * 0.27, -h * 0.43],
        [-w * 0.1, -h * 0.88],
        [0, -h],
        [w * 0.1, -h * 0.88],
        [w * 0.27, -h * 0.43],
        [w / 2, 0],
        [w * 0.22, 0],
        [0, -h * 0.16],
        [-w * 0.22, 0],
      ].map(([x, y]) => T(x, y)),
    );
    for (const v of [0.28, 0.52, 0.76])
      strokes.push([
        T(-w * (1 - v) * 0.5, -h * v),
        T(w * (1 - v) * 0.5, -h * v),
      ]);
    strokes.push(
      [T(-w * 0.25, -h * 0.3), T(w * 0.15, -h * 0.62)],
      [T(w * 0.25, -h * 0.3), T(-w * 0.15, -h * 0.62)],
    );
    grips = [T(-w * 0.19, -h * 0.3)];
  } else {
    polygon.push(
      ...[
        [-25, -37],
        [25, -35],
        [22, -6],
        [11, 8],
        [-11, 8],
        [-23, -8],
      ].map(([x, y]) => local(x, y)),
    );
    const slosh = Math.sin(p.p1 * 2) * 5;
    details.push({
      color: "#9B4854",
      polygon: [
        [-21, -20 + slosh],
        [20, -20 - slosh],
        [16, -4],
        [8, 3],
        [-9, 2],
        [-18, -7],
      ].map(([x, y]) => local(x, y)),
    });
    strokes.push([local(0, 9), local(1, 43)], [local(-18, 47), local(18, 46)]);
    grips = [local(1, 31)];
  }
  // During retrieval the paw pinches the first exposed edge, then slides to the normal grip.
  // Both the paw and the object remain behind the torso until they clear its silhouette.
  if (!grounded) {
    const exposed = polygon.reduce((a, b) => (a.x > b.x ? a : b));
    const edgeGrip =
      kind === "tower" && p.t >= 41.05
        ? Math.max(1 - smooth(0.45, 0.8, visibility), smooth(41.05, 41.28, p.t))
        : 1 - smooth(0.45, 0.8, visibility);
    grips[grips.length - 1] = blend(grips.at(-1)!, exposed, edgeGrip);
  }
  return {
    kind,
    polygon,
    strokes,
    details,
    grips,
    behind,
    grounded,
    bound: bounds([...polygon, ...strokes.flat()]),
  };
}
function paintBody(
  ctx: CanvasRenderingContext2D,
  s: SketchScene,
  color: string = COLORS.body,
) {
  fill(ctx, s.body, color);
  pen(
    ctx,
    s.body.map((p, i) =>
      at(p.x + Math.sin(i * 0.24) * 1.7, p.y + Math.cos(i * 0.39) * 1.2),
    ),
    s.seed,
    5.4,
    color === COLORS.body ? COLORS.ink : color,
    true,
    true,
  );
  pen(
    ctx,
    s.body.slice(3, 10).map((p) => at(p.x - 1.4, p.y + 0.5)),
    s.seed,
    2.2,
    color === COLORS.body ? COLORS.ink : color,
    false,
  );
}
function paintHand(
  ctx: CanvasRenderingContext2D,
  h: Hand,
  seed: number,
  color: string = COLORS.ink,
) {
  pen(ctx, h.points, seed, h.side === "left" ? 25 : 23, color, false);
  fill(
    ctx,
    oval(h.end.x, h.end.y, h.side === "left" ? 12 : 11, 12.5, seed),
    color,
  );
}
function paintProp(
  ctx: CanvasRenderingContext2D,
  p: SketchProp,
  s: SketchScene,
  mask = false,
) {
  const ink = mask ? "#FFFFFF" : COLORS.ink;
  const color = mask
    ? "#FFFFFF"
    : {
        book: "#45619D",
        croissant: "#E5B55F",
        coffee: "#FEFEFE",
        flag: "#45619D",
        tower: "#D7AC5C",
        wine: "#F5E8DC",
      }[p.kind];
  fill(ctx, p.polygon, color);
  ctx.save();
  path(ctx, p.polygon);
  ctx.clip();
  if (!mask)
    for (const detail of p.details) fill(ctx, detail.polygon, detail.color);
  ctx.restore();
  pen(ctx, p.polygon, s.seed + 11, 3.2, ink);
  for (const stroke of p.strokes)
    pen(ctx, stroke, s.seed + 13, 3.2, ink, false);
}
function face(ctx: CanvasRenderingContext2D, s: SketchScene) {
  ctx.save();
  path(ctx, s.body);
  ctx.clip();
  fill(ctx, s.blaze, COLORS.blaze);
  fill(ctx, s.mask, COLORS.mask);
  ctx.restore();
  for (const [index, e] of s.eyes.entries()) {
    const c = e.center;
    if (e.closed) {
      const smile = s.pose.eyes === "happy";
      pen(
        ctx,
        curve(
          [
            at(c.x - 12, c.y),
            at(c.x, c.y + (smile ? 4 : -2)),
            at(c.x + 12, c.y - 2),
          ],
          false,
        ),
        s.seed,
        3.8,
        COLORS.ink,
        false,
      );
    } else {
      fill(ctx, oval(c.x, c.y, e.radius, e.radius, s.seed), COLORS.eye);
      if (e.side)
        pen(
          ctx,
          s.pose.t >= 34.3 && s.pose.t < 34.8
            ? [
                at(c.x - 8, c.y - (index === 0 ? 3 : 8)),
                at(c.x + 7, c.y - (index === 0 ? 8 : 3)),
              ]
            : [at(c.x - 8, c.y - 6), at(c.x + 7, c.y - 4)],
          s.seed,
          3.5,
          COLORS.ink,
          false,
        );
    }
  }
  const m = s.mouth,
    mode = s.pose.mouth;
  let line = [at(m.x - 12, m.y), at(m.x + 10, m.y - 1)];
  if (["smile", "grin", "chew"].includes(mode))
    line = curve(
      [
        at(m.x - 13, m.y - 2),
        at(m.x, m.y + 5 + (mode === "chew" ? Math.sin(s.pose.t * 25) * 2 : 0)),
        at(m.x + 12, m.y - 3),
      ],
      false,
    );
  if (mode === "frown")
    line = curve(
      [at(m.x - 9, m.y + 3), at(m.x, m.y - 2), at(m.x + 8, m.y + 3)],
      false,
    );
  if (["open", "o", "yawn", "blow", "tongue"].includes(mode)) {
    const k = mode === "yawn" ? 1.4 : 1;
    line = oval(m.x, m.y, 5 * k, 7 * k, s.seed);
    pen(ctx, line, s.seed, 2.7, COLORS.blaze);
    if (mode === "tongue")
      pen(
        ctx,
        [at(m.x + 2, m.y + 3), at(m.x + 5, m.y + 14)],
        s.seed,
        5,
        "#CF736C",
        false,
      );
  } else pen(ctx, line, s.seed, 3.5, COLORS.blaze, false);
}
function accent(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  seed: number,
  color: string = COLORS.ink,
  width = 3,
) {
  pen(ctx, points, seed, width, color, false);
}
function effects(ctx: CanvasRenderingContext2D, s: SketchScene) {
  const p = s.pose,
    head = at((s.eyes[0].center.x + s.eyes[1].center.x) / 2, s.bodyBounds.top);
  if (p.zzz > 0.5) {
    for (let i = 0; i < 3; i++) {
      const x = s.bodyBounds.left + 40 + i * 15,
        y =
          s.bodyBounds.top - 10 - i * 16 - Math.sin((p.t * Math.PI) / 1.2) * 3;
      accent(
        ctx,
        [at(x, y), at(x + 8, y - 1), at(x, y + 8), at(x + 9, y + 7)],
        s.seed,
        COLORS.ink,
        2,
      );
    }
  }
  if (p.t > 7.1 && p.t < 9.6) {
    for (let i = 0; i < 3; i++)
      accent(
        ctx,
        [
          at(s.bodyBounds.right + 9, head.y + 42 + i * 13),
          at(s.bodyBounds.right + 27, head.y + 37 + i * 13),
        ],
        s.seed,
      );
  }
  for (const { fx, age } of activeFx(p.t)) {
    const u = age / fx.dur,
      scale = Math.sin(Math.PI * u),
      x = clamp(head.x + 95, 30, 465),
      y = Math.max(24, head.y - 26);
    if (fx.kind === "mark") {
      accent(
        ctx,
        [at(x, y - 15 * scale), at(x - 2, y + 5 * scale)],
        s.seed,
        "#CF5C4C",
        5,
      );
      fill(ctx, oval(x - 2, y + 15 * scale, 2.5, 2.5, s.seed), "#CF5C4C");
    }
    if (fx.kind === "think") {
      accent(
        ctx,
        curve(
          [
            at(x - 9, y - 9),
            at(x, y - 16),
            at(x + 10, y - 6),
            at(x, y + 3),
            at(x, y + 9),
          ],
          false,
        ),
        s.seed,
        "#45619D",
        4,
      );
      fill(ctx, oval(x, y + 18, 2.5, 2.5, s.seed), "#45619D");
    }
    if (fx.kind === "bulb") {
      fill(ctx, oval(x, y, 13 * scale, 15 * scale, s.seed), "#E5C76A");
      pen(ctx, oval(x, y, 13 * scale, 15 * scale, s.seed), s.seed, 3);
      accent(
        ctx,
        [at(x - 6, y + 16 * scale), at(x + 5, y + 16 * scale)],
        s.seed,
      );
      for (let i = 0; i < 5; i++) {
        const a = i * Math.PI * 0.5;
        accent(
          ctx,
          [
            at(x + Math.cos(a) * 21, y + Math.sin(a) * 21),
            at(x + Math.cos(a) * 29, y + Math.sin(a) * 29),
          ],
          s.seed,
        );
      }
    }
    if (fx.kind === "notes") {
      for (let i = 0; i < 3; i++) {
        const v = clamp((age - i * 0.25) / 1.1),
          nx = head.x - 82 + i * 18,
          ny = head.y + 40 - v * 68;
        fill(ctx, oval(nx, ny, 5, 3.5, s.seed), "#45619D");
        accent(
          ctx,
          [at(nx + 4, ny), at(nx + 4, ny - 22), at(nx + 15, ny - 17)],
          s.seed,
          "#45619D",
          2.6,
        );
      }
    }
    if (fx.kind === "hearts") {
      for (let i = 0; i < 3; i++) {
        const hx = x + i * 13 - 20,
          hy = y + 20 - u * 48 + i * 8;
        const heart = curve(
          [
            [0, 3],
            [-9, -6],
            [-8, -13],
            [0, -10],
            [8, -13],
            [10, -5],
          ].map(([a, b]) => at(hx + a * scale, hy + b * scale)),
        );
        fill(ctx, heart, "#CF736C");
      }
    }
    if (fx.kind === "sparkle" || fx.kind === "clink") {
      const glass =
        fx.kind === "clink"
          ? s.props.find((prop) => prop.kind === "wine")
          : undefined;
      const sparkX = glass ? glass.bound.right + 12 : x;
      const sparkY = glass ? glass.bound.top + 5 : y;
      for (let i = 0; i < 3; i++) {
        const xx = sparkX + (i - 1) * 18,
          yy = sparkY + i * 13;
        accent(
          ctx,
          [at(xx - 6 * scale, yy), at(xx + 6 * scale, yy)],
          s.seed,
          "#D7AC5C",
          2.7,
        );
        accent(
          ctx,
          [at(xx, yy - 7 * scale), at(xx, yy + 7 * scale)],
          s.seed,
          "#D7AC5C",
          2.7,
        );
      }
    }
    if (fx.kind === "crumbs") {
      for (let i = 0; i < 5; i++) {
        const q = at(
          s.mouth.x + 12 + (random(3, i) - 0.3) * 80 * age,
          s.mouth.y + 15 + 130 * age * age - i * 2,
        );
        if (q.y < GROUND + 5)
          fill(
            ctx,
            [at(q.x, q.y), at(q.x + 4, q.y + 2), at(q.x + 1, q.y + 5)],
            "#D7AC5C",
          );
      }
    }
    if (fx.kind === "puff") {
      for (let i = 0; i < 3; i++) {
        const xx = s.mouth.x + 20 + u * 38,
          yy = s.mouth.y + 8 + i * 7;
        accent(
          ctx,
          curve([at(xx - 24, yy), at(xx, yy - 4), at(xx + 23, yy + 2)], false),
          s.seed,
          "#8B9DA7",
          2.5,
        );
      }
    }
  }
  if (p.crumb > 0.001 && p.crumb < 1.999) {
    const u = clamp(p.crumb),
      rise = clamp(p.crumb - 1),
      start = at(
        sketchScene(poseAt(19.55), Math.floor(19.55 * FPS)).mouth.x - 24,
        sketchScene(poseAt(19.55), Math.floor(19.55 * FPS)).mouth.y + 9,
      );
    let point = at(start.x - u * 65, start.y + (GROUND - 8 - start.y) * u * u);
    const catchMouth = sketchScene(
      poseAt(21.15),
      Math.floor(21.15 * FPS),
    ).mouth;
    if (p.crumb > 1)
      point = at(
        mix(start.x - 65, catchMouth.x, rise),
        mix(GROUND - 8, catchMouth.y, rise) - Math.sin(rise * Math.PI) * 45,
      );
    fill(
      ctx,
      [
        at(point.x - 5, point.y),
        at(point.x, point.y - 4),
        at(point.x + 6, point.y + 2),
        at(point.x, point.y + 5),
      ],
      "#D7AC5C",
    );
  }
}

export function drawSketch(
  ctx: CanvasRenderingContext2D,
  pose: Pose,
  frame: number,
  background?: string,
): SketchScene {
  const s = sketchScene(pose, frame);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, SIZE, SIZE);
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, SIZE, SIZE);
  }
  backgroundEffects(ctx, s);
  for (const prop of s.props.filter((p) => p.behind)) paintProp(ctx, prop, s);
  for (const h of s.hands.filter((h) => h.behind)) paintHand(ctx, h, s.seed);
  paintBody(ctx, s);
  for (const foot of s.feet) fill(ctx, foot, COLORS.ink);
  for (const ear of s.ears) fill(ctx, ear, COLORS.ink);
  face(ctx, s);
  for (const prop of s.props.filter((p) => !p.behind)) paintProp(ctx, prop, s);
  // The pinch is on the visible surface even while the forearm reaches behind.
  for (const h of s.hands) if (!h.behind) paintHand(ctx, h, s.seed);
  for (const prop of s.props.filter((p) => p.behind && !p.grounded))
    for (const grip of prop.grips) paintExposedPinch(ctx, s, grip, COLORS.ink);
  effects(ctx, s);
  ctx.restore();
  return s;
}
export function drawSketchFrame(
  ctx: CanvasRenderingContext2D,
  frame: number,
  background?: string,
) {
  const index = ((frame % FRAME_COUNT) + FRAME_COUNT) % FRAME_COUNT;
  return drawSketch(ctx, poseAt(index / FPS), index, background);
}
/** Independent owner masks preserve the real painter order and occlusion. */
export function drawPropMask(
  ctx: CanvasRenderingContext2D,
  s: SketchScene,
  prop: SketchProp,
) {
  ctx.clearRect(0, 0, SIZE, SIZE);
  paintProp(ctx, prop, s, true);
  if (prop.behind) paintBody(ctx, s, "#000000");
}
export function drawBodyMask(ctx: CanvasRenderingContext2D, s: SketchScene) {
  ctx.clearRect(0, 0, SIZE, SIZE);
  paintBody(ctx, s, "#FFFFFF");
}
export function drawHandMask(
  ctx: CanvasRenderingContext2D,
  s: SketchScene,
  hand: Hand,
) {
  ctx.clearRect(0, 0, SIZE, SIZE);
  paintHand(ctx, hand, s.seed, "#FFFFFF");
  if (hand.behind) {
    paintBody(ctx, s, "#000000");
    if (s.props.some((prop) => !prop.grounded))
      paintExposedPinch(ctx, s, hand.end, "#FFFFFF");
  }
}

function paintExposedPinch(
  ctx: CanvasRenderingContext2D,
  s: SketchScene,
  grip: Point,
  color: string,
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, SIZE, SIZE);
  ctx.moveTo(s.body[0].x, s.body[0].y);
  for (const point of s.body.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.closePath();
  ctx.clip("evenodd");
  fill(ctx, oval(grip.x, grip.y, 11, 12, s.seed), color);
  ctx.restore();
}

function backgroundEffects(ctx: CanvasRenderingContext2D, s: SketchScene) {
  for (const { fx, age } of activeFx(s.pose.t).filter(
    ({ fx }) => fx.kind === "gust",
  )) {
    const x = -50 + (age / fx.dur) * 520;
    for (let i = 0; i < 3; i++)
      accent(
        ctx,
        curve(
          [
            at(x - 24, 270 + i * 28),
            at(x, 266 + i * 28),
            at(x + 23, 272 + i * 28),
          ],
          false,
        ),
        s.seed,
        "#8B9DA7",
        2.5,
      );
  }
  for (const { age } of activeFx(s.pose.t).filter(
    ({ fx }) => fx.kind === "confetti",
  )) {
    for (let i = 0; i < 23; i++) {
      const yy = -15 + (age - random(5, i) * 0.4) * (90 + random(9, i) * 100);
      if (yy > 0 && yy < GROUND) {
        const xx = 30 + random(7, i) * 450 + Math.sin(age * 3 + i) * 7;
        fill(
          ctx,
          [
            at(xx, yy),
            at(xx + 6, yy + 1),
            at(xx + 4, yy + 6),
            at(xx - 2, yy + 4),
          ],
          ["#45619D", "#CF5C4C", "#D7AC5C"][i % 3],
        );
      }
    }
  }
}

/** Exact filled overlap, without the stroke extending an otherwise detached ear. */
export function drawEarAttachmentMask(
  ctx: CanvasRenderingContext2D,
  s: SketchScene,
  ear: Point[],
) {
  ctx.clearRect(0, 0, SIZE, SIZE);
  ctx.save();
  path(ctx, s.body);
  ctx.clip();
  fill(ctx, ear, "#FFFFFF");
  ctx.restore();
}
/** Preserve the eye checks beneath the deliberately opaque flag. */
export function drawFaceAuditFrame(
  ctx: CanvasRenderingContext2D,
  s: SketchScene,
) {
  ctx.clearRect(0, 0, SIZE, SIZE);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, SIZE, SIZE);
  paintBody(ctx, s);
  face(ctx, s);
}
