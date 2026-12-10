import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OnboardingIllustrations } from "./OnboardingIllustrations";

class PreloadedImage {
  src = "";
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  decode = vi.fn(() => Promise.resolve());
  constructor() {
    images.push(this);
  }
}
const images: PreloadedImage[] = [];
const listeners = new Set<() => void>();
let reduced = false;

beforeEach(() => {
  vi.useFakeTimers();
  images.length = 0;
  listeners.clear();
  reduced = false;
  vi.stubGlobal("Image", PreloadedImage);
  vi.stubGlobal("matchMedia", () => ({
    matches: reduced,
    addEventListener: (_: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) =>
      listeners.delete(listener),
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const stage = () => screen.getByRole("img");
const finishLoading = async () => {
  await act(async () => {
    images.at(-1)!.onload?.();
    await Promise.resolve();
  });
};

it("preloads and decodes the next image before fading, retaining the previous image underneath", async () => {
  render(<OnboardingIllustrations />);
  expect(images[0].src).toMatch(/onboarding\/illustrations\/02.webp$/u);
  await finishLoading();
  act(() => {
    vi.advanceTimersByTime(3999);
  });
  expect(stage()).toHaveAttribute("data-current", "1");
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(stage()).toHaveAttribute("data-current", "2");
  expect(stage().querySelector(".previous")).toHaveAttribute(
    "src",
    expect.stringContaining("/01.webp"),
  );
  expect(stage().querySelector(".current")).toHaveAttribute(
    "src",
    expect.stringContaining("/02.webp"),
  );
  expect(images[1].src).toMatch(/03.webp$/u);
});

it("holds the existing image beyond four seconds until a slow decode finishes", async () => {
  render(<OnboardingIllustrations />);
  let resolveDecode: () => void = () => undefined;
  images[0].decode.mockReturnValue(
    new Promise<void>((resolve) => {
      resolveDecode = resolve;
    }),
  );
  await finishLoading();
  act(() => {
    vi.advanceTimersByTime(8000);
  });
  expect(stage()).toHaveAttribute("data-current", "1");
  expect(stage().querySelectorAll("img")).toHaveLength(1);
  await act(async () => {
    resolveDecode();
    await Promise.resolve();
  });
  expect(stage()).toHaveAttribute("data-current", "2");
});

it("loops all twelve illustrations in order without replacing the stage", async () => {
  render(<OnboardingIllustrations />);
  const originalStage = stage();
  for (let index = 1; index <= 12; index++) {
    await finishLoading();
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(stage()).toBe(originalStage);
    expect(stage()).toHaveAttribute("data-current", String((index % 12) + 1));
    expect(stage().querySelectorAll("img")).toHaveLength(2);
  }
});

it("retries load and decode failures while keeping the current illustration visible", async () => {
  render(<OnboardingIllustrations />);
  act(() => images[0].onerror?.());
  act(() => {
    vi.advanceTimersByTime(4000);
  });
  expect(images).toHaveLength(2);
  expect(stage()).toHaveAttribute("data-current", "1");
  images[1].decode.mockRejectedValueOnce(new Error("decode failed"));
  await finishLoading();
  act(() => {
    vi.advanceTimersByTime(4000);
  });
  expect(images).toHaveLength(3);
  expect(stage()).toHaveAttribute("data-current", "1");
  await finishLoading();
  expect(stage()).toHaveAttribute("data-current", "2");
});

it("shows a static first illustration under reduced motion and responds to preference changes", async () => {
  reduced = true;
  render(<OnboardingIllustrations />);
  expect(images).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);
  act(() => {
    reduced = false;
    listeners.forEach((listener) => listener());
  });
  await finishLoading();
  act(() => {
    vi.advanceTimersByTime(4000);
  });
  expect(stage()).toHaveAttribute("data-current", "2");
  act(() => {
    reduced = true;
    listeners.forEach((listener) => listener());
  });
  expect(stage()).toHaveAttribute("data-current", "1");
  expect(stage().querySelectorAll("img")).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
  expect(images[1].onload).toBeNull();
});

it("releases timers and image handlers when unmounted", () => {
  const view = render(<OnboardingIllustrations />);
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
  expect(images[0].onload).toBeNull();
  expect(images[0].onerror).toBeNull();
  expect(listeners.size).toBe(0);
});
