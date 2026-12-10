import { expect, it, vi } from "vitest";
import {
  chooseGlassInk,
  contrast,
  normalizeGlassPreferences,
  readGlassPreferences,
  resolveGlassMaterial,
  saveGlassPreferences,
  summarizeSamples,
  type RGB,
} from "./glassMaterial";
import {
  lensRim,
  lensSupported,
  rimOffset,
} from "../../../scripts/demo/glassLens";
it("trims four outliers for the mean, keeps texture evidence and uses hysteresis for shared ink", () => {
  const points: RGB[] = [
    [0, 0, 0],
    [0, 0, 0],
    ...Array.from({ length: 11 }, () => [128, 128, 128] as RGB),
    [255, 255, 255],
    [255, 255, 255],
  ];
  expect(summarizeSamples(points).luminance).toBeCloseTo(128 / 255);
  expect(summarizeSamples(points).texture).toBe(1);
  expect(chooseGlassInk("light", 0.51, "light")).toBe("light");
  expect(chooseGlassInk("light", 0.56, "light")).toBe("dark");
  expect(chooseGlassInk("dark", 0.95, "dark")).toBe("light");
});
it("keeps default primary and secondary text contrast on dark, vivid and checkerboard backgrounds", () => {
  const fixtures: RGB[][] = [
    Array(15).fill([0, 0, 0]) as RGB[],
    Array(15).fill([238, 240, 244]) as RGB[],
    Array.from({ length: 15 }, (_, i) => (i % 2 ? [255, 255, 255] : [0, 0, 0])),
    Array.from(
      { length: 15 },
      (_, i) =>
        (
          [
            [255, 0, 0],
            [0, 255, 0],
            [0, 0, 255],
          ] as const
        )[i % 3],
    ),
  ];
  for (const theme of ["light", "dark"] as const)
    for (const points of fixtures) {
      const result = resolveGlassMaterial(points, theme);
      expect(result.defaultContrast).toBeGreaterThanOrEqual(4.5);
      expect(result.alpha).toBeGreaterThanOrEqual(0);
      expect(result.alpha).toBeLessThanOrEqual(1);
    }
  expect(contrast([0, 0, 0], [255, 255, 255])).toBe(21);
});
it("uses theme ink and dense protection when sampling is unavailable, while tint zero removes color treatment", () => {
  expect(resolveGlassMaterial(undefined, "light").ink).toBe("dark");
  expect(resolveGlassMaterial(undefined, "dark").ink).toBe("light");
  for (const theme of ["light", "dark"] as const) {
    expect(
      resolveGlassMaterial(undefined, theme).defaultContrast,
    ).toBeGreaterThanOrEqual(4.5);
    expect(resolveGlassMaterial(undefined, theme, 0)).toMatchObject({
      alpha: 0,
      saturation: 1,
      brightness: 1,
    });
  }
});
it("persists two independent bounded tint preferences and survives blocked storage", () => {
  const store = new Map<string, string>(),
    storage = {
      getItem: vi.fn((key: string) => store.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => {
        store.set(key, value);
      }),
    };
  saveGlassPreferences({ light: 0.3, dark: 1.4 }, storage);
  expect(readGlassPreferences(storage)).toEqual({ light: 0.3, dark: 1.4 });
  expect(normalizeGlassPreferences({ light: -1, dark: 4 })).toEqual({
    light: 0,
    dark: 1.5,
  });
  expect(
    readGlassPreferences({
      getItem: () => {
        throw new Error("blocked");
      },
    }),
  ).toEqual({ light: 1, dark: 1 });
  expect(() =>
    saveGlassPreferences(
      { light: 1, dark: 1 },
      {
        setItem: () => {
          throw new Error("blocked");
        },
      },
    ),
  ).not.toThrow();
});
it("gates lens support and confines the displacement to the rim with a neutral middle", () => {
  expect(lensSupported("Mozilla Chrome/130 Safari/537", true)).toBe(true);
  expect(lensSupported("Mozilla Safari/605", true)).toBe(false);
  expect(lensSupported("Mozilla Firefox/140", true)).toBe(false);
  expect(lensSupported("Mozilla Chrome/130", false)).toBe(false);
  expect(lensRim(960, 620)).toBe(44);
  expect(lensRim(100, 35)).toBe(10);
  expect(rimOffset(0, 44)).toBeCloseTo(48.4);
  expect(rimOffset(22, 44)).toBeLessThan(rimOffset(11, 44));
  expect(rimOffset(44, 44)).toBe(0);
  expect(rimOffset(500, 44)).toBe(0);
});
