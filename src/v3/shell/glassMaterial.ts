export type GlassTheme = "light" | "dark";
export type GlassInk = "dark" | "light";
export type RGB = readonly [number, number, number];
export interface GlassPreferences {
  light: number;
  dark: number;
}
export const GLASS_PREFERENCE_KEY = "benjour.demo.glass.tint";
export const GLASS_PREFERENCE_EVENT = "benjour:glass-preferences";
export const DEFAULT_GLASS_PREFERENCES: GlassPreferences = {
  light: 1,
  dark: 1,
};
const clamp = (value: number, low = 0, high = 1) =>
  Math.max(low, Math.min(high, value));
export function normalizeGlassPreferences(value: unknown): GlassPreferences {
  const source =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const read = (key: GlassTheme) =>
    typeof source[key] === "number" && Number.isFinite(source[key])
      ? clamp(source[key], 0, 1.5)
      : 1;
  return { light: read("light"), dark: read("dark") };
}
export function readGlassPreferences(
  storage?: Pick<Storage, "getItem">,
): GlassPreferences {
  try {
    return normalizeGlassPreferences(
      JSON.parse(storage?.getItem(GLASS_PREFERENCE_KEY) ?? "null"),
    );
  } catch {
    return { ...DEFAULT_GLASS_PREFERENCES };
  }
}
export function saveGlassPreferences(
  value: GlassPreferences,
  storage?: Pick<Storage, "setItem">,
): GlassPreferences {
  const normalized = normalizeGlassPreferences(value);
  try {
    storage?.setItem(GLASS_PREFERENCE_KEY, JSON.stringify(normalized));
  } catch {
    /* The current preview can still change. */
  }
  return normalized;
}
export const sceneLuminance = ([r, g, b]: RGB) =>
  (0.299 * r + 0.587 * g + 0.114 * b) / 255;
function luminance(color: RGB) {
  const channels = color.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
export function contrast(a: RGB, b: RGB) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export function summarizeSamples(samples: RGB[]) {
  const sorted = [...samples].sort(
    (a, b) => sceneLuminance(a) - sceneLuminance(b),
  );
  const kept = sorted.length > 4 ? sorted.slice(2, -2) : sorted;
  const average = [0, 1, 2].map(
    (index) =>
      kept.reduce((sum, value) => sum + value[index], 0) /
      Math.max(1, kept.length),
  ) as unknown as RGB;
  return {
    luminance: sceneLuminance(average),
    texture: sorted.length
      ? sceneLuminance(sorted.at(-1)!) - sceneLuminance(sorted[0])
      : 0,
    chroma:
      samples.reduce(
        (sum, color) => sum + (Math.max(...color) - Math.min(...color)) / 255,
        0,
      ) / Math.max(1, samples.length),
  };
}
export function chooseGlassInk(
  theme: GlassTheme,
  brightness: number,
  previous?: GlassInk,
): GlassInk {
  if (theme === "dark") return "light";
  if (previous && brightness >= 0.45 && brightness <= 0.55) return previous;
  return brightness < 0.5 ? "light" : "dark";
}
export function compositeGlass(
  background: RGB,
  tint: RGB,
  alpha: number,
  saturation: number,
  brightness: number,
): RGB {
  const gray =
    background[0] * 0.213 + background[1] * 0.715 + background[2] * 0.072;
  return background.map(
    (c, i) =>
      tint[i] * alpha +
      clamp((gray + (c - gray) * saturation) * brightness, 0, 255) *
        (1 - alpha),
  ) as unknown as RGB;
}
export function renderedInk(
  background: RGB,
  ink: GlassInk,
  secondary = false,
  blend = true,
): RGB {
  const opacity =
    ink === "dark" ? (secondary ? 0.7 : 0.86) : secondary ? 0.64 : 0.94;
  // Keep the specified secondary alpha. A slightly darker source ink is needed
  // because rgb(60 60 67 / .7) reaches only 4.487:1 even on pure white.
  const color: RGB =
    ink === "dark"
      ? secondary
        ? [32, 32, 36]
        : [0, 0, 0]
      : secondary
        ? [235, 235, 245]
        : [255, 255, 255];
  return background.map((bg, i) => {
    const blended = !blend
      ? color[i]
      : ink === "dark"
        ? (bg * color[i]) / 255
        : Math.min(255, bg + color[i]);
    return blended * opacity + bg * (1 - opacity);
  }) as unknown as RGB;
}
export function resolveGlassMaterial(
  samples: RGB[] | undefined,
  theme: GlassTheme,
  amount = 1,
  previous?: GlassInk,
  sharedInk?: GlassInk,
) {
  const sampled = Boolean(samples?.length),
    points: RGB[] = sampled
      ? samples!
      : [
          [0, 0, 0],
          [128, 128, 128],
          [255, 255, 255],
        ];
  const summary = summarizeSamples(points);
  const ink =
    sharedInk ??
    (sampled
      ? chooseGlassInk(theme, summary.luminance, previous)
      : theme === "dark"
        ? "light"
        : "dark");
  const density = sampled
    ? clamp(
        0.55 * (ink === "light" ? summary.luminance : 1 - summary.luminance) +
          0.7 * summary.texture +
          0.3 * summary.chroma,
      )
    : 1;
  const tint: RGB =
    theme === "dark"
      ? [20, 20, 24]
      : ink === "light"
        ? [16, 18, 22]
        : [255, 255, 255];
  const minimum = theme === "dark" ? 0.16 : ink === "light" ? 0.1 : 0.06;
  const maximum = theme === "dark" ? 0.38 : ink === "light" ? 0.3 : 0.22;
  const baseSaturation =
    (theme === "dark" ? 1.6 : ink === "light" ? 1.7 : 1.8) *
    Math.max(0.45, 1 - 0.75 * summary.chroma);
  const baseBrightness = theme === "dark" ? 0.8 : ink === "light" ? 0.85 : 1.06;
  const score = (alpha: number, saturation: number, brightness: number) =>
    Math.min(
      ...points.map((point) => {
        const background = compositeGlass(
          point,
          tint,
          alpha,
          saturation,
          brightness,
        );
        // The interior highlight is strongest in light material, one-third in dark.
        const highlight = ink === "light" ? 0.1 : 0.3;
        const lit = background.map(
          (c) => c * (1 - highlight) + 255 * highlight,
        ) as unknown as RGB;
        return Math.min(
          ...[background, lit].flatMap((surface) =>
            [true, false].map((blend) =>
              contrast(renderedInk(surface, ink, true, blend), surface),
            ),
          ),
        );
      }),
    );
  let alpha = minimum + (maximum - minimum) * density;
  while (score(alpha, baseSaturation, baseBrightness) < 4.5 && alpha < 1)
    alpha = Math.min(1, alpha + 0.02);
  const multiplier = clamp(Number.isFinite(amount) ? amount : 1, 0, 1.5);
  const effectiveAlpha = clamp(alpha * multiplier);
  const saturation = 1 + (baseSaturation - 1) * Math.min(1, multiplier);
  const brightness = 1 + (baseBrightness - 1) * Math.min(1, multiplier);
  return {
    ink,
    tint,
    density,
    alpha: effectiveAlpha,
    saturation,
    brightness,
    defaultContrast: score(alpha, baseSaturation, baseBrightness),
    contrast: score(effectiveAlpha, saturation, brightness),
    sampled,
  };
}
