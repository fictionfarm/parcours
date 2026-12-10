// Render complete ImageGen cels along a continuous chain of carried poses.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { animatedWebP } from "./animatedWebp.mjs";

const root = resolve("scripts/demo/assets/onboarding-v5");
const temporary = resolve("tmp/v6-home/v5-frames");
const plan = JSON.parse(await readFile(root + "/generation-plan.json", "utf8"));
const { frameSize, fps, columns, rows } = plan;
const groups = new Map();
const phaseMetadata = [];
const digest = (buffer) => createHash("sha256").update(buffer).digest("hex");

function bounds(canvas) {
  const pixels = canvas
    .getContext("2d")
    .getImageData(0, 0, canvas.width, canvas.height).data;
  let left = canvas.width,
    top = canvas.height,
    right = -1,
    bottom = -1;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (pixels[(y * canvas.width + x) * 4 + 3] < 230) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (right <= left || bottom <= top) throw new Error("Missing character");
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

function canvasWith(image) {
  const canvas = createCanvas(frameSize, frameSize);
  canvas.getContext("2d").drawImage(image, 0, 0, frameSize, frameSize);
  return canvas;
}

function cel(sheet, index) {
  const canvas = createCanvas(frameSize, frameSize);
  canvas
    .getContext("2d")
    .drawImage(
      sheet,
      ((index % columns) * sheet.width) / columns,
      (Math.floor(index / columns) * sheet.height) / rows,
      sheet.width / columns,
      sheet.height / rows,
      0,
      0,
      frameSize,
      frameSize,
    );
  return canvas;
}

function alignment(source, target) {
  const scaleX = target.width / source.width;
  const scaleY = target.height / source.height;
  return {
    scaleX,
    scaleY,
    x: target.left - source.left * scaleX,
    y: target.top - source.top * scaleY,
  };
}

function mergeHolds(frames) {
  const result = [];
  for (const frame of frames) {
    const previous = result.at(-1);
    if (previous?.webp.equals(frame.webp)) previous.hold += frame.hold;
    else result.push({ ...frame });
  }
  return result;
}

function holdFor(index, segment) {
  if (segment === "return") {
    if (index === 20) return 5;
    return [3, 6, 9, 12, 15, 17, 19, 21].includes(index) ? 2 : 1;
  }
  if (index === 20) return 4;
  return [4, 8, 12, 16, 21].includes(index) ? 2 : 1;
}

await mkdir(root + "/clips", { recursive: true });
await mkdir(temporary, { recursive: true });
const neutralInput = canvasWith(await loadImage(root + "/anchors/00.png"));
const neutralBounds = bounds(neutralInput);
const scale = 400 / neutralBounds.height;
const offsetX = 256 - (neutralBounds.left + neutralBounds.width / 2) * scale;
const offsetY = 450 - (neutralBounds.top + neutralBounds.height) * scale;
const anchors = new Map();
for (let index = 0; index < 24; index++) {
  const image = await loadImage(
    root + `/anchors/${String(index).padStart(2, "0")}.png`,
  );
  const canvas = createCanvas(frameSize, frameSize);
  canvas
    .getContext("2d")
    .drawImage(image, offsetX, offsetY, frameSize * scale, frameSize * scale);
  anchors.set(index, canvas);
}
await writeFile(root + "/idle.png", anchors.get(0).toBuffer("image/png"));

let previousEnd = plan.phases[0].start;
for (const phase of plan.phases) {
  if (phase.start !== previousEnd)
    throw new Error(`Broken pose chain at ${phase.id}`);
  previousEnd = phase.end;
  const source = await readFile(root + `/sheets/${phase.id}.png`);
  const sheet = await loadImage(source);
  if (sheet.width !== 1536 || sheet.height !== 1024)
    throw new Error(`Wrong 6 by 4 sheet dimensions for ${phase.id}`);
  const start = anchors.get(phase.start),
    end = anchors.get(phase.end);
  const startAlignment = alignment(bounds(cel(sheet, 0)), bounds(start));
  const endAlignment = alignment(bounds(cel(sheet, 23)), bounds(end));
  const contact = createCanvas(1536, 1024),
    context = contact.getContext("2d");
  context.fillStyle = "#fcfaf6";
  context.fillRect(0, 0, contact.width, contact.height);
  const frames = [];
  for (let index = 0; index < 24; index++) {
    const sourceCel = cel(sheet, index);
    const sourceContext = sourceCel.getContext("2d");
    for (const [x, y] of [
      [4, 4],
      [507, 4],
      [4, 507],
      [507, 507],
    ]) {
      if (sourceContext.getImageData(x, y, 1, 1).data[3] > 16) {
        throw new Error(
          `Nontransparent source background in ${phase.id} cel ${index}`,
        );
      }
    }
    let canvas = index === 0 ? start : index === 23 ? end : undefined;
    if (!canvas) {
      // Remove only whole-cel registration drift. All acting is in the source drawings.
      const progress = index / 23;
      const transform = Object.fromEntries(
        Object.keys(startAlignment).map((key) => [
          key,
          startAlignment[key] +
            (endAlignment[key] - startAlignment[key]) * progress,
        ]),
      );
      canvas = createCanvas(frameSize, frameSize);
      canvas
        .getContext("2d")
        .drawImage(
          sourceCel,
          transform.x,
          transform.y,
          frameSize * transform.scaleX,
          frameSize * transform.scaleY,
        );
    }
    context.drawImage(
      canvas,
      (index % 6) * 256,
      Math.floor(index / 6) * 256,
      256,
      256,
    );
    const hold = holdFor(index, phase.segment);
    frames.push({ webp: canvas.toBuffer("image/webp", 82), hold });
    await writeFile(
      `${temporary}/${phase.id}-${String(index).padStart(2, "0")}.png`,
      canvas.toBuffer("image/png"),
    );
  }
  if (
    frames.reduce((sum, frame) => sum + frame.hold, 0) !== phase.timelineFrames
  )
    throw new Error("Incorrect phase timing");
  const group = groups.get(phase.segment) ?? [];
  group.push(...frames);
  groups.set(phase.segment, group);
  phaseMetadata.push({
    id: phase.id,
    start: phase.start,
    end: phase.end,
    sourceCels: 24,
    timelineFrames: phase.timelineFrames,
    sourceSha256: digest(source),
  });
  await writeFile(
    `${temporary}/${phase.id}-contact.png`,
    contact.toBuffer("image/png"),
  );
}
if (previousEnd !== plan.phases[0].start)
  throw new Error("Broken final loop boundary");

const segments = [];
for (const [name, frames] of groups) {
  const merged = mergeHolds(frames);
  const buffer = animatedWebP(merged, frameSize, 1, fps);
  await writeFile(root + `/clips/${name}.webp`, buffer);
  const timelineFrames = frames.reduce((sum, frame) => sum + frame.hold, 0);
  segments.push({
    action: name,
    file: `clips/${name}.webp`,
    sourceCels: frames.length,
    webpFrames: merged.length,
    timelineFrames,
    seconds: timelineFrames / fps,
    bytes: buffer.length,
    firstFrameSha256: digest(merged[0].webp),
    lastFrameSha256: digest(merged.at(-1).webp),
  });
}
const loopFrames = mergeHolds([...groups.values()].flat());
const loop = animatedWebP(loopFrames, frameSize, 0, fps);
await writeFile(root + "/loop.webp", loop);
const timelineFrames = loopFrames.reduce((sum, frame) => sum + frame.hold, 0);
const tutorials = [];
for (const name of [
  "welcome",
  "ai",
  "speech",
  "transcription",
  "daily",
  "library",
  "practice",
  "reading",
  "exam-radio",
  "complete",
]) {
  const source = `scripts/demo/assets/tutorials-v5/${name}.png`;
  const image = await loadImage(resolve(source)),
    canvas = createCanvas(960, 720);
  canvas.getContext("2d").drawImage(image, 0, 0, 960, 720);
  const buffer = canvas.toBuffer("image/webp", 90);
  const file = source.replace(".png", ".webp");
  await writeFile(resolve(file), buffer);
  tutorials.push({ file, width: 960, height: 720, bytes: buffer.length });
}
const manifest = {
  fps,
  frameSize,
  phases: phaseMetadata,
  segments,
  tutorials,
  loop: {
    file: "loop.webp",
    webpFrames: loopFrames.length,
    timelineFrames,
    seconds: timelineFrames / fps,
    bytes: loop.length,
  },
  join: "Adjacent phases share their carried prop pose. Matching boundary cels merge into one hold. Only the whole loop returns to neutral.",
};
await writeFile(
  root + "/manifest.json",
  JSON.stringify(manifest, null, 2) + "\n",
);
console.log(JSON.stringify(manifest, null, 2));
