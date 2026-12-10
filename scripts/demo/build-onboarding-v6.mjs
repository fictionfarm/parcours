import { createCanvas, loadImage, ImageData } from "@napi-rs/canvas";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import {
  bodyBounds,
  components,
  cleanCel,
  footAnchor,
  edgeFragments,
} from "./onboard6Pixels.mjs";
import { animatedWebP } from "./animatedWebp.mjs";
import { tweenSequence } from "./onboard6Tween.mjs";
import {
  SFX_SECONDS,
  SFX_PEAK,
  synthesizeSfx,
} from "../../src/v3/onboarding/pigSfx.ts";
const root = "scripts/demo/assets/onboarding-v5/r6",
  tmp = "tmp/v6-home/v6-frames";
const plan = JSON.parse(await readFile(root + "/generation-plan.json", "utf8"));
const scale = 1.85,
  anchor = { x: 256, y: 450 },
  sourceAnchor = { x: 128, y: 244 };
const outputSize=384, outputRatio=outputSize/512,
  outputAnchor={x:anchor.x*outputRatio,y:anchor.y*outputRatio},
  outputScale=scale*outputRatio;
// Small deterministic steam strokes remain attached to the generated cup rim.
// The original detached haze is removed by component cleanup, never tiled.
function drawSteam(context, frame) {
  const data=context.getImageData(0,0,512,512).data;
  const mask=new Uint8ClampedArray(data.length);
  for(let i=0;i<data.length;i+=4) if(data[i]>215 && data[i+1]>200 && data[i+2]>175 && data[i+3]>200) mask[i+3]=255;
  const cup=components(mask,512,512).result.find(part=>part.area>90 && part.top>180 && part.bottom-part.top>10 && (part.right-part.left)/(part.bottom-part.top)>.85);
  if(!cup) return false;
  const x=(cup.left+cup.right)/2,y=cup.top+2,time=frame/24;
  context.save();context.strokeStyle='#948577';context.lineWidth=2.2;context.lineCap='round';context.globalAlpha=.9;
  for(const offset of [-5,5]) {
    const wave=Math.sin(time*6+offset)*5;
    context.beginPath();context.moveTo(x+offset,y);
    context.bezierCurveTo(x+offset+wave,y-12,x+offset-wave,y-24,x+offset+wave,y-38);
    context.stroke();
  }
  context.restore();return true;
}
const digest = (b) => createHash("sha256").update(b).digest("hex");
for (const dir of ["raw", "flow", "final"])
  await mkdir(tmp + "/" + dir, { recursive: true });
let sourceCount = 0;
const sourceRows = [];
let completedPhases = 0;
for (const [phaseIndex, phase] of plan.phases.entries()) {
  const path = root + "/sheets/" + phase.id + ".png";
  if (!(await readdir(root + "/sheets")).includes(phase.id + ".png")) break;
  const sheet = await loadImage(path);
  if (sheet.width !== 1536 || sheet.height !== 1024)
    throw new Error(
      "Wrong grid " + phase.id + " " + sheet.width + "x" + sheet.height,
    );
  const contact = createCanvas(1536, 1024),
    cx = contact.getContext("2d");
  cx.fillStyle = "#fcfaf6";
  cx.fillRect(0, 0, 1536, 1024);
  for (let i = phase.trimStart ?? 0; i < 24; i++) {
    if(phase.skipCels?.includes(i))continue;
    const c = createCanvas(256, 256),
      x = c.getContext("2d");
    x.drawImage(
      sheet,
      (i % 6) * 256,
      Math.floor(i / 6) * 256,
      256,
      256,
      0,
      0,
      256,
      256,
    );
    const original = x.getImageData(0, 0, 256, 256).data;
    if (
      [
        [1, 1],
        [254, 1],
        [1, 254],
        [254, 254],
      ].every(([px, py]) => original[(py * 256 + px) * 4 + 3] > 32)
    )
      throw new Error("Opaque source backdrop in " + phase.id + " cel " + i);
    const rawBody = bodyBounds(original, 256, 256),
      hits = edgeFragments(original, 256, 256);
    const clean = cleanCel(original, 256, 256);
    x.putImageData(new ImageData(clean.pixels, 256, 256), 0, 0);
    const body = bodyBounds(clean.pixels, 256, 256),
      foot = footAnchor(clean.pixels, 256, 256, body);
    const registered = createCanvas(256, 256),
      rx = registered.getContext("2d");
    // Translation only for foot registration. No per-cel or per-sheet scaling.
    rx.drawImage(c, sourceAnchor.x - foot.x, sourceAnchor.y - foot.y);
    const rawName = String(sourceCount).padStart(6, "0") + ".png";
    await writeFile(tmp + "/raw/" + rawName, registered.toBuffer("image/png"));
    cx.drawImage(registered, (i % 6) * 256, Math.floor(i / 6) * 256);
    sourceRows.push({
      frame: sourceCount,
      phase: phase.id,
      phaseIndex,
      action: phase.action,
      cel: i,
      bodyHeight: body.height,
      rawBodyHeight: rawBody.height,
      foot,
      translation: { x: sourceAnchor.x - foot.x, y: sourceAnchor.y - foot.y },
      leftFragmentsBefore: hits,
      removed: clean.removed,
    });
    sourceCount++;
  }
  completedPhases++;
  await writeFile(
    tmp + "/" + phase.id + "-contact.png",
    contact.toBuffer("image/png"),
  );
}
await writeFile(
  tmp + "/source-audit.json",
  JSON.stringify(
    { scale, anchor, sourceAnchor, sourceCount, frames: sourceRows },
    null,
    2,
  ),
);
console.log("Registered " + sourceCount + " source cels at ONE scale " + scale);
if (process.argv.includes("--prepare")) process.exit(0);
if (completedPhases !== 24)
  throw new Error("Missing source phases: " + completedPhases + "/24");
// Each story owns 144 output frames (6 seconds). Redistribute inbetweens
// inside that story: large squashes/turns need more cels than small eye darts.
const gaps = [];
const breathingHolds = [
  6, 12, 16, 20, 4, 8, 10, 14, 18, 2, 0, 22, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19,
  21,
];
for (let action = 0; action < 8; action++) {
  const actionRows = sourceRows.filter(
    (row) => row.action === plan.phases[action * 3].action,
  );
  const base = actionRows[0].frame;
  const local = actionRows.map((row, i) => {
    const next = sourceRows[(base + i + 1) % sourceCount].bodyHeight;
    return Math.max(
      row.cel === 23 ? 6 : 1,
      Math.ceil(
        Math.abs(next - row.bodyHeight) /
          (0.025 * Math.min(row.bodyHeight, next)),
      ),
    );
  });
  let total = local.reduce((sum, n) => sum + n, 0),
    n = 0;
  if (total > 144)
    throw new Error(
      "Source acting jumps too abruptly in " +
        plan.phases[action * 3].action +
        ": " +
        total +
        " required intervals",
    );
  while (total < 144) {
    const phase = action * 3 + (n % 3),
      priority = breathingHolds[Math.floor(n / 3) % breathingHolds.length];
    const target = actionRows.findIndex(
      (row) => row.phaseIndex === phase && row.cel === priority,
    );
    n++;
    if (target < 0) continue;
    local[target]++;
    total++;
  }
  gaps.push(...local);
}
let concat = "ffconcat version 1.0\n",
  elapsedFrames = 0;
const sourceTimes = [];
for (let i = 0; i < sourceCount + 4; i++) {
  const index = i % sourceCount;
  if (i < sourceCount) {
    sourceTimes.push(elapsedFrames);
    elapsedFrames += gaps[index];
  }
  concat += `file '${process.cwd()}/${tmp}/raw/${String(index).padStart(6, "0")}.png'\noption framerate 24\nduration ${gaps[index] / 24}\n`;
}
await writeFile(tmp + "/timeline.ffconcat", concat);
await writeFile(
  root + "/key-cel-timing.json",
  JSON.stringify({ fps: 24, sourceTimes, gaps }, null, 2),
);
const cueCels = JSON.parse(await readFile(root + "/cue-cels.json", "utf8"));
const cues = cueCels
  .map(({ phase, cel, ...cue }) => {
    const row = sourceRows.find(
      (row) => row.phaseIndex === phase && row.cel >= cel,
    );
    if (!row) throw new Error("Missing cue pose " + phase + ":" + cel);
    return {
      ...cue,
      frame: sourceTimes[row.frame],
      keyCel: { phase: row.phase, cel: row.cel },
    };
  })
  .sort((a, b) => a.frame - b.frame);

if (!process.argv.includes("--reuse-tweens")) {
  const count=await tweenSequence(tmp+"/raw",tmp+"/flow",gaps);
  if(count!==1152)throw new Error("Wrong mesh cel count "+count);
}
const files = (await readdir(tmp + "/flow"))
  .filter((f) => f.endsWith(".png"))
  .sort();
if (files.length !== 1152)
  throw new Error("Wrong interpolated cel count " + files.length);
const frames = [],
  audit = [],
  canvas = createCanvas(512, 512),
  context = canvas.getContext("2d");
for (let i = 0; i < files.length; i++) {
  context.clearRect(0, 0, 512, 512);
  const source = createCanvas(256, 256),
    sx = source.getContext("2d");
  sx.drawImage(await loadImage(tmp + "/flow/" + files[i]), 0, 0);
  const sourcePixels = sx.getImageData(0, 0, 256, 256).data;
  const sourceBody = bodyBounds(sourcePixels, 256, 256),
    movingFoot = footAnchor(sourcePixels, 256, 256, sourceBody,244);
  context.drawImage(
    source,
    anchor.x - movingFoot.x * scale,
    anchor.y - movingFoot.y * scale,
    256 * scale,
    256 * scale,
  );
  const steam=i>=432 && i<576 && drawSteam(context,i);
  const pixels = context.getImageData(0, 0, 512, 512),
    before = edgeFragments(pixels.data, 512, 512);
  const clean = cleanCel(pixels.data, 512, 512);
  context.putImageData(new ImageData(clean.pixels, 512, 512), 0, 0);
  // One uniform export downsample for the entire film, never a per-cel fit.
  const exported=createCanvas(outputSize,outputSize),ex=exported.getContext('2d');
  ex.drawImage(canvas,0,0,outputSize,outputSize);
  const webpCel = exported.toBuffer("image/webp", 78);
  const decoded = createCanvas(outputSize, outputSize),
    dx = decoded.getContext("2d");
  dx.drawImage(await loadImage(webpCel), 0, 0);
  const rendered = dx.getImageData(0, 0, outputSize, outputSize).data;
  const body = bodyBounds(rendered, outputSize, outputSize),
    after = edgeFragments(rendered, outputSize, outputSize);
  audit.push({
    frame: i,
    action: plan.phases[Math.floor(i / 144) * 3].action,
    bodyHeight: body.height,
    bodyTop: body.top,
    bodyBottom: body.bottom,
    headAnchor:body.hat,
    scale:outputScale,
    footAnchor: outputAnchor,
    sourceFoot: movingFoot,
    steam,
    leftFragmentsBefore: before,
    leftFragmentsAfter: after,
    removed: clean.removed.length,
  });
  const png = exported.toBuffer("image/png");
  await writeFile(tmp + "/final/" + String(i).padStart(6, "0") + ".png", png);
  frames.push({ webp: webpCel, hold: 1 });
  if (i === 0) await writeFile(root + "/idle.png", png);
}
const jumps = audit.flatMap((row, index) => {
  const previous = audit[(index + audit.length - 1) % audit.length];
  const percent =
    ((row.bodyHeight - previous.bodyHeight) / previous.bodyHeight) * 100;
  return Math.abs(percent) > 4
    ? [
        {
          frame: index,
          previous: previous.frame,
          percent,
          from: previous.bodyHeight,
          to: row.bodyHeight,
        },
      ]
    : [];
});
const leftHits = audit.filter((r) => r.leftFragmentsAfter.length);
await writeFile(
  root + "/frame-audit.json",
  JSON.stringify(
    {
      bodyHeightDefinition: "beret lower edge to tan torso base; excludes ears, crown and props",
      thresholdPercent: 4,
      leftStripPixels: 24,
      globalScale: outputScale,
      sourceCameraScale:scale,
      uniformOutputRatio:outputRatio,
      anchor:outputAnchor,
      frames: audit,
      jumps,
      leftHits,
      sourceFrames: sourceRows,
    },
    null,
    2,
  ),
);
await writeFile(
  root + "/body-heights.csv",
  "frame,action,body_height,body_top,body_bottom\n" +
    audit
      .map((r) =>
        [r.frame, r.action, r.bodyHeight, r.bodyTop, r.bodyBottom].join(","),
      )
      .join("\n") +
    "\n",
);
if (jumps.length || leftHits.length)
  throw new Error(
    "Unresolved frame audit: " +
      jumps.length +
      " height jumps, " +
      leftHits.length +
      " edge hits",
  );
const webp = animatedWebP(frames, outputSize, 0, 24);
if (webp.length > 20_000_000)
  throw new Error("Animation exceeds 20 MB: " + webp.length);
await writeFile(root + "/loop.webp", webp);
const boundAudit=JSON.parse(await readFile(root+"/frame-audit.json","utf8"));
boundAudit.loopSha256=digest(webp);
await writeFile(root+"/frame-audit.json",JSON.stringify(boundAudit,null,2));
const soundRows = [],
  sampleRate = 48000,
  mix = new Float32Array(48 * sampleRate);
await mkdir("scripts/demo/assets/onboarding-v5/sfx", { recursive: true });
for (const [name, seconds] of Object.entries(SFX_SECONDS)) {
  const samples = synthesizeSfx(name, sampleRate);
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write("RIFF");
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++)
    buffer.writeInt16LE(Math.round(samples[i] * 32767), 44 + i * 2);
  await writeFile(
    "scripts/demo/assets/onboarding-v5/sfx/" + name + ".wav",
    buffer,
  );
  soundRows.push({
    name,
    seconds,
    peak,
    dbfs: 20 * Math.log10(peak),
    bytes: buffer.length,
  });
  for (const cue of cues.filter((c) => c.sound === name))
    for (let i = 0; i < samples.length; i++)
      mix[(Math.round((cue.frame * sampleRate) / 24) + i) % mix.length] +=
        samples[i];
}
let mixPeak = 0;
for (const value of mix) mixPeak = Math.max(mixPeak, Math.abs(value));
const masterGain = Math.min(1, SFX_PEAK / mixPeak);
await writeFile(
  root + "/sfx-manifest.json",
  JSON.stringify(
    {
      sampleRate,
      masterGain,
      mixedPeak: mixPeak * masterGain,
      sounds: soundRows,
      cues,
    },
    null,
    2,
  ),
);
const actions = [...new Set(plan.phases.map((p) => p.action))];
await writeFile(
  root + "/manifest.json",
  JSON.stringify(
    {
      fps: 24,
      keyCelTiming: "variable, no repeated output holds",
      frameSize: outputSize,
      frames: 1152,
      seconds: 48,
      sourceCels: sourceCount,
      producedCels: 576,
    interpolation: "single-source triangular mesh; no crossfade, fixed final camera scale",
      phaseTimings: plan.phases.map((p, i) => {
        const rows = sourceRows.filter((row) => row.phaseIndex === i);
        return {
          id: p.id,
          startFrame: sourceTimes[rows[0].frame],
          frames: rows.reduce((a, row) => a + gaps[row.frame], 0),
        };
      }),
      globalScale: outputScale,
      footAnchor: outputAnchor,
      encoding:{sourceCanvas:512,outputSize,quality:78,uniformRatio:outputRatio},
      loop: { file: "loop.webp", bytes: webp.length, sha256: digest(webp) },
      segments: actions.map((action, i) => ({
        action,
        startFrame: i * 144,
        frames: 144,
        seconds: 6,
        directions: plan.phases
          .filter((p) => p.action === action)
          .map((p) => p.direction),
      })),
      sound: { masterGain, cues },
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    frames: frames.length,
    seconds: 48,
    bytes: webp.length,
    heightJumps: jumps.length,
    leftHits: leftHits.length,
    sounds: soundRows.length,
    cues: cues.length,
  }),
);
