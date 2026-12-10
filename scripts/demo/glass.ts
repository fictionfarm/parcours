import "../../src/v3/shell/shell.css";
import { attachGlassLens, lensSupported, type GlassLens } from "./glassLens";
import {
  chooseGlassInk,
  compositeGlass,
  GLASS_PREFERENCE_EVENT,
  readGlassPreferences,
  resolveGlassMaterial,
  summarizeSamples,
  type GlassInk,
  type RGB,
} from "../../src/v3/shell/glassMaterial";

const SURFACES = [
  ".onboarding-dialog",
  ".onboarding-card",
  ".onboarding-input",
  ".onboarding-select",
  ".onboarding-button",
  ".menubar",
  ".help-menu",
  ".dock",
  ".player-popover",
  ".player-notifications",
  ".more5-tools",
  ".selection-translate:not(.menu1-embedded)",
  ".st-trigger",
  ".textbook3-page-error",
];
const CONDITIONAL =
  ".player-popover,.player-notifications,.more5-tools,.selection-translate:not(.menu1-embedded),.st-trigger,.textbook3-page-error";
const INK_KEY = "benjour.demo.glass.ink";
const active = new WeakMap<Window, () => void>();
function points(rect: DOMRect) {
  return Array.from(
    { length: 15 },
    (_, index) =>
      [
        rect.left + rect.width * (((index % 5) + 0.5) / 5),
        rect.top + rect.height * ((Math.floor(index / 5) + 0.5) / 3),
      ] as const,
  );
}

/** The canvas is both the actual same-origin CSS wallpaper and its readable source. */
function wallpaper(doc: Document) {
  const canvas = doc.createElement("canvas");
  canvas.id = "benjour-demo-wallpaper";
  canvas.hidden = true;
  canvas.setAttribute("aria-hidden", "true");
  doc.body.append(canvas);
  const paint = () => {
    const win = doc.defaultView!,
      width = win.innerWidth,
      height = win.innerHeight;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.fillStyle = "#eceef2";
    context.fillRect(0, 0, width, height);
    const layers: [number, number, number, number, string][] = [
      [0.45, 0.5, 0.22, 0.88, "230,220,241"],
      [0.6, 0.65, 0.72, 0.92, "211,228,213"],
      [0.45, 0.55, 0.88, 0.22, "243,214,203"],
      [0.55, 0.65, 0.12, 0.18, "201,220,242"],
    ];
    for (const [rx, ry, cx, cy, color] of layers) {
      context.save();
      context.translate(cx * width, cy * height);
      context.scale(rx * width, ry * height);
      const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1);
      gradient.addColorStop(0, `rgb(${color})`);
      gradient.addColorStop(0.62, `rgba(${color},0)`);
      context.fillStyle = gradient;
      context.fillRect(-3, -3, 6, 6);
      context.restore();
    }
    doc.body.style.backgroundImage = `url("${canvas.toDataURL("image/png")}")`;
    doc.body.style.backgroundSize = "100% 100%";
  };
  paint();
  return { canvas, paint };
}
function readWallpaper(win: Window, rect: DOMRect): RGB[] | undefined {
  try {
    const local = win.document.getElementById(
      "benjour-demo-wallpaper",
    ) as HTMLCanvasElement | null;
    const canvas =
      local ??
      (win.parent.document.getElementById(
        "benjour-demo-wallpaper",
      ) as HTMLCanvasElement | null);
    const context = canvas?.getContext("2d", { willReadFrequently: true });
    if (!canvas || !context) return undefined;
    const frame = local ? null : win.frameElement?.getBoundingClientRect();
    return points(rect).map(([x, y]) => {
      const px = frame ? frame.left + (x * frame.width) / win.innerWidth : x,
        py = frame ? frame.top + (y * frame.height) / win.innerHeight : y;
      const data = context.getImageData(
        Math.max(0, Math.min(canvas.width - 1, Math.floor(px))),
        Math.max(0, Math.min(canvas.height - 1, Math.floor(py))),
        1,
        1,
      ).data;
      return [data[0], data[1], data[2]] as RGB;
    });
  } catch {
    return undefined;
  }
}
function mediaSamples(target: HTMLElement): {
  eligible: boolean;
  samples?: RGB[];
} {
  const doc = target.ownerDocument,
    source = doc.createElement("canvas");
  source.width = 1;
  source.height = 1;
  const context = source.getContext("2d", { willReadFrequently: true });
  const media = [
    ...doc.querySelectorAll<
      HTMLImageElement | HTMLCanvasElement | HTMLIFrameElement
    >(".main3 img,.main3 canvas,.main3 iframe"),
  ].filter(
    (item) => !target.contains(item) && item.getBoundingClientRect().width > 0,
  );
  let eligible = false,
    unreadable = false;
  const samples = points(target.getBoundingClientRect()).map(([x, y]) => {
    const item = media.find((candidate) => {
      const r = candidate.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    });
    if (!item) return [255, 255, 255] as RGB;
    eligible = true;
    if (!context || item.tagName === "IFRAME") {
      unreadable = true;
      return [255, 255, 255] as RGB;
    }
    try {
      const drawable = item as HTMLImageElement | HTMLCanvasElement,
        r = item.getBoundingClientRect();
      const w =
          "naturalWidth" in drawable ? drawable.naturalWidth : drawable.width,
        h =
          "naturalHeight" in drawable
            ? drawable.naturalHeight
            : drawable.height;
      context.clearRect(0, 0, 1, 1);
      context.drawImage(
        drawable,
        ((x - r.left) / r.width) * w,
        ((y - r.top) / r.height) * h,
        1,
        1,
        0,
        0,
        1,
        1,
      );
      const pixel = context.getImageData(0, 0, 1, 1).data;
      return [pixel[0], pixel[1], pixel[2]] as RGB;
    } catch {
      unreadable = true;
      return [255, 255, 255] as RGB;
    }
  });
  return { eligible, samples: unreadable ? undefined : samples };
}
function restoreProperty(
  target: HTMLElement,
  values: Map<string, string>,
  name: string,
  value: string,
) {
  if (!values.has(name)) values.set(name, target.style.getPropertyValue(name));
  if (target.style.getPropertyValue(name) !== value)
    target.style.setProperty(name, value);
}
/** Adds material metadata and filter definitions to existing surfaces; no new UI component. */
export function startDemoGlass(options: { desktop?: boolean } = {}) {
  if (!options.desktop && document.documentElement.dataset.demo !== "on")
    return () => {};
  const prior = active.get(window);
  if (prior) return prior;
  const doc = document,
    win = window;
  doc.documentElement.dataset.demo = "on";
  const scene =
    options.desktop || win.parent === win ? wallpaper(doc) : undefined;
  const dark = win.matchMedia("(prefers-color-scheme: dark)"),
    reduced = win.matchMedia("(prefers-reduced-transparency: reduce)"),
    forced = win.matchMedia("(forced-colors: active)");
  const tracked = new Map<
    HTMLElement,
    {
      values: Map<string, string>;
      lens?: GlassLens;
      pending?: Promise<void>;
      disposed: boolean;
      styleSnapshot: string;
      allowedLens: boolean;
    }
  >();
  const previousInks: Record<string, GlassInk> = {};
  let scheduled = 0,
    stopped = false;
  try {
    const saved: unknown = JSON.parse(
      win.localStorage.getItem(INK_KEY) ?? "{}",
    );
    if (saved && typeof saved === "object")
      for (const [key, value] of Object.entries(
        saved as Record<string, unknown>,
      ))
        if (value === "dark" || value === "light") previousInks[key] = value;
  } catch {
    /* Theme defaults remain available. */
  }
  const cleanup = (target: HTMLElement) => {
    const item = tracked.get(target);
    if (!item) return;
    item.disposed = true;
    item.lens?.dispose();
    for (const [name, value] of item.values) {
      if (value) target.style.setProperty(name, value);
      else target.style.removeProperty(name);
    }
    delete target.dataset.uiGlass;
    delete target.dataset.uiGlassInk;
    delete target.dataset.uiGlassLens;
    tracked.delete(target);
  };
  const update = () => {
    scheduled = 0;
    if (stopped) return;
    let storage: Storage | undefined;
    try {
      storage = win.localStorage;
    } catch {
      /* No persistence in blocked-storage previews. */
    }
    const preferences = readGlassPreferences(storage),
      theme = dark.matches ? "dark" : "light";
    let inkChanged = false;
    const present = new Set<HTMLElement>();
    for (const selector of SURFACES)
      for (const [index, target] of [
        ...doc.querySelectorAll<HTMLElement>(selector),
      ].entries()) {
        const rect = target.getBoundingClientRect();
        if (!rect.width || !rect.height || target.closest("[hidden]")) continue;
        const media = target.matches(CONDITIONAL)
          ? mediaSamples(target)
          : undefined;
        if (media && !media.eligible) {
          cleanup(target);
          continue;
        }
        present.add(target);
        let record = tracked.get(target);
        if (!record) {
          record = {
            values: new Map(),
            disposed: false,
            styleSnapshot: "",
            allowedLens: false,
          };
          tracked.set(target, record);
          resize.observe(target);
        }
        const key = `${selector}:${index}`,
          group =
            target.closest<HTMLElement>(".onboarding-dialog") ??
            target.closest<HTMLElement>(".menubar") ??
            target;
        const samples =
          media?.samples ?? (media ? undefined : readWallpaper(win, rect));
        const groupSamples = media
          ? media.samples
          : readWallpaper(win, group.getBoundingClientRect());
        const groupInk = groupSamples
          ? chooseGlassInk(
              theme,
              summarizeSamples(groupSamples).luminance,
              previousInks[group.className],
            )
          : undefined;
        if (groupInk && previousInks[group.className] !== groupInk) {
          previousInks[group.className] = groupInk;
          inkChanged = true;
        }
        // Nested controls see their ancestor glass tint as well as the wallpaper.
        let backdrop = samples;
        const parentSurface =
          target.parentElement?.closest<HTMLElement>("[data-ui-glass]");
        if (backdrop && parentSurface) {
          const parentStyle = win.getComputedStyle(parentSurface),
            color = parentStyle
              .getPropertyValue("--ui-glass-tint-rgb")
              .trim()
              .split(/\s+/u)
              .map(Number);
          if (color.length === 3)
            backdrop = backdrop.map((pixel) =>
              compositeGlass(
                pixel,
                color as unknown as RGB,
                Number(parentStyle.getPropertyValue("--ui-glass-alpha")),
                Number(parentStyle.getPropertyValue("--ui-glass-saturation")),
                Number(parentStyle.getPropertyValue("--ui-glass-brightness")),
              ),
            );
        }
        const material = resolveGlassMaterial(
          backdrop,
          theme,
          preferences[theme],
          previousInks[key],
          groupInk,
        );
        if (previousInks[key] !== material.ink) {
          previousInks[key] = material.ink;
          inkChanged = true;
        }
        target.dataset.uiGlass = "on";
        target.dataset.uiGlassInk = material.ink;
        const set = (name: string, value: string) =>
          restoreProperty(target, record.values, name, value);
        set("--ui-glass-tint-rgb", material.tint.join(" "));
        set("--ui-glass-tint-color", `rgb(${material.tint.join(" ")})`);
        set("--ui-glass-alpha", String(material.alpha));
        set("--ui-glass-saturation", String(material.saturation));
        set("--ui-glass-brightness", String(material.brightness));
        set("--ui-glass-density", String(material.density));
        set("--ui-glass-highlight", material.ink === "light" ? ".1" : ".3");
        set(
          "--ui-glass-ink",
          material.ink === "light"
            ? "rgb(255 255 255 / .94)"
            : "rgb(0 0 0 / .86)",
        );
        set(
          "--ui-glass-secondary",
          material.ink === "light"
            ? "rgb(235 235 245 / .64)"
            : "rgb(32 32 36 / .7)",
        );
        set(
          "--ui-glass-blend",
          material.ink === "light" ? "plus-lighter" : "multiply",
        );
        const style = win.getComputedStyle(target),
          shape = style.getPropertyValue("corner-shape");
        const noLens =
          reduced.matches ||
          forced.matches ||
          !lensSupported(
            win.navigator.userAgent,
            win.CSS.supports("backdrop-filter", "url(#a)"),
          ) ||
          Math.min(rect.width, rect.height) < 32 ||
          (style.willChange !== "auto" && style.willChange !== "") ||
          style.transform !== "none" ||
          /menu/u.test(selector) ||
          (target.getAnimations?.().length ?? 0) > 0 ||
          doc.documentElement.dataset.demoFlow === "transition" ||
          Boolean(shape && shape !== "round");
        record.allowedLens = !noLens;
        if (noLens) {
          record.lens?.dispose();
          record.lens = undefined;
          target.dataset.uiGlassLens = "css";
        } else if (record.lens) record.lens.resize(rect.width, rect.height);
        else if (!record.pending) {
          const current = record;
          current.pending = attachGlassLens(target)
            .then((lens) => {
              if (
                stopped ||
                current.disposed ||
                !current.allowedLens ||
                !target.isConnected ||
                doc.documentElement.dataset.demoFlow === "transition"
              )
                lens.dispose();
              else current.lens = lens;
            })
            .catch(() => {
              target.dataset.uiGlassLens = "css";
            })
            .finally(() => {
              current.pending = undefined;
            });
        }
        record.styleSnapshot = target.getAttribute("style") ?? "";
      }
    for (const target of tracked.keys())
      if (!present.has(target)) {
        resize.unobserve(target);
        cleanup(target);
      }
    if (inkChanged)
      try {
        win.localStorage.setItem(INK_KEY, JSON.stringify(previousInks));
      } catch {
        /* This preference is optional. */
      }
  };
  const queue = () => {
    if (!scheduled && !stopped) scheduled = win.requestAnimationFrame(update);
  };
  const resize = new ResizeObserver(queue);
  const observer = new MutationObserver((changes) => {
    if (
      changes.some(
        (change) =>
          change.attributeName !== "style" ||
          !(change.target instanceof HTMLElement) ||
          tracked.get(change.target)?.styleSnapshot !==
            change.target.getAttribute("style"),
      )
    )
      queue();
  });
  observer.observe(doc.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden", "class", "style"],
  });
  observer.observe(doc.documentElement, {
    attributes: true,
    attributeFilter: ["data-demo-flow"],
  });
  const onResize = () => {
    scene?.paint();
    queue();
  };
  win.addEventListener("resize", onResize);
  win.addEventListener("scroll", queue, true);
  win.addEventListener(GLASS_PREFERENCE_EVENT, queue);
  win.addEventListener("storage", queue);
  dark.addEventListener("change", queue);
  reduced.addEventListener("change", queue);
  forced.addEventListener("change", queue);
  const dispose = () => {
    stopped = true;
    win.cancelAnimationFrame(scheduled);
    observer.disconnect();
    resize.disconnect();
    win.removeEventListener("resize", onResize);
    win.removeEventListener("scroll", queue, true);
    win.removeEventListener(GLASS_PREFERENCE_EVENT, queue);
    win.removeEventListener("storage", queue);
    win.removeEventListener("pagehide", dispose);
    dark.removeEventListener("change", queue);
    reduced.removeEventListener("change", queue);
    forced.removeEventListener("change", queue);
    for (const target of tracked.keys()) cleanup(target);
    scene?.canvas.remove();
    active.delete(win);
  };
  win.addEventListener("pagehide", dispose);
  active.set(win, dispose);
  queue();
  return dispose;
}
