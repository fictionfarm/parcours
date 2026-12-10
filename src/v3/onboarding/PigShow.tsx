import { useEffect, useRef, useState } from 'react';
import { SpeakerHigh, SpeakerSlash } from '@phosphor-icons/react';
import { drawSketchFrame, frameAt, SIZE } from './pig/sketch';
import { PigAudio } from './pig/music';
import { reducedMotionQuery } from '../shell/appearance';

export const PIG_SOUND_KEY = 'benjour.demo.onboarding.sound';
const STILL_AT = 7.6; // the smug pose, used when motion is reduced
const reducedMotion = () => reducedMotionQuery().matches;
const rememberedMute = () => { try { return localStorage.getItem(PIG_SOUND_KEY) === 'off'; } catch { return false; } };

interface Control { setMuted(muted: boolean): void; dispose(): void }

/**
 * Code-drawn Benjour story. One clock drives picture, effects and music: the performance
 * clock until sound is unlocked by the first click, then the audible AudioContext time.
 */
function startPigStage(canvas: HTMLCanvasElement, options: { muted: boolean; onReduced(r: boolean): void }): Control {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { setMuted() {}, dispose() {} };
  const media = reducedMotionQuery();
  const panel = canvas.closest('.onboarding-dialog') ?? document;
  let muted = options.muted, unlocked = false, foreground = document.visibilityState !== 'hidden' && document.hasFocus();
  let audio: PigAudio | undefined, raf = 0, disposed = false;
  // Clock: story = base + (source - sourceAt).
  let base = 0, useAudio = false, sourceAt = performance.now() / 1000;
  const audible = () => {
    const a = audio!.ctx, ts = a.getOutputTimestamp?.();
    return ts && ts.contextTime !== undefined && ts.performanceTime ? ts.contextTime + (performance.now() - ts.performanceTime) / 1000 : a.currentTime;
  };
  const source = () => (useAudio ? audible() : performance.now() / 1000);
  const now = () => base + (source() - sourceAt);
  const rebase = (toAudio: boolean) => { base = now(); useAudio = toAudio; sourceAt = source(); };

  const resize = () => {
    const dpr = Math.min(3, window.devicePixelRatio || 1), w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    if (canvas.width !== w) { canvas.width = w; canvas.height = w; }
    if (media.matches) paint(STILL_AT);
  };
  const paint = (t: number) => { const k = canvas.width / SIZE; ctx.setTransform(k, 0, 0, k, 0, 0); drawSketchFrame(ctx, frameAt(t)); };

  const sound = () => {
    const wanted = unlocked && !muted && foreground && !media.matches && !disposed;
    if (wanted && !audio) audio = new PigAudio();
    if (!audio) return;
    if (wanted) {
      void audio.ctx.resume().then(() => {
        if (disposed || !(unlocked && !muted && foreground)) return;
        rebase(true); audio!.seek(now()); audio!.setVolume(true);
      });
    } else {
      audio.setVolume(false);
      if (useAudio) rebase(false);
      void audio.ctx.suspend();
    }
  };

  const frame = () => {
    raf = 0;
    if (disposed || media.matches) return;
    const t = now();
    if (useAudio && audio) {
      // Context time that will be heard at story time `story` (t is the audible time now).
      const heard = audible();
      const toCtx = (story: number) => heard + (story - t);
      audio.schedule(t, 0.3, toCtx);
    }
    paint(t);
    raf = requestAnimationFrame(frame);
  };
  const start = () => { if (!raf && !media.matches && !disposed) raf = requestAnimationFrame(frame); };

  const gesture = () => { if (!unlocked) { unlocked = true; sound(); } };
  const focus = () => { foreground = document.visibilityState !== 'hidden' && document.hasFocus(); sound(); };
  const preference = () => { options.onReduced(media.matches); sound(); if (media.matches) { cancelAnimationFrame(raf); raf = 0; paint(STILL_AT); } else start(); };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas); resize();
  panel.addEventListener('pointerdown', gesture);
  window.addEventListener('focus', focus); window.addEventListener('blur', focus);
  document.addEventListener('visibilitychange', focus);
  media.addEventListener('change', preference);
  options.onReduced(media.matches);
  if (media.matches) paint(STILL_AT); else start();

  return {
    setMuted(next) { muted = next; if (!next) unlocked = true; sound(); },
    dispose() {
      disposed = true; cancelAnimationFrame(raf); observer.disconnect();
      panel.removeEventListener('pointerdown', gesture);
      window.removeEventListener('focus', focus); window.removeEventListener('blur', focus);
      document.removeEventListener('visibilitychange', focus);
      media.removeEventListener('change', preference);
      audio?.close(); audio = undefined;
    },
  };
}

export function PigShow() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const control = useRef<Control | undefined>(undefined);
  const [muted, setMuted] = useState(rememberedMute), initialMute = useRef(muted);
  const [reduced, setReduced] = useState(reducedMotion);
  useEffect(() => {
    if (!canvas.current) return;
    const c = startPigStage(canvas.current, { muted: initialMute.current, onReduced: setReduced });
    control.current = c;
    return () => { c.dispose(); control.current = undefined; };
  }, []);
  const label = reduced ? '动画音乐已关闭（减少动态效果）' : muted ? '开启动画音乐' : '静音动画音乐';
  return <div className="pig-show">
    <canvas ref={canvas} className="pig-animation" width={SIZE} height={SIZE} aria-hidden="true" />
    <button className="onboarding-button pig-sound" type="button" aria-label={label} title={label} aria-pressed={!muted && !reduced} disabled={reduced}
      onClick={() => {
        const next = !muted; setMuted(next); control.current?.setMuted(next);
        try { localStorage.setItem(PIG_SOUND_KEY, next ? 'off' : 'on'); } catch { /* In-memory preference still works. */ }
      }}>
      {muted || reduced ? <SpeakerSlash size={16} aria-hidden="true" /> : <SpeakerHigh size={16} aria-hidden="true" />}
    </button>
  </div>;
}
