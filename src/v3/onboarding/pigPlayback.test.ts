import { afterEach, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { PigSound } from "./pigSfx";
import { startPigPlayback } from "./pigPlayback";

// The retired pig prototype's source assets stay out of the repository (scripts/demo/assets),
// so the tests that read them run only on a machine that still has them.
const local = it.skipIf(!existsSync("scripts/demo/assets/onboarding-v5/loop.webp"));

const started = vi.fn(),
  stopped = vi.fn(),
  closed = vi.fn();
class AudioMock {
  state = "suspended";
  sampleRate = 48000;
  destination = {};
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
  close() {
    this.state = "closed";
    closed();
    return Promise.resolve();
  }
  createBuffer() {
    return { copyToChannel: () => {} };
  }
  createGain() {
    return { gain: { value: 1 }, connect: () => {}, disconnect: () => {} };
  }
  createBufferSource() {
    return {
      buffer: null,
      onended: null,
      start: started,
      stop: stopped,
      disconnect: () => {},
      connect: (target: unknown) => target,
    };
  }
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  document.body.innerHTML = "";
  delete document.documentElement.dataset.demoFlow;
});

it("cannot make sound before the first gesture, or while muted, unfocused, or disposed", async () => {
  vi.stubGlobal("AudioContext", AudioMock);
  const sound = new PigSound(1);
  sound.setQuiet(false);
  sound.play("pop");
  expect(started).not.toHaveBeenCalled();
  await sound.gesture();
  sound.play("pop");
  expect(started).toHaveBeenCalledTimes(1);
  sound.setQuiet(true);
  sound.play("pop");
  expect(stopped).toHaveBeenCalledTimes(1);
  sound.setQuiet(false);
  sound.setForeground(false);
  sound.play("pop");
  expect(started).toHaveBeenCalledTimes(1);
  sound.setForeground(true);
  sound.play("pop");
  expect(started).toHaveBeenCalledTimes(2);
  sound.dispose();
  sound.play("pop");
  expect(started).toHaveBeenCalledTimes(2);
  expect(closed).toHaveBeenCalledOnce();
});

local("drives sound only from newly painted cue frames and stops on blur/reduced motion/exit", async () => {
  vi.stubGlobal("AudioContext", AudioMock);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const media = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal("matchMedia", () => media);
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0,
    time = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (number: number) =>
    frames.delete(number),
  );
  const drawn = vi.fn(),
    ready = vi.fn(),
    reduced = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    clearRect: () => {},
    drawImage: drawn,
  } as unknown as CanvasRenderingContext2D);
  const buffer = readFileSync("scripts/demo/assets/onboarding-v5/loop.webp");
  const fetcher = vi.fn(() =>
    Promise.resolve({
      ok: true,
      arrayBuffer: () =>
        Promise.resolve(
          buffer.buffer.slice(
            buffer.byteOffset,
            buffer.byteOffset + buffer.byteLength,
          ),
        ),
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("createImageBitmap", () =>
    Promise.resolve({ close: () => {} }),
  );
  document.body.innerHTML =
    '<div class="onboarding-dialog"><canvas width="512" height="512"></canvas></div>';
  document.documentElement.dataset.demoFlow = "onboarding";
  const canvas = document.querySelector("canvas")!;
  const control = startPigPlayback(canvas, {
    url: "/local-cels.webp",
    fps: 24,
    frames: 530,
    muted: false,
    gain: 1,
    cues: [
      { frame: 2, sound: "pop", action: "blink" },
      { frame: 12, sound: "step", action: "step" },
      { frame: 24, sound: "pop", action: "exit guard" },
    ],
    onReady: ready,
    onReduced: reduced,
  });
  expect(fetcher).not.toHaveBeenCalled();
  canvas.click();
  await Promise.resolve();
  expect(started).not.toHaveBeenCalled();
  media.matches = false;
  media.dispatchEvent(new Event("change"));
  for (let step = 0; step < 8; step++) await Promise.resolve();
  canvas.click();
  await Promise.resolve();
  const advance = async (count: number) => {
    for (let tick = 0; tick < count; tick++) {
      await Promise.resolve();
      time += 1000 / 60;
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(time));
      await Promise.resolve();
      await Promise.resolve();
    }
  };
  await advance(25);
  expect(drawn).toHaveBeenCalled();
  expect(ready).toHaveBeenCalledWith(true);
  expect(started).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event("blur"));
  await advance(20);
  expect(started).toHaveBeenCalledTimes(1);
  expect(stopped).toHaveBeenCalled();
  window.dispatchEvent(new Event("focus"));
  document.documentElement.dataset.demoFlow = "transition";
  await Promise.resolve();
  await advance(30);
  expect(started).toHaveBeenCalledTimes(1);
  media.matches = true;
  media.dispatchEvent(new Event("change"));
  expect(ready).toHaveBeenLastCalledWith(false);
  expect(reduced).toHaveBeenLastCalledWith(true);
  expect(frames.size).toBe(0);
  control.dispose();
  expect(closed).toHaveBeenCalledOnce();
});
