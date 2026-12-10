// @vitest-environment node
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { CelCache, CelClock, readCelFile, standaloneCel } from "./pigFrames";
import { SFX_PEAK, SFX_SECONDS, synthesizeSfx } from "./pigSfx";

// The retired pig prototype's source assets stay out of the repository (scripts/demo/assets),
// so the tests that read them run only on a machine that still has them.
const local = it.skipIf(!existsSync("scripts/demo/assets/onboarding-v5/loop.webp"));

it("advances 24 painted cels per second and holds instead of skipping an unloaded cel", () => {
  const clock = new CelClock(1152, 24);
  clock.advance(0, true);
  for (let i = 1; i <= 120; i++) clock.advance((i * 1000) / 120, true);
  expect(clock.frame).toBe(24);
  const held = clock.frame;
  clock.advance(1400, false);
  expect(clock.frame).toBe(held);
  clock.advance(1410, true);
  expect(clock.frame).toBe(held + 1);
  // A late callback cannot skip a cue between the previous and next painting.
  clock.advance(2000, true);
  expect(clock.frame).toBe(held + 2);
});

it("loops without replaying a cue for a held frame", () => {
  const clock = new CelClock(4, 24),
    cueFrames: number[] = [];
  let previous = -1;
  for (let i = 0; i <= 48; i++) {
    const frame = clock.advance((i * 1000) / 120, true);
    if (frame !== previous && frame === 2) cueFrames.push(frame);
    previous = frame;
  }
  expect(cueFrames).toEqual([2, 2]);
});

local("extracts a self-contained alpha cel without wrapping or accumulated blending", async () => {
  const buffer = readFileSync("scripts/demo/assets/onboarding-v5/loop.webp");
  const file = readCelFile(
    buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ),
  );
  const bytes = standaloneCel(file, 10);
  const image = await loadImage(Buffer.from(bytes));
  expect([image.width, image.height]).toEqual([512, 512]);
  const canvas = createCanvas(512, 512),
    context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  expect(context.getImageData(0, 0, 1, 1).data[3]).toBe(0);
  expect(() => standaloneCel(file, -1)).toThrow();
  expect(() => readCelFile(new ArrayBuffer(30))).toThrow();
});

local("prefetches without returning pending images and closes decoded cels on disposal", async () => {
  const buffer = readFileSync("scripts/demo/assets/onboarding-v5/loop.webp");
  const file = readCelFile(
    buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ),
  );
  let closed = 0;
  const cache = new CelCache(file, () =>
    Promise.resolve({
      close: () => {
        closed++;
      },
    } as ImageBitmap),
  );
  cache.prefetch(0);
  expect(cache.get(0)).toBeUndefined();
  await Promise.resolve();
  await Promise.resolve();
  expect(cache.get(0)).toBeDefined();
  cache.dispose();
  expect(closed).toBe(4);
});

describe("original synthesised Foley", () => {
  for (const kind of Object.keys(SFX_SECONDS) as (keyof typeof SFX_SECONDS)[]) {
    it(`${kind} is deterministic, short, quiet and has click-free endpoints`, () => {
      const samples = synthesizeSfx(kind, 48000);
      expect(samples).toEqual(synthesizeSfx(kind, 48000));
      expect(samples.length / 48000).toBeLessThanOrEqual(0.6);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
      expect(samples.every(Number.isFinite)).toBe(true);
      expect(peak).toBeCloseTo(SFX_PEAK, 5);
      expect(Math.abs(samples[0])).toBe(0);
      expect(samples.at(-1)).toBe(0);
    });
  }
});
