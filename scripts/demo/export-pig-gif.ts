/** Run with the existing tsx loader; no browser, service, or source images enter the GIF. */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COLORS,
  FLAG_FACE_COVER,
  drawEarAttachmentMask,
  drawFaceAuditFrame,
  FPS,
  FRAME_COUNT,
  SIZE,
  drawSketchFrame,
  drawBodyMask,
  drawPropMask,
  drawHandMask,
  overlaps,
  frameAt,
  type Bounds,
  type Point,
} from "../../src/v3/onboarding/pig/sketch";
import {
  inspectEyes,
  headWidthRatio,
  flagMayCoverEyes,
  propEyePixels,
} from "../../src/v3/onboarding/pig/sketchAudit";
import { SQUASH_WINDOWS } from "../../src/v3/onboarding/pig/story";

const repo = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const root = join(repo, "tmp/v6-home/sketch3"),
  frames = join(root, "frames"),
  review = join(root, "review");
const auditOnly = process.argv.includes("--audit-only");
const output = 480,
  ratio = output / SIZE,
  handThreshold = 12;
await mkdir(frames, { recursive: true });
await mkdir(review, { recursive: true });
const make = () => {
  const canvas = createCanvas(output, output),
    ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { canvas, ctx: ctx as unknown as CanvasRenderingContext2D };
};
const full = make(),
  again = make(),
  body = make(),
  propMask = make(),
  handMask = make(),
  earMask = make(),
  faceAudit = make();
const pixels = (target: ReturnType<typeof make>) =>
  target.ctx.getImageData(0, 0, output, output).data;
function whiteBounds(data: Uint8ClampedArray): Bounds | undefined {
  let left = output,
    top = output,
    right = -1,
    bottom = -1;
  for (let y = 0; y < output; y++)
    for (let x = 0; x < output; x++) {
      const i = (y * output + x) * 4;
      if (data[i + 3] < 128 || data[i] < 128) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  return right < 0 ? undefined : { left, top, right, bottom };
}
const scaled = (box: Bounds): Bounds => ({
  left: box.left * ratio,
  top: box.top * ratio,
  right: box.right * ratio,
  bottom: box.bottom * ratio,
});
function nearTerminal(data: Uint8ClampedArray, point: Point) {
  const x = Math.round(point.x * ratio),
    y = Math.round(point.y * ratio);
  for (let dy = -5; dy <= 5; dy++)
    for (let dx = -5; dx <= 5; dx++) {
      const xx = x + dx,
        yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= output || yy >= output) continue;
      const i = (yy * output + xx) * 4;
      if (data[i] > 128 && data[i + 3] > 128) return true;
    }
  return false;
}
function meanDifference(a: Uint8Array, b: Uint8Array) {
  let sum = 0,
    changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    let d = 0;
    for (let c = 0; c < 3; c++) d += Math.abs(a[i + c] - b[i + c]);
    sum += d;
    if (d) changed++;
  }
  return {
    meanRgb: sum / ((a.length / 4) * 3),
    changedPixels: changed,
    changedFraction: changed / (a.length / 4),
  };
}
const issues = {
  detachedEars: [] as number[],
  narrowHead: [] as number[],
  eyeLight: [] as number[],
  eyeSurround: [] as number[],
  propEyes: [] as number[],
  unheld: [] as number[],
  duplicates: [] as number[],
  size: [] as number[],
  nondeterministic: [] as number[],
  bookHands: [] as number[],
  clippedProps: [] as number[],
  mouthContact: [] as number[],
};
const rows: {
  frame: number;
  time: number;
  width: number;
  height: number;
  squash: number;
  hands: number;
  props: {
    kind: string;
    visible?: Bounds;
    behind: boolean;
    grounded: boolean;
    distances: number[];
    mouthDistance?: number;
  }[];
  earOverlapPixels: number[];
  headWidthRatio?: number;
  flagOcclusionPixels: number;
  eyeAuditUnderFlag: boolean;
  eyeLightPixels: number;
  eyeBodyRatios: number[];
  sha256: string;
}[] = [];
let first: Uint8Array | undefined, last: Uint8Array | undefined;
for (let f = 0; f < FRAME_COUNT; f++) {
  const scene = drawSketchFrame(full.ctx, f, "#FFFFFF");
  drawSketchFrame(again.ctx, f, "#FFFFFF");
  const data = pixels(full),
    copy = pixels(again);
  if (!Buffer.from(data).equals(Buffer.from(copy)))
    issues.nondeterministic.push(f);
  if (f === 0) first = new Uint8Array(data);
  if (f === FRAME_COUNT - 1) last = new Uint8Array(data);
  const earOverlapPixels = scene.ears.map((ear) => {
    drawEarAttachmentMask(earMask.ctx, scene, ear);
    const mask = pixels(earMask);
    let count = 0;
    for (let i = 0; i < mask.length; i += 4)
      if (mask[i] > 128 && mask[i + 3] > 128) count++;
    return count;
  });
  if (earOverlapPixels.some((count) => count === 0))
    issues.detachedEars.push(f);
  const headRatio =
    scene.pose.sq >= 0.83 ? headWidthRatio(scene).ratio : undefined;
  if (headRatio !== undefined && headRatio < 0.8) issues.narrowHead.push(f);
  const underFlag = flagMayCoverEyes(scene);
  if (underFlag) drawFaceAuditFrame(faceAudit.ctx, scene);
  const eyeCheck = inspectEyes(
    underFlag ? pixels(faceAudit) : data,
    output,
    scene,
  );
  let flagOcclusionPixels = 0;
  const eyeLightPixels = eyeCheck.brightPixels;
  if (eyeLightPixels) issues.eyeLight.push(f);
  if (eyeCheck.bodyRatios.some((ratio) => ratio < 0.6))
    issues.eyeSurround.push(f);
  drawBodyMask(body.ctx, scene);
  const torso = whiteBounds(pixels(body))!;
  const terminalVisible = scene.hands.map((hand) => {
    drawHandMask(handMask.ctx, scene, hand);
    return nearTerminal(pixels(handMask), hand.end);
  });
  const props = scene.props.map((prop) => {
    drawPropMask(propMask.ctx, scene, prop);
    const visible = whiteBounds(pixels(propMask));
    const distances = prop.grips.map((grip) =>
      Math.min(
        ...scene.hands.flatMap((hand, i) =>
          terminalVisible[i]
            ? [Math.hypot(grip.x - hand.end.x, grip.y - hand.end.y)]
            : [],
        ),
      ),
    );
    if (visible) {
      if (scene.eyes.some((eye) => overlaps(visible, scaled(eye.box)))) {
        const coveredPixels = propEyePixels(pixels(propMask), output, scene);
        if (prop.kind === "flag" && underFlag)
          flagOcclusionPixels = coveredPixels;
        else if (coveredPixels > 0) issues.propEyes.push(f);
      }
      const behindScene =
        prop.kind === "tower" &&
        prop.grounded &&
        prop.behind &&
        Math.abs(prop.bound.bottom - 455) < 0.01;
      if (!behindScene && !distances.some((d) => d <= handThreshold))
        issues.unheld.push(f);
      if (
        prop.kind === "book" &&
        scene.pose.t >= 10.25 &&
        scene.pose.t <= 16 &&
        distances.filter((d) => d <= handThreshold).length < 2
      )
        issues.bookHands.push(f);
      if (
        prop.bound.left < 3 ||
        prop.bound.right > SIZE - 3 ||
        prop.bound.top < 3 ||
        prop.bound.bottom > SIZE - 3
      )
        issues.clippedProps.push(f);
    }
    const consuming =
      (prop.kind === "croissant" &&
        scene.pose.armB <= -2.149 &&
        scene.pose.t < 23) ||
      (prop.kind === "coffee" &&
        scene.pose.ptilt <= -0.3 &&
        scene.pose.t < 29.05) ||
      (prop.kind === "wine" &&
        scene.pose.ptilt <= -0.299 &&
        scene.pose.t <= 45.5);
    const mouthDistance = ["croissant", "coffee", "wine"].includes(prop.kind)
      ? Math.hypot(
          prop.polygon[0].x - scene.mouth.x - 5,
          prop.polygon[0].y - scene.mouth.y - 1,
        )
      : undefined;
    if (consuming && mouthDistance !== undefined && mouthDistance > 2)
      issues.mouthContact.push(f);
    return {
      kind: prop.kind,
      visible,
      mouthDistance,
      behind: prop.behind,
      grounded: prop.grounded,
      distances: distances.map((d) =>
        Number.isFinite(d) ? +d.toFixed(4) : 9999,
      ),
    };
  });
  if (new Set(props.map((p) => p.kind)).size !== props.length)
    issues.duplicates.push(f);
  const png = full.canvas.toBuffer("image/png");
  rows.push({
    frame: f,
    time: f / FPS,
    width: torso.right - torso.left + 1,
    height: torso.bottom - torso.top + 1,
    squash: scene.pose.sq,
    hands: scene.hands.length,
    props,
    earOverlapPixels,
    headWidthRatio: headRatio,
    flagOcclusionPixels,
    eyeAuditUnderFlag: underFlag,
    eyeLightPixels,
    eyeBodyRatios: eyeCheck.bodyRatios,
    sha256: createHash("sha256").update(png).digest("hex"),
  });
  if (!auditOnly)
    await writeFile(join(frames, String(f).padStart(4, "0") + ".png"), png);
  if (f % 200 === 0) console.log("rendered", f, "/", FRAME_COUNT);
}
const sizeChanges = [];
for (let f = 0; f < rows.length; f++) {
  const r = rows[f],
    previous = rows[(f + rows.length - 1) % rows.length];
  const widthPct = (r.width / previous.width - 1) * 100,
    heightPct = (r.height / previous.height - 1) * 100;
  if (Math.max(Math.abs(widthPct), Math.abs(heightPct)) <= 4) continue;
  const authored =
    f > 0 &&
    Math.abs(r.squash - previous.squash) > 1e-6 &&
    SQUASH_WINDOWS.some(
      (window) => window.from <= r.time && window.to >= previous.time,
    );
  sizeChanges.push({
    frame: f,
    previous: previous.frame,
    widthPct,
    heightPct,
    authored,
  });
  if (!authored) issues.size.push(f);
}
const seam = meanDifference(first!, last!);
drawSketchFrame(again.ctx, FRAME_COUNT, "#FFFFFF");
const exactWrap = Buffer.from(first!).equals(Buffer.from(pixels(again)));
const audit = {
  fps: FPS,
  frames: FRAME_COUNT,
  seconds: FRAME_COUNT / FPS,
  outputSize: output,
  colors: COLORS,
  earMinimumOverlapPixels: Math.min(
    ...rows.flatMap((row) => row.earOverlapPixels),
  ),
  headWidthMinimum: Math.min(
    ...rows.flatMap((row) =>
      row.headWidthRatio === undefined ? [] : [row.headWidthRatio],
    ),
  ),
  flagEyeExemption: {
    ...FLAG_FACE_COVER,
    fromSeconds: FLAG_FACE_COVER.first / FPS,
    throughSeconds: FLAG_FACE_COVER.last / FPS,
    appliesOnlyTo: "flag",
  },
  flagOcclusionFrames: rows
    .filter((row) => row.flagOcclusionPixels > 0)
    .map((row) => row.frame),
  handThresholdLogicalPixels: handThreshold,
  eyeLuminanceTolerance: 1,
  eyeBodyThreshold: 0.6,
  eyeBodyMinimum: Math.min(...rows.flatMap((row) => row.eyeBodyRatios)),
  issues,
  sizeChanges,
  seam: {
    ...seam,
    exactWrap,
    bodyWidthDelta: Math.abs(rows[0].width - rows.at(-1)!.width),
    bodyHeightDelta: Math.abs(rows[0].height - rows.at(-1)!.height),
  },
  rows,
};
await writeFile(join(root, "audit.json"), JSON.stringify(audit, null, 2));
await writeFile(
  join(root, "body-dimensions.csv"),
  "frame,time,width,height,squash\n" +
    rows
      .map((r) => [r.frame, r.time, r.width, r.height, r.squash].join(","))
      .join("\n") +
    "\n",
);
await writeFile(
  join(root, "audit-summary.json"),
  JSON.stringify({ ...audit, rows: undefined }, null, 2),
);
console.log(
  JSON.stringify({
    issues: Object.fromEntries(
      Object.entries(issues).map(([k, v]) => [k, v.length]),
    ),
    seam,
    sizeChanges: sizeChanges.length,
  }),
);
if (
  Object.values(issues).some((list) => list.length) ||
  !exactWrap ||
  seam.meanRgb > 1.5
)
  throw new Error("Sketch audit failed; see audit.json for every frame number");
if (auditOnly) process.exit(0);
// Eight 6-second sheets. Labels use nominal quarter-seconds; pictures use that exact quantized frame.
for (let sheet = 0; sheet < 8; sheet++) {
  const canvas = createCanvas(1536, 1024),
    ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, 1536, 1024);
  for (let i = 0; i < 24; i++) {
    const time = sheet * 6 + i * 0.25,
      frame = frameAt(time),
      image = await loadImage(
        join(frames, String(frame).padStart(4, "0") + ".png"),
      );
    const x = (i % 6) * 256,
      y = Math.floor(i / 6) * 256;
    ctx.drawImage(image, x, y, 256, 256);
    ctx.fillStyle = "#B52D29";
    ctx.font = "16px sans-serif";
    ctx.fillText(time.toFixed(2), x + 4, y + 18);
    ctx.fillStyle = "#777";
    ctx.font = "11px sans-serif";
    ctx.fillText("f" + frame, x + 210, y + 16);
    ctx.strokeStyle = "#ddd";
    ctx.strokeRect(x, y, 256, 256);
  }
  await writeFile(
    join(review, "s" + sheet + ".png"),
    canvas.toBuffer("image/png"),
  );
}
const master = await loadImage(
  join(repo, "tmp/v6-home/refs/benjour-9grid-1108.webp"),
);
const comparison = createCanvas(1536, 900),
  g = comparison.getContext("2d");
g.fillStyle = "white";
g.fillRect(0, 0, 1536, 900);
const moments = [4.8, 5.4, 21.76, 16.64, 7.24, 41.96, 0, 26.2, 8.16];
for (let i = 0; i < 9; i++) {
  const x = (i % 3) * 512,
    y = Math.floor(i / 3) * 300,
    cell = master.width / 3,
    frame = frameAt(moments[i]);
  g.drawImage(
    master,
    (i % 3) * cell,
    Math.floor(i / 3) * cell,
    cell,
    cell,
    x,
    y + 24,
    256,
    256,
  );
  g.drawImage(
    await loadImage(join(frames, String(frame).padStart(4, "0") + ".png")),
    x + 256,
    y + 24,
    256,
    256,
  );
  g.fillStyle = "#3D3532";
  g.font = "15px sans-serif";
  g.fillText(String(i + 1).padStart(2, "0") + " MASTER", x + 8, y + 19);
  g.fillText(
    "f" + frame + "  " + (frame / FPS).toFixed(2) + "s",
    x + 264,
    y + 19,
  );
}
await writeFile(
  join(review, "master-comparison.png"),
  comparison.toBuffer("image/png"),
);
// The three canonical poses enlarged to twice the 480px export size.
const enlarged = createCanvas(1920, 3024),
  eg = enlarged.getContext("2d");
eg.fillStyle = "white";
eg.fillRect(0, 0, enlarged.width, enlarged.height);
const details = [
  { name: "Benjour_01_blank.png", time: 4.8 },
  { name: "Benjour_05_hands_on_hips.png", time: 7.24 },
  { name: "Benjour_09_smug.png", time: 8.16 },
];
for (const [i, item] of details.entries()) {
  const frame = frameAt(item.time),
    y = i * 1008;
  eg.drawImage(
    await loadImage(join(repo, "tmp/v6-home/refs/benjour-512", item.name)),
    0,
    y + 48,
    960,
    960,
  );
  eg.drawImage(
    await loadImage(join(frames, String(frame).padStart(4, "0") + ".png")),
    960,
    y + 48,
    960,
    960,
  );
  eg.fillStyle = "#3D3532";
  eg.font = "26px sans-serif";
  eg.fillText(item.name.slice(0, 10) + " MASTER", 20, y + 34);
  eg.fillText(
    "f" + frame + "  " + (frame / FPS).toFixed(2) + "s / 2x",
    980,
    y + 34,
  );
}
await writeFile(
  join(review, "master-comparison-2x.png"),
  enlarged.toBuffer("image/png"),
);
function command(program: string, args: string[]) {
  return new Promise<void>((done, fail) => {
    const process = spawn(program, args, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let error = "";
    process.stderr.on("data", (data: Buffer) => {
      error += data.toString();
    });
    process.on("error", fail);
    process.on("close", (code) =>
      code === 0
        ? done()
        : fail(
            new Error(program + " failed " + code + " " + error.slice(-2500)),
          ),
    );
  });
}
const palette = join(root, "palette.png"),
  raw = join(root, "benjour-raw.gif"),
  gif = join(root, "benjour-story.gif");
await command("/opt/homebrew/bin/ffmpeg", [
  "-v",
  "error",
  "-y",
  "-framerate",
  "25",
  "-i",
  join(frames, "%04d.png"),
  "-vf",
  "palettegen=max_colors=128:reserve_transparent=0:stats_mode=full",
  "-frames:v",
  "1",
  palette,
]);
await command("/opt/homebrew/bin/ffmpeg", [
  "-v",
  "error",
  "-y",
  "-framerate",
  "25",
  "-i",
  join(frames, "%04d.png"),
  "-i",
  palette,
  "-lavfi",
  "paletteuse=dither=none",
  "-frames:v",
  "1200",
  "-loop",
  "0",
  "-final_delay",
  "4",
  raw,
]);
await command("/opt/homebrew/bin/gifsicle", [
  "-O3",
  "--careful",
  raw,
  "-o",
  gif,
]);
// Read the actual GIF block stream, not just a declared encoder duration.
function gifInfo(bytes: Buffer) {
  let offset = 13 + (bytes[10] & 128 ? 3 * (1 << ((bytes[10] & 7) + 1)) : 0),
    count = 0,
    duration = 0;
  const delays: number[] = [];
  const subblocks = () => {
    while (bytes[offset]) offset += bytes[offset] + 1;
    offset++;
  };
  while (offset < bytes.length) {
    const tag = bytes[offset++];
    if (tag === 0x3b) break;
    if (tag === 0x21) {
      const type = bytes[offset++];
      if (type === 0xf9) {
        const length = bytes[offset++];
        duration = bytes.readUInt16LE(offset + 1);
        offset += length + 1;
      } else subblocks();
    } else if (tag === 0x2c) {
      const packed = bytes[offset + 8];
      offset += 9;
      if (packed & 128) offset += 3 * (1 << ((packed & 7) + 1));
      offset++;
      subblocks();
      delays.push(duration);
      count++;
    } else throw new Error("Invalid GIF block " + tag);
  }
  return {
    frames: count,
    delays,
    seconds: delays.reduce((a, b) => a + b, 0) / 100,
  };
}
const info = gifInfo(await readFile(gif));
await writeFile(
  join(root, "gif-manifest.json"),
  JSON.stringify(
    {
      ...info,
      bytes: (await stat(gif)).size,
      paletteColors: 128,
      dither: "none",
      gifsicle: "-O3 --careful",
      frameHashes: rows.map((r) => r.sha256),
    },
    null,
    2,
  ),
);
if (
  info.frames !== 1200 ||
  info.seconds !== 48 ||
  info.delays.some((d) => d !== 4)
)
  throw new Error("GIF timing changed in optimization; see gif-manifest.json");
console.log(
  "GIF",
  info.frames,
  "frames",
  info.seconds,
  "seconds",
  (await stat(gif)).size,
  "bytes",
);
