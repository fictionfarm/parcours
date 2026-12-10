import { CelCache, CelClock, readCelFile } from "./pigFrames";
import { PigSound, type PigCue } from "./pigSfx";
import { reducedMotionQuery } from "../shell/appearance";

export interface PigPlaybackOptions {
  url: string;
  frames: number;
  fps: number;
  muted: boolean;
  gain: number;
  cues: PigCue[];
  onReady: (ready: boolean) => void;
  onReduced: (reduced: boolean) => void;
  onFrame?: (frame: number) => void;
}
/** One painted-frame clock owns both the cel and its sound cue. */
export function startPigPlayback(
  canvas: HTMLCanvasElement,
  options: PigPlaybackOptions,
) {
  const sound = new PigSound(options.gain),
    abort = new AbortController();
  const reduced = reducedMotionQuery();
  const panel = canvas.closest(".onboarding-dialog");
  const clock = new CelClock(options.frames, options.fps);
  const cues = new Map<number, PigCue[]>();
  for (const cue of options.cues)
    cues.set(cue.frame, [...(cues.get(cue.frame) ?? []), cue]);
  let cache: CelCache | undefined,
    frameRequest = 0,
    lastPaint = -1,
    disposed = false,
    loading = false;
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = canvas.getContext("2d");
  } catch {
    /* The idle picture remains available. */
  }
  sound.setQuiet(options.muted);
  const foreground = () => {
    const phase = document.documentElement.dataset.demoFlow;
    sound.setForeground(
      !reduced.matches &&
        document.visibilityState !== "hidden" &&
        document.hasFocus() &&
        phase !== "transition" &&
        phase !== "app",
    );
  };
  const paint = (now: number) => {
    frameRequest = 0;
    if (disposed || reduced.matches || !cache || !context) return;
    cache.prefetch(clock.frame);
    const next = (clock.frame + 1) % options.frames;
    const frame =
      lastPaint < 0 ? 0 : clock.advance(now, Boolean(cache.get(next)));
    const image = cache.get(frame);
    if (image && frame !== lastPaint) {
      // Each cel replaces the viewport. No repeat/background-position/modulo pixels.
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const cue of cues.get(frame) ?? []) sound.play(cue.sound);
      options.onFrame?.(frame);
      if (lastPaint < 0) {
        clock.advance(now, false);
        options.onReady(true);
      }
      lastPaint = frame;
    }
    frameRequest = window.requestAnimationFrame(paint);
  };
  const begin = () => {
    if (!disposed && !reduced.matches && cache && context && !frameRequest)
      frameRequest = window.requestAnimationFrame(paint);
  };
  const load = async () => {
    if (disposed || reduced.matches || loading || cache || !context) {
      begin();
      return;
    }
    loading = true;
    try {
      const response = await fetch(options.url, { signal: abort.signal });
      if (!response.ok) throw new Error("Animation unavailable");
      const file = readCelFile(await response.arrayBuffer());
      if (disposed) return;
      if (file.slices.length !== options.frames || file.size !== canvas.width)
        throw new Error("Animation manifest mismatch");
      cache = new CelCache(file);
      cache.prefetch(0);
      begin();
    } catch {
      /* Keep the last complete painting or the idle picture; never blank it. */
    } finally {
      loading = false;
    }
  };
  const gesture = () => {
    if (!reduced.matches) {
      foreground();
      void sound.gesture();
    }
  };
  const preference = () => {
    window.cancelAnimationFrame(frameRequest);
    frameRequest = 0;
    clock.reset();
    lastPaint = -1;
    sound.stop();
    foreground();
    options.onReady(false);
    options.onReduced(reduced.matches);
    if (!reduced.matches) void load();
  };
  const blur = () => sound.setForeground(false);
  const flow = new MutationObserver(foreground);
  flow.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-demo-flow"],
  });
  reduced.addEventListener("change", preference);
  panel?.addEventListener("click", gesture);
  window.addEventListener("blur", blur);
  window.addEventListener("focus", foreground);
  document.addEventListener("visibilitychange", foreground);
  foreground();
  void load();
  return {
    setMuted(muted: boolean) {
      sound.setQuiet(muted);
    },
    dispose() {
      disposed = true;
      abort.abort();
      flow.disconnect();
      window.cancelAnimationFrame(frameRequest);
      reduced.removeEventListener("change", preference);
      panel?.removeEventListener("click", gesture);
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", foreground);
      document.removeEventListener("visibilitychange", foreground);
      cache?.dispose();
      sound.dispose();
    },
  };
}
