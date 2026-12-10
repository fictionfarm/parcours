/** Original, deterministic Foley; no recorded or third-party audio is used. */
export const SFX_SECONDS = {
  rustle: 0.24,
  crunch: 0.18,
  blow: 0.34,
  sip: 0.28,
  clink: 0.42,
  flag: 0.32,
  page: 0.24,
  step: 0.12,
  pop: 0.09,
  squeak: 0.22,
  yawn: 0.5,
} as const;
export type PigSfx = keyof typeof SFX_SECONDS;
export interface PigCue {
  frame: number;
  sound: PigSfx;
  action: string;
}
export const SFX_PEAK = 10 ** (-18 / 20);
export function synthesizeSfx(kind: PigSfx, sampleRate: number): Float32Array {
  const seconds = SFX_SECONDS[kind],
    samples = new Float32Array(Math.ceil(seconds * sampleRate));
  let seed = 0x51f15e,
    low = 0,
    phase = 0,
    peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const time = i / sampleRate,
      unit = time / seconds;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = (seed / 0x100000000) * 2 - 1;
    low += 0.17 * (noise - low);
    let value = 0;
    switch (kind) {
      case "rustle":
        value =
          (noise - low) * (0.28 + 0.72 * Math.sin(unit * Math.PI * 3) ** 2);
        break;
      case "crunch":
        value =
          noise *
          (Math.exp(-unit * 25) +
            0.65 * Math.exp(-Math.abs(unit - 0.3) * 35) +
            0.4 * Math.exp(-Math.abs(unit - 0.6) * 45));
        break;
      case "blow":
        value = low * Math.sin(unit * Math.PI);
        break;
      case "sip":
        phase +=
          ((420 + 160 * Math.sin(unit * Math.PI * 2)) * 2 * Math.PI) /
          sampleRate;
        value = Math.sin(phase) * 0.3 + low * 0.9;
        break;
      case "clink":
        value =
          (Math.sin(time * 1540 * Math.PI * 2) +
            0.45 * Math.sin(time * 2391 * Math.PI * 2) +
            0.2 * Math.sin(time * 3587 * Math.PI * 2)) *
          Math.exp(-unit * 5);
        break;
      case "flag":
        value = low * (0.2 + 0.8 * Math.sin(unit * Math.PI * 3) ** 2);
        break;
      case "page":
        value =
          (noise - low) *
          Math.sin(unit * Math.PI) ** 2 *
          (0.4 + 0.6 * Math.sin(unit * Math.PI * 7) ** 2);
        break;
      case "step":
        phase += ((110 - unit * 60) * 2 * Math.PI) / sampleRate;
        value = (Math.sin(phase) + 0.2 * low) * Math.exp(-unit * 7);
        break;
      case "pop":
        phase += ((960 - 700 * unit) * 2 * Math.PI) / sampleRate;
        value = Math.sin(phase) * Math.exp(-unit * 5);
        break;
      case "squeak":
        phase +=
          ((650 + 350 * Math.sin(unit * Math.PI)) * 2 * Math.PI) / sampleRate;
        value = Math.sin(phase) + 0.18 * Math.sin(phase * 2);
        break;
      case "yawn":
        phase += ((210 - unit * 60) * 2 * Math.PI) / sampleRate;
        value = Math.sin(phase) + 0.25 * Math.sin(phase * 3) + 0.1 * low;
        break;
    }
    const envelope =
      Math.min(1, time / 0.008) * Math.min(1, (seconds - time) / 0.03);
    samples[i] = value * Math.max(0, envelope);
    peak = Math.max(peak, Math.abs(samples[i]));
  }
  if (peak)
    for (let i = 0; i < samples.length; i++) samples[i] *= SFX_PEAK / peak;
  samples[samples.length - 1] = 0;
  return samples;
}

export class PigSound {
  private context?: AudioContext;
  private active = new Set<AudioBufferSourceNode>();
  private buffers = new Map<PigSfx, AudioBuffer>();
  private unlocked = false;
  private closed = false;
  private quiet = true;
  private foreground = true;
  private gain: number;
  constructor(gain = 0.7) {
    this.gain = gain;
  }
  async gesture() {
    if (this.closed) return;
    const Audio =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Audio) return;
    try {
      this.context ??= new Audio();
      await this.context.resume();
      if (!this.closed) {
        // Prime buffers during the gesture, never during a painted-frame callback.
        for(const kind of Object.keys(SFX_SECONDS) as PigSfx[]) this.prepare(kind);
        this.unlocked = this.context.state === "running";
      }
    } catch {
      this.unlocked = false;
    }
  }
  private prepare(kind: PigSfx) {
    const context=this.context;
    if(!context||this.buffers.has(kind))return;
    const samples=synthesizeSfx(kind,context.sampleRate), buffer=context.createBuffer(1,samples.length,context.sampleRate);
    buffer.copyToChannel(new Float32Array(samples),0);this.buffers.set(kind,buffer);
  }
  setQuiet(value: boolean) {
    this.quiet = value;
    if (value) this.stop();
  }
  setForeground(value: boolean) {
    this.foreground = value;
    if (!value) this.stop();
  }
  play(kind: PigSfx) {
    const context = this.context;
    if (
      !context ||
      this.closed ||
      !this.unlocked ||
      this.quiet ||
      !this.foreground ||
      context.state !== "running"
    )
      return;
    const buffer = this.buffers.get(kind);
    if(!buffer)return;
    const source = context.createBufferSource(),
      gain = context.createGain();
    source.buffer = buffer;
    gain.gain.value = this.gain;
    source.connect(gain).connect(context.destination);
    source.onended = () => {
      this.active.delete(source);
      source.disconnect();
      gain.disconnect();
    };
    this.active.add(source);
    source.start();
  }
  stop() {
    for (const source of this.active) {
      try {
        source.stop();
      } catch {
        /* Already ended. */
      }
    }
    this.active.clear();
  }
  dispose() {
    this.closed = true;
    this.stop();
    this.buffers.clear();
    void this.context?.close().catch(() => undefined);
  }
}
