export interface CelSlice {
  start: number;
  end: number;
}
export interface CelFile {
  bytes: Uint8Array;
  slices: CelSlice[];
  size: number;
}
const text = (bytes: Uint8Array, offset: number) =>
  String.fromCharCode(...bytes.subarray(offset, offset + 4));
const uint24 = (bytes: Uint8Array, at: number) =>
  bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);

/** Full-canvas ANMF cels only: no tiling, wrapping, accumulated disposal or blending. */
export function readCelFile(buffer: ArrayBuffer): CelFile {
  const bytes = new Uint8Array(buffer),
    view = new DataView(buffer);
  if (
    bytes.length < 30 ||
    text(bytes, 0) !== "RIFF" ||
    text(bytes, 8) !== "WEBP" ||
    view.getUint32(4, true) + 8 !== bytes.length
  )
    throw new Error("Invalid cel container");
  const slices: CelSlice[] = [];
  let size = 0;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const length = view.getUint32(offset + 4, true),
      end = offset + 8 + length;
    if (end > bytes.length) throw new Error("Truncated cel");
    const tag = text(bytes, offset);
    if (tag === "VP8X") {
      size = uint24(bytes, offset + 12) + 1;
      if (size !== uint24(bytes, offset + 15) + 1)
        throw new Error("Non-square cel");
    }
    if (tag === "ANMF") {
      if (
        !size ||
        length < 16 ||
        uint24(bytes, offset + 8) ||
        uint24(bytes, offset + 11) ||
        uint24(bytes, offset + 14) + 1 !== size ||
        uint24(bytes, offset + 17) + 1 !== size ||
        bytes[offset + 23] !== 2
      )
        throw new Error("Cel must replace the complete viewport");
      slices.push({ start: offset + 24, end });
    }
    offset = end + (length % 2);
  }
  if (!slices.length) throw new Error("No animation cels");
  return { bytes, slices, size };
}
export function standaloneCel(
  file: CelFile,
  index: number,
): Uint8Array<ArrayBuffer> {
  const slice = file.slices[index];
  if (!slice) throw new Error("Missing cel");
  const bytes = new Uint8Array(30 + slice.end - slice.start),
    view = new DataView(bytes.buffer);
  for (const [value, offset] of [
    ["RIFF", 0],
    ["WEBP", 8],
    ["VP8X", 12],
  ] as const)
    for (let i = 0; i < value.length; i++)
      bytes[offset + i] = value.charCodeAt(i);
  view.setUint32(4, bytes.length - 8, true);
  view.setUint32(16, 10, true);
  bytes[20] = 0x10;
  for (const at of [24, 27]) {
    bytes[at] = (file.size - 1) & 255;
    bytes[at + 1] = ((file.size - 1) >> 8) & 255;
    bytes[at + 2] = (file.size - 1) >> 16;
  }
  bytes.set(file.bytes.subarray(slice.start, slice.end), 30);
  return bytes;
}
export type DecodedCel = ImageBitmap | HTMLImageElement;
export async function decodeCel(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<DecodedCel> {
  const blob = new Blob([bytes.buffer], { type: "image/webp" });
  if (typeof window.createImageBitmap === "function") {
    try {
      return await window.createImageBitmap(blob);
    } catch {
      /* WebKit image fallback below. */
    }
  }
  const image = new Image(),
    url = URL.createObjectURL(blob);
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Cel decoding failed"));
      image.src = url;
    });
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}
const closeCel = (image: DecodedCel) => {
  if ("close" in image) image.close();
};

/** Decode ahead, retain a bounded window, and never paint an unloaded image. */
export class CelCache {
  private images = new Map<number, DecodedCel>();
  private pending = new Set<number>();
  private center = 0;
  private dead = false;
  private file: CelFile;
  private decode: typeof decodeCel;
  constructor(file: CelFile, decode = decodeCel) {
    this.file = file;
    this.decode = decode;
  }
  get(index: number) {
    return this.images.get(index);
  }
  prefetch(center: number) {
    this.center = center;
    const count = this.file.slices.length;
    for (const [index, image] of this.images) {
      const distance = (index - center + count) % count;
      if (distance > 20 && distance < count - 2) {
        closeCel(image);
        this.images.delete(index);
      }
    }
    for (let ahead = 0; ahead < 18 && this.pending.size < 4; ahead++) {
      const index = (center + ahead) % count;
      if (this.images.has(index) || this.pending.has(index)) continue;
      this.pending.add(index);
      void this.decode(standaloneCel(this.file, index))
        .then((image) => {
          const distance = (index - this.center + count) % count;
          if (this.dead || (distance > 20 && distance < count - 2))
            closeCel(image);
          else this.images.set(index, image);
        })
        .catch(() => undefined)
        .finally(() => this.pending.delete(index));
    }
  }
  dispose() {
    this.dead = true;
    this.images.forEach(closeCel);
    this.images.clear();
  }
}

/** A late render/decode holds the current cel; it never skips cues or catches up noisily. */
export class CelClock {
  frame = 0;
  private last?: number;
  private remainder = 0;
  constructor(
    readonly frames: number,
    readonly fps: number,
  ) {}
  advance(now: number, nextReady: boolean) {
    if (this.last === undefined) {
      this.last = now;
      return this.frame;
    }
    this.remainder += Math.min(1000 / this.fps, Math.max(0, now - this.last));
    this.last = now;
    if (this.remainder + 1e-6 >= 1000 / this.fps && nextReady) {
      this.frame = (this.frame + 1) % this.frames;
      this.remainder -= 1000 / this.fps;
    }
    this.remainder = Math.min(this.remainder, 1000 / this.fps);
    return this.frame;
  }
  reset() {
    this.frame = 0;
    this.last = undefined;
    this.remainder = 0;
  }
}
