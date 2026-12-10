import { readPreference, savePreference } from "../shell/progress";
import "./crayon.css";

/* The crayon skin ("蜡笔"), over the existing interface. It changes no component and no
   layout, only the --skin-* values (docs/design-v7-foundation.md, section 5) and the overrides
   in crayon.css, all behind html[data-skin="crayon"]. Switching it off restores the plain skin. */

/** Kept like the other interface preferences: "crayon" or "off". */
export const SKIN_KEY = "parcours.v7.skin";

/** The remembered choice. */
export function crayonSaved() {
  return readPreference(SKIN_KEY) === "crayon";
}

/* Kid-crayon colours, as on the onboarding drawings: saturated, used thin or as hatching. */
const COLORS = {
  orange: "#f28a2e",
  blue: "#2f6ee0",
  pink: "#ea4c96",
  green: "#5bb43a",
  purple: "#7b54cf",
  yellow: "#f4bf2a",
  cyan: "#33b6dc",
} as const;
type Color = keyof typeof COLORS;
/* Top-level navigation order: 今天, 书架, 工具, 我的. Settings has its own colour. */
const SECTIONS: Color[] = ["orange", "blue", "pink", "green"];

const svg = (width: number, height: number, body: string, extra = "") =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" ${extra}>${body}</svg>`,
  )}")`;

/* Wax on paper: the stroke only keeps the pixels where the paper's tooth caught it. */
const wax = (
  id: string,
  seed: number,
  wobble: number,
  tooth = 3.4,
  bite = 0.27,
  region = 'x="-10%" y="-10%" width="120%" height="120%"',
) =>
  `<filter id="${id}" ${region} color-interpolation-filters="sRGB">` +
  `<feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="${seed}" stitchTiles="stitch" result="warp"/>` +
  `<feDisplacementMap in="SourceGraphic" in2="warp" scale="${wobble}" xChannelSelector="R" yChannelSelector="G" result="drawn"/>` +
  `<feTurbulence type="fractalNoise" baseFrequency="0.95" numOctaves="2" seed="${seed + 7}" stitchTiles="stitch" result="paper"/>` +
  `<feColorMatrix in="paper" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 ${tooth} 0 0 0 ${(-tooth * bite).toFixed(2)}" result="tooth"/>` +
  `<feComposite in="drawn" in2="tooth" operator="in"/></filter>`;

/** Back-and-forth colouring-in, tileable, for regions. */
function hatch(color: string, alpha: number, seed: number) {
  const size = 120,
    step = 8;
  let path = "";
  for (let k = -size; k <= size * 2; k += step)
    path += `M${k} 0L${k - size} ${size}`;
  return svg(
    size,
    size,
    `${wax("h", seed, 2.2, 3)}<path d="${path}" stroke="${color}" stroke-opacity="${alpha}" stroke-width="5.5" stroke-linecap="round" fill="none" filter="url(#h)"/>`,
  );
}

/** A scribble that fills a box, as a child colours in a word: for the current nav item. */
function scribble(color: string, alpha: number, seed: number) {
  const width = 240,
    height = 40;
  let path = "M5 7";
  for (let x = 5, up = true; x < width - 5; x += 4, up = !up)
    path += `L${x + 4} ${up ? height - 6 : 6}`;
  return svg(
    width,
    height,
    `${wax("s", seed, 3)}<path d="${path}" stroke="${color}" stroke-opacity="${alpha}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" fill="none" filter="url(#s)"/>`,
    'preserveAspectRatio="none"',
  );
}

/** A hand-drawn rule: slightly wavy, thicker in the middle of the stroke. */
function rule(color: string, alpha: number, seed: number) {
  const width = 800,
    height = 10;
  return svg(
    width,
    height,
    `${wax("r", seed, 3.5, 3)}<path d="M4 5.5C140 3.2 260 7.4 400 5.2S660 3.6 796 5.8" stroke="${color}" stroke-opacity="${alpha}" stroke-width="3.2" stroke-linecap="round" fill="none" filter="url(#r)"/>`,
    'preserveAspectRatio="none"',
  );
}

/** A crayon outline for border-image: 9-slice, corners 28px, edges repeat. */
function frame(color: string, alpha: number, seed: number) {
  const size = 280;
  return svg(
    size,
    size,
    `${wax("f", seed, 3.2)}<rect x="5" y="5" width="${size - 10}" height="${size - 10}" rx="20" stroke="${color}" stroke-opacity="${alpha}" stroke-width="3.2" fill="none" filter="url(#f)"/>`,
  );
}

/** A hand-drawn circle, for round buttons and the slider thumb. */
function ring(color: string, alpha: number, seed: number) {
  const size = 48;
  return svg(
    size,
    size,
    `${wax("c", seed, 2.4)}<circle cx="24" cy="24" r="19.5" stroke="${color}" stroke-opacity="${alpha}" stroke-width="3.4" fill="none" filter="url(#c)"/>`,
  );
}

/** One long, thick stroke. `slice` keeps it at its own scale, so a narrower box shows only
    its left part: a progress bar coloured in up to where the audio is. */
function stroke(color: string, alpha: number, seed: number) {
  const width = 1200,
    height = 14;
  return svg(
    width,
    height,
    // A nearly flat path has a nearly flat bounding box, so the filter region is set in user space.
    `${wax("k", seed, 2.6, 3, 0.27, `filterUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}"`)}<path d="M4 7.4C200 6 420 8.4 640 6.8S1000 6.2 1196 7.6" stroke="${color}" stroke-opacity="${alpha}" stroke-width="8" stroke-linecap="round" fill="none" filter="url(#k)"/>`,
    'preserveAspectRatio="xMinYMid slice"',
  );
}

/** Pale paper with a little tooth, behind everything. */
const paper = svg(
  240,
  240,
  `<filter id="p" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="3" seed="11" stitchTiles="stitch"/>` +
    `<feColorMatrix type="matrix" values="0 0 0 0 0.52 0 0 0 0 0.45 0 0 0 0 0.36 0.85 0 0 0 -0.42"/></filter><rect width="240" height="240" filter="url(#p)"/>`,
);

function accentOf(doc: Document): Color | "purple" {
  const current = doc.querySelector(".sidebar [aria-current='page']");
  if (!current) return "orange";
  if (current.matches(".sidebar-settings")) return "purple";
  const group = current.closest(".nav-groups > li");
  const index = group
    ? Array.from(group.parentElement!.children).indexOf(group)
    : 0;
  return SECTIONS[index] ?? "orange";
}

export function startCrayonSkin(doc: Document = document) {
  const root = doc.documentElement;
  root.dataset.skin = "crayon";
  root.style.setProperty("--crayon-paper", paper);
  (Object.entries(COLORS) as [Color, string][]).forEach(
    ([name, value], index) => {
      const seed = index * 3 + 1;
      root.style.setProperty(`--c-${name}`, value);
      root.style.setProperty(`--crayon-hatch-${name}`, hatch(value, 0.2, seed));
      root.style.setProperty(
        `--crayon-fill-${name}`,
        hatch(value, 0.46, seed + 1),
      );
      root.style.setProperty(
        `--crayon-scribble-${name}`,
        scribble(value, 0.26, seed + 2),
      );
      root.style.setProperty(
        `--crayon-mark-${name}`,
        scribble(value, 0.42, seed + 3),
      );
      root.style.setProperty(`--crayon-rule-${name}`, rule(value, 0.75, seed));
      root.style.setProperty(
        `--crayon-frame-${name}`,
        frame(value, 0.85, seed + 2),
      );
      root.style.setProperty(`--crayon-ring-${name}`, ring(value, 0.9, seed));
      root.style.setProperty(
        `--crayon-stroke-${name}`,
        stroke(value, 0.62, seed + 1),
      );
    },
  );
  root.style.setProperty("--crayon-rule-soft", rule("#8f8579", 0.45, 5));
  root.style.setProperty("--crayon-stroke-soft", stroke("#8f8579", 0.22, 9));
  root.style.setProperty("--crayon-ring-soft", ring("#8f8579", 0.7, 13));
  root.style.setProperty("--crayon-frame-soft", frame("#8f8579", 0.5, 17));

  const syncAccent = () => {
    const accent = accentOf(doc);
    if (root.dataset.crayonAccent !== accent)
      root.dataset.crayonAccent = accent;
  };
  syncAccent();
  const observer = new MutationObserver(syncAccent);
  observer.observe(doc.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["aria-current"],
  });

  /* A range input has no CSS hook for how far it has gone, and React sets its value as a
     property (no event), so the coloured-in part of the progress bar reads it a few times a second. */
  const syncProgress = () => {
    for (const input of doc.querySelectorAll<HTMLInputElement>(
      ".player-progress",
    )) {
      const max = Number(input.max) || 1;
      const share = `${Math.min(100, (Number(input.value) / max) * 100).toFixed(1)}%`;
      if (input.style.getPropertyValue("--crayon-progress") !== share)
        input.style.setProperty("--crayon-progress", share);
    }
  };
  const progressTimer = doc.defaultView?.setInterval(syncProgress, 120);

  return () => {
    if (progressTimer !== undefined)
      doc.defaultView?.clearInterval(progressTimer);
    observer.disconnect();
    delete root.dataset.skin;
    delete root.dataset.crayonAccent;
  };
}

let stopSkin: (() => void) | undefined;
let chosen = false;
/** Switches the skin while the app runs; `remember` keeps the choice for the next launch. */
export function setCrayonSkin(on: boolean, remember = true, win: Window = window) {
  chosen = true;
  if (remember) savePreference(SKIN_KEY, on ? "crayon" : "off");
  if (on && !stopSkin) stopSkin = startCrayonSkin(win.document);
  else if (!on) {
    stopSkin?.();
    stopSkin = undefined;
  }
}
/** At start-up: puts on the remembered skin, unless one was already chosen for this run. */
export function applySavedSkin(win: Window = window) {
  if (!chosen) setCrayonSkin(crayonSaved(), false, win);
}
export const crayonActive = () => stopSkin !== undefined;
