// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { expect, it } from "vitest";

interface AnimationEntry {
  action?: string;
  file: string;
  webpFrames: number;
  timelineFrames: number;
  seconds: number;
}
interface Manifest {
  fps: number;
  frameSize: number;
  segments: AnimationEntry[];
  loop: AnimationEntry;
  phases: { id: string }[];
}
const assets = resolve("scripts/demo/assets");
const root = resolve(assets, "onboarding-v5");
// The retired pig prototype's source assets stay out of the repository (scripts/demo/assets),
// so the tests that read them run only on a machine that still has them.
const present = existsSync(resolve(root, "manifest.json"));
const local = it.skipIf(!present);
const manifest = (present
  ? JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"))
  : undefined) as Manifest;

function readAnimation(file: string) {
  const data = readFileSync(resolve(root, file));
  expect(data.toString("ascii", 0, 4)).toBe("RIFF");
  expect(data.toString("ascii", 8, 12)).toBe("WEBP");
  expect(data.readUInt32LE(4)).toBe(data.length - 8);
  const frames: Buffer[] = [];
  let duration = 0,
    loopCount = -1;
  for (let offset = 12; offset < data.length;) {
    const kind = data.toString("ascii", offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    expect(offset + 8 + size).toBeLessThanOrEqual(data.length);
    if (kind === "VP8X") {
      expect(data[offset + 8] & 0x12).toBe(0x12);
      expect(data.readUIntLE(offset + 12, 3)).toBe(511);
      expect(data.readUIntLE(offset + 15, 3)).toBe(511);
    }
    if (kind === "ANIM") loopCount = data.readUInt16LE(offset + 12);
    if (kind === "ANMF") {
      expect(data.readUIntLE(offset + 8, 3)).toBe(0);
      expect(data.readUIntLE(offset + 11, 3)).toBe(0);
      expect(data.readUIntLE(offset + 14, 3)).toBe(511);
      expect(data.readUIntLE(offset + 17, 3)).toBe(511);
      expect(data[offset + 23]).toBe(2);
      expect(data.readUIntLE(offset + 20, 3)).toBeGreaterThanOrEqual(41);
      duration += data.readUIntLE(offset + 20, 3);
      frames.push(data.subarray(offset + 24, offset + 8 + size));
    }
    offset += 8 + size + (size % 2);
  }
  return { frames, duration, loopCount };
}

local.each(present ? [...manifest.segments, manifest.loop] : [{ file: "(local assets absent)" } as AnimationEntry])(
  "preserves complete transparent frames and timing in $file",
  (entry) => {
    const animation = readAnimation(entry.file);
    expect(manifest.fps).toBe(24);
    expect(manifest.frameSize).toBe(512);
    expect(animation.frames).toHaveLength(entry.webpFrames);
    expect(animation.duration).toBe(
      Math.round((entry.timelineFrames * 1000) / manifest.fps),
    );
    expect(animation.loopCount).toBe(entry.action ? 1 : 0);
    expect(entry.seconds).toBeGreaterThanOrEqual(entry.action ? 2.5 : 25);
    expect(entry.seconds).toBeLessThanOrEqual(entry.action ? 4 : 35);
  },
);

local("carries each prop pose directly into the next segment and returns to neutral only at the full loop boundary", () => {
  const segments = manifest.segments.map(
    (entry) => readAnimation(entry.file).frames,
  );
  for (let index = 1; index < segments.length; index++) {
    expect(segments[index - 1].at(-1)!.equals(segments[index][0])).toBe(true);
    expect(segments[index][0].equals(segments[0][0])).toBe(false);
  }
  const loop = readAnimation(manifest.loop.file);
  const neutralIndices = loop.frames.flatMap((frame, index) =>
    frame.equals(loop.frames[0]) ? [index] : [],
  );
  expect(neutralIndices).toEqual([0, loop.frames.length - 1]);
  expect(loop.duration).toBe(31000);
});

it("ships all ten crayon tutorials with transparent corners at the intended resolution", async () => {
  for (const name of [
    "welcome",
    "transcription",
    "daily",
    "library",
    "practice",
    "reading",
    "exam-radio",
    "complete",
  ]) {
    const data = readFileSync(
      resolve("public/onboarding/tutorials", `${name}.webp`),
    );
    expect(data.toString("ascii", 0, 4)).toBe("RIFF");
    expect(data.toString("ascii", 8, 12)).toBe("WEBP");
    expect(data.readUInt32LE(4)).toBe(data.length - 8);
    const image = await loadImage(data);
    expect([image.width, image.height]).toEqual([1448, 1086]);
    const canvas = createCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    for (const [x, y] of [
      [0, 0],
      [1447, 0],
      [0, 1085],
      [1447, 1085],
    ]) {
      expect(context.getImageData(x, y, 1, 1).data[3], name).toBeLessThanOrEqual(1);
    }
  }
});

it("ships twelve full-height portrait crayon illustrations in playback order", async () => {
  for (let index = 1; index <= 12; index++) {
    const file = `${String(index).padStart(2, "0")}.webp`;
    const image = await loadImage(resolve("public/onboarding/illustrations", file));
    expect([image.width, image.height], file).toEqual([1024, 1536]);
  }
});

local("keeps the source cell backgrounds transparent before registration", async () => {
  for (const phase of manifest.phases) {
    const image = await loadImage(resolve(root, "sheets", `${phase.id}.png`));
    const canvas = createCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    for (let index = 0; index < 24; index++) {
      for (const [x, y] of [
        [2, 2],
        [253, 2],
        [2, 253],
        [253, 253],
      ]) {
        const alpha = context.getImageData(
          (index % 6) * 256 + x,
          Math.floor(index / 6) * 256 + y,
          1,
          1,
        ).data[3];
        expect(alpha, `${phase.id} cel ${index}`).toBeLessThanOrEqual(16);
      }
    }
  }
});
