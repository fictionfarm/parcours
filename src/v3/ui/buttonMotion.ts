import "./buttonMotion.css";
import { reducedMotionQuery } from "../shell/appearance";

export const motionTokens = {
  out: "cubic-bezier(0,0,.58,1)",
  strong: "cubic-bezier(.22,1,.36,1)",
  in: "cubic-bezier(.42,0,1,1)",
  inOut: "cubic-bezier(.42,0,.58,1)",
  overshoot: "cubic-bezier(.34,1.56,.64,1)",
  spring: "linear(0,.32,.78,1.04,1.09,1.06,1.02,1,.99,.99,1)",
  sm: 200,
  md: 300,
  lg: 400,
  press: 120,
  content: 140,
} as const;

export interface SpringState {
  position: number;
  velocity: number;
}
/** Exact damped spring integration retains velocity when its target changes. */
export function springStep(
  state: SpringState,
  target: number,
  seconds: number,
  response = 0.5,
): SpringState {
  if (seconds <= 0) return state;
  if (response <= 0) return { position: target, velocity: 0 };
  const frequency = (2 * Math.PI) / response;
  const damping = 0.88 * frequency;
  const oscillation = frequency * Math.sqrt(1 - 0.88 ** 2);
  const offset = state.position - target;
  const sineWeight = (state.velocity + damping * offset) / oscillation;
  const decay = Math.exp(-damping * seconds);
  const cosine = Math.cos(oscillation * seconds),
    sine = Math.sin(oscillation * seconds);
  return {
    position: target + decay * (offset * cosine + sineWeight * sine),
    velocity:
      decay *
      ((sineWeight * oscillation - damping * offset) * cosine -
        (offset * oscillation + damping * sineWeight) * sine),
  };
}
export function rubberBand(value: number, minimum: number, maximum: number) {
  const bounded = Math.min(maximum, Math.max(minimum, value));
  return bounded + (value - bounded) * 0.2;
}

interface Spring extends SpringState {
  target: number;
  response: number;
  draw: (value: number) => void;
}
interface ButtonState {
  phase: string;
  sourcePhase: string;
  settle?: number;
  label: string;
  shape: Spring;
  shift: Spring;
  compact: number;
  width: number;
  center: number;
}
interface RangeState {
  spring: Spring;
  dragging: boolean;
}
interface PanelState {
  visible: boolean;
  display: string;
  inert: boolean;
  ariaHidden: string | null;
}
interface LayoutState {
  rect: { left: number; top: number; width: number; height: number };
  animation?: Animation;
}
const controllers = new WeakMap<Window, () => void>();
// A dotted word in running text (.v8-kept) is a button to assistive tech but stays inline text:
// it is never given a button's shape.
const controls =
  "button,a[href],summary,select,input:is([type=button],[type=submit],[type=checkbox],[type=radio],[type=file]),[role=button]:not(.v8-kept),[role=tab],[role=switch],[role=menuitem],label:has(input:is([type=checkbox],[type=radio],[type=file]))";
const panels =
  ".more5-tools,.explanation3-body,.notes7c-entry > [id],.selection-translate:not(.menu1-embedded),.st-trigger,dialog,[data-motion-panel]";
// Not the sidebar or the workspace beside it: the sidebar's width has its own transition in
// shell.css, and scaling the sidebar as a whole slid its icons sideways as it opened and closed.
const layouts =
  ".reading3-paragraph,.notes7c-entry,.page5-columns > *,.page5-stack > *";
const playPath =
  "M232.4,114.49,88.32,26.35a16,16,0,0,0-16.2-.3A15.86,15.86,0,0,0,64,39.87V216.13A15.94,15.94,0,0,0,80,232a16.07,16.07,0,0,0,8.36-2.35L232.4,141.51a15.81,15.81,0,0,0,0-27ZM80,215.94V40l143.83,88Z";
const pausePath =
  "M200,32H160a16,16,0,0,0-16,16V208a16,16,0,0,0,16,16h40a16,16,0,0,0,16-16V48A16,16,0,0,0,200,32Zm0,176H160V48h40ZM96,32H56A16,16,0,0,0,40,48V208a16,16,0,0,0,16,16H96a16,16,0,0,0,16-16V48A16,16,0,0,0,96,32Zm0,176H56V48H96Z";
type Point = readonly [number, number];
const triangle: Point[][] = [
  [
    [80, 24],
    [88, 26],
    [232, 114],
    [240, 128],
    [232, 142],
    [88, 230],
    [80, 232],
    [64, 216],
    [64, 40],
    [72, 26],
  ],
  [
    [80, 40],
    [224, 128],
    [80, 216],
  ],
];
function bar(left: number): Point[][] {
  return [
    [
      [left + 16, 32],
      [left + 56, 32],
      [left + 72, 48],
      [left + 72, 208],
      [left + 56, 224],
      [left + 16, 224],
      [left, 208],
      [left, 48],
    ],
    [
      [left + 16, 48],
      [left + 56, 48],
      [left + 56, 208],
      [left + 16, 208],
    ],
  ];
}
function points(polygon: Point[]) {
  const lengths = polygon.map((point, i) =>
    Math.hypot(
      point[0] - polygon[(i + 1) % polygon.length][0],
      point[1] - polygon[(i + 1) % polygon.length][1],
    ),
  );
  const total = lengths.reduce((sum, length) => sum + length, 0);
  return Array.from({ length: 48 }, (_, index): Point => {
    let distance = (index * total) / 48,
      edge = 0;
    while (distance > lengths[edge]) distance -= lengths[edge++];
    const start = polygon[edge],
      end = polygon[(edge + 1) % polygon.length],
      fraction = distance / lengths[edge];
    return [
      start[0] + (end[0] - start[0]) * fraction,
      start[1] + (end[1] - start[1]) * fraction,
    ];
  });
}
const playContours = triangle.map(points),
  pauseContours = [bar(40), bar(144)].map((shape) => shape.map(points));
function morphedPath(value: number, half: number) {
  return playContours
    .map(
      (contour, ring) =>
        contour
          .map((point, index) => {
            const end = pauseContours[half][ring][index];
            return `${index ? "L" : "M"}${point[0] + (end[0] - point[0]) * value},${point[1] + (end[1] - point[1]) * value}`;
          })
          .join("") + "Z",
    )
    .join("");
}

/**
 * A presentation-only controller for button, panel and layout motion. The app
 * starts it once per window; a second call returns the running controller.
 * Under reduced motion it stays on but settles springs at once and swaps
 * movement for short opacity fades.
 */
export function startButtonMotion(win: Window = window) {
  const running = controllers.get(win);
  if (running) return running;
  const doc = win.document,
    root = doc.documentElement;
  const reduced = reducedMotionQuery(win);
  const buttons = new Map<HTMLElement, ButtonState>();
  const ranges = new Map<HTMLInputElement, RangeState>();
  const groups = new Map<
    HTMLElement,
    {
      layer: HTMLDivElement;
      leading: Spring;
      trailing: Spring;
      selected?: Element;
    }
  >();
  const popups = new Map<HTMLElement, PanelState>();
  const boxes = new Map<HTMLElement, LayoutState>();
  const effects = new Map<HTMLElement, Animation>();
  const playing = new Map<
    HTMLElement,
    {
      svg: SVGSVGElement;
      paths: SVGPathElement[];
      spring: Spring;
      target: number;
      ownsSvg: boolean;
    }
  >();
  const springs = new Set<Spring>(),
    pressed = new Set<HTMLElement>();
  root.dataset.motion = "on";
  let frame = 0,
    scanFrame = 0,
    previousTime = 0,
    stopped = false;
  let trigger: HTMLElement | undefined;
  let drag:
    | {
        input: HTMLInputElement;
        state: RangeState;
        pointer: number;
        offset: number;
        time: number;
      }
    | undefined;
  const makeSpring = (position: number, draw: Spring["draw"]): Spring => ({
    position,
    velocity: 0,
    target: position,
    response: 0.5,
    draw,
  });
  const rectVisible = (element: HTMLElement) =>
    element.getBoundingClientRect().width > 0 &&
    !element.closest(
      "[hidden]:not([data-motion-exiting]),[inert]:not([data-motion-exiting])",
    );
  const queueFrame = () => {
    if (!frame && !stopped) frame = win.requestAnimationFrame(tick);
  };
  const move = (
    spring: Spring,
    target: number,
    milliseconds: number = motionTokens.md,
  ) => {
    spring.target = target;
    spring.response = (milliseconds * 1.5) / 1000;
    if (reduced.matches) {
      spring.position = target;
      spring.velocity = 0;
      spring.draw(target);
      springs.delete(spring);
    } else {
      springs.add(spring);
      queueFrame();
    }
  };
  function tick(time: number) {
    frame = 0;
    const seconds = previousTime
      ? Math.min(0.064, (time - previousTime) / 1000)
      : 1 / 60;
    previousTime = time;
    for (const spring of springs) {
      Object.assign(
        spring,
        springStep(spring, spring.target, seconds, spring.response),
      );
      if (
        Math.abs(spring.position - spring.target) < 0.001 &&
        Math.abs(spring.velocity) < 0.001
      ) {
        spring.position = spring.target;
        spring.velocity = 0;
        springs.delete(spring);
      }
      spring.draw(spring.position);
    }
    updateGeometry();
    if (
      springs.size ||
      effects.size ||
      [...boxes.values()].some((box) => box.animation)
    )
      queueFrame();
    else previousTime = 0;
  }
  const animate = (
    element: HTMLElement,
    end: Keyframe,
    entering: boolean,
    from?: Keyframe,
  ) => {
    const computed = win.getComputedStyle(element);
    const start: Keyframe = from ?? {
      opacity: computed.opacity,
      transform: computed.transform,
      filter: computed.filter,
    };
    effects.get(element)?.cancel();
    if (!element.animate) return;
    const animation = element.animate(
      reduced.matches
        ? [{ opacity: start.opacity ?? 0 }, { opacity: end.opacity ?? 1 }]
        : entering
          ? [start, { opacity: end.opacity ?? 1, offset: 2 / 3 }, end]
          : [start, end],
      {
        duration: reduced.matches ? 150 : entering ? motionTokens.md : 160,
        easing: entering ? motionTokens.out : motionTokens.in,
        fill: "both",
      },
    );
    effects.set(element, animation);
    queueFrame();
    void animation.finished
      .catch(() => undefined)
      .then(() => {
        if (effects.get(element) === animation) {
          effects.delete(element);
          animation.cancel();
        }
      });
    return animation;
  };
  const blur = (element: HTMLElement) => {
    if (!element.animate) return;
    const computed = win.getComputedStyle(element);
    effects.get(element)?.cancel();
    const animation = element.animate(
      reduced.matches
        ? [{ opacity: 0.65 }, { opacity: 1 }]
        : [
            { filter: computed.filter, opacity: computed.opacity },
            { filter: "blur(2px)", opacity: 0.55, offset: 0.35 },
            { filter: "blur(0)", opacity: 1 },
          ],
      {
        duration: reduced.matches ? 150 : motionTokens.content,
        easing: motionTokens.strong,
      },
    );
    effects.set(element, animation);
    void animation.finished
      .catch(() => undefined)
      .then(() => {
        if (effects.get(element) === animation) effects.delete(element);
      });
  };
  function updateButton(button: HTMLElement) {
    const label =
      button.dataset.motionLabel ??
      button.textContent?.trim().replace(/\s+/g, " ") ??
      "";
    const explicit = button.dataset.motionState;
    const sourceBusy =
      explicit === "busy" ||
      button.dataset.motionBusy === "true" ||
      button.getAttribute("aria-busy") === "true" ||
      (button.matches(":disabled") && /正在|…|下载中|保存中/u.test(label));
    const previous = buttons.get(button);
    // Shared pending flags must not turn neighbouring actions into loaders.
    const busy =
      sourceBusy &&
      (!trigger || trigger === button || previous?.sourcePhase === "busy");
    const confirmed =
      (explicit === "success" || button.dataset.motionDone === "true") &&
      (trigger === button ||
        previous?.sourcePhase === "busy" ||
        previous?.sourcePhase === "success");
    const phase = busy ? "busy" : confirmed ? "success" : "idle";
    let record = buttons.get(button);
    if (!record) {
      // A button that appears under the pointer already has the motion hover fill, which stands
      // in for this very value: measuring it would store that fill as the button's own colour.
      // `data-motion-measure` takes the button out of the hover rule while it is read.
      const hovered = button.matches(":hover");
      const transition = button.style.getPropertyValue("transition"),
        transitionPriority = button.style.getPropertyPriority("transition");
      if (hovered) {
        button.dataset.motionMeasure = "on";
        button.style.setProperty("transition", "none", "important");
      }
      const style = win.getComputedStyle(button);
      const ink = style.color,
        radius = style.borderTopLeftRadius,
        fill = style.backgroundColor;
      if (hovered) {
        delete button.dataset.motionMeasure;
        if (transition) button.style.setProperty("transition", transition, transitionPriority);
        else button.style.removeProperty("transition");
      }
      button.style.setProperty("--motion-ink", ink);
      button.style.setProperty("--motion-radius", radius);
      button.style.setProperty(
        "--motion-hover",
        `color-mix(in srgb, ${fill} 86%, white 14%)`,
      );
      button.dataset.motionIcon = String(
        (!label && Boolean(button.querySelector("svg"))) ||
          (label.length <= 1 && button.offsetWidth <= 44) ||
          button.matches(
            ".sidebar-toggle,.sidebar-settings,.nav-group-toggle,input[type=checkbox],input[type=radio]",
          ),
      );
      record = {
        phase: "idle",
        sourcePhase: "",
        label,
        compact: 1,
        width: button.offsetWidth,
        center: button.offsetLeft + button.offsetWidth / 2,
        shape: makeSpring(1, () => {}),
        shift: makeSpring(0, () => {}),
      };
      const state = record;
      const settled = () => {
        if (
          state.phase === "idle" &&
          Math.abs(state.shape.position - 1) < 0.001 &&
          Math.abs(state.shift.position) < 0.05
        ) {
          delete button.dataset.motionChain;
          delete button.dataset.motionGlyph;
        }
      };
      state.shape.draw = (value) => {
        button.style.setProperty("--motion-shape", String(value));
        settled();
      };
      state.shift.draw = (value) => {
        button.style.setProperty("--motion-shift", `${value}px`);
        settled();
      };
      buttons.set(button, state);
    }
    if (label !== record.label) {
      record.label = label;
      // A chain fades its own copy; blurring the whole button would also smear the loader.
      if (
        !button.dataset.motionPlay &&
        phase === "idle" &&
        button.dataset.motionChain !== "on"
      )
        blur(button.querySelector<HTMLElement>("span") ?? button);
    }
    // Turning into a loader or a tick, the outgoing label is what fades away. The busy
    // wording ("正在打开…") stays in the DOM for assistive tech but is never painted.
    if (
      (phase === "idle" || !button.dataset.motionCopy) &&
      button.dataset.motionCopy !== label
    )
      button.dataset.motionCopy = label;
    // The busy or done wording usually lands in the same commit as the phase and can
    // resize the button's layout box. Rescale the squeeze and offset the centre so the
    // shape on screen starts from where it was, instead of flashing wider (or jumping
    // sideways) for a frame and springing back.
    const width = button.offsetWidth;
    const center = button.offsetLeft + width / 2;
    if (
      (button.dataset.motionChain === "on" || phase !== "idle") &&
      width > 0 &&
      record.width > 0
    ) {
      if (width !== record.width) {
        record.shape.position *= record.width / width;
        record.shape.draw(record.shape.position);
        if (record.phase !== "idle") {
          record.compact = Math.min(1, button.offsetHeight / width);
          move(record.shape, record.compact);
        }
      }
      if (Math.abs(center - record.center) >= 0.5) {
        record.shift.position += record.center - center;
        record.shift.draw(record.shift.position);
        move(record.shift, 0);
      }
    }
    record.width = width;
    record.center = center;
    if (phase !== record.sourcePhase) {
      win.clearTimeout(record.settle);
      record.sourcePhase = phase;
      record.phase = phase;
      if (phase !== "idle") {
        button.dataset.motionChain = "on";
        button.dataset.motionGlyph = phase;
      }
      button.dataset.motionPhase = phase;
      record.compact = Math.min(
        1,
        button.offsetHeight / Math.max(1, button.offsetWidth),
      );
      move(record.shape, phase === "idle" ? 1 : record.compact);
      if (phase === "success") {
        const state = record;
        state.settle = win.setTimeout(() => {
          state.phase = "idle";
          button.dataset.motionCopy = state.label;
          button.dataset.motionPhase = "idle";
          move(state.shape, 1);
        }, motionTokens.lg);
      }
    }
  }
  function updatePlay(button: HTMLElement) {
    const speech = button.matches(".speak5-button");
    const target = (
      speech
        ? button.getAttribute("aria-pressed") === "true"
        : button.dataset.motionPlay === "pause"
    )
      ? 1
      : 0;
    let record = playing.get(button);
    if (!record && speech) {
      const svg = button.querySelector<SVGSVGElement>("svg");
      const path = svg?.querySelectorAll("path")[1];
      if (!svg || !path) return;
      const spring = makeSpring(target, (value) => {
        if (Math.abs(value - spring.target) < 0.001) {
          path.setAttribute(
            "d",
            spring.target ? "M16 8v8m4-8v8" : "M15 8q4 4 0 8m3-11q7 7 0 14",
          );
          return;
        }
        const waves = [
          [15, 8, 17.6667, 10.6667, 17.6667, 13.3333, 15, 16],
          [18, 5, 22.6667, 9.6667, 22.6667, 14.3333, 18, 19],
        ];
        const bars = [
          [16, 8, 16, 10.6667, 16, 13.3333, 16, 16],
          [20, 8, 20, 10.6667, 20, 13.3333, 20, 16],
        ];
        path.setAttribute(
          "d",
          waves
            .map((points, index) => {
              const coordinates = points.map(
                (point, i) => point + (bars[index][i] - point) * value,
              );
              return `M${coordinates.slice(0, 2).join(",")}C${coordinates.slice(2).join(",")}`;
            })
            .join(""),
        );
      });
      record = { svg, paths: [path], spring, target, ownsSvg: false };
      spring.draw(target);
      playing.set(button, record);
    }
    if (!record) {
      const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.classList.add("motion-play");
      svg.setAttribute("viewBox", "0 0 256 256");
      svg.setAttribute("aria-hidden", "true");
      const paths = [0, 1].map(() => {
        const path = doc.createElementNS(
          svg.namespaceURI,
          "path",
        ) as SVGPathElement;
        path.setAttribute("fill-rule", "evenodd");
        svg.append(path);
        return path;
      });
      const spring = makeSpring(target, (value) => {
        if (Math.abs(value - spring.target) < 0.001) {
          paths[0].setAttribute("d", spring.target ? pausePath : playPath);
          paths[1].setAttribute("d", "");
        } else
          paths.forEach((path, index) =>
            path.setAttribute("d", morphedPath(value, index)),
          );
      });
      record = { svg, paths, spring, target, ownsSvg: true };
      spring.draw(target);
      button.append(svg);
      playing.set(button, record);
    }
    if (record.target !== target) {
      record.target = target;
      move(record.spring, target, motionTokens.sm);
      blur(record.svg as unknown as HTMLElement);
    }
  }
  function updateRange(input: HTMLInputElement) {
    if (ranges.has(input)) return;
    input.dataset.motionRange = "on";
    const spring = makeSpring(0, (value) =>
      input.style.setProperty("--motion-rubber", `${value}px`),
    );
    ranges.set(input, { spring, dragging: false });
  }
  function updateGroup(group: HTMLElement) {
    const selected = group.querySelector<HTMLElement>(
      ":scope > [aria-selected=true],:scope > button[aria-pressed=true]",
    );
    if (!selected) return;
    let record = groups.get(group);
    if (!record) {
      const host = doc.createElement("div");
      host.className = `motion-selection${group.matches(".filter5,.material5-tabs") ? " is-underline" : ""}`;
      host.setAttribute("aria-hidden", "true");
      const tint = win.getComputedStyle(selected).backgroundColor;
      group.dataset.motionTabs = group.matches(".filter5,.material5-tabs")
        ? "underline"
        : "pill";
      const leading = makeSpring(selected.offsetLeft, () => {});
      const trailing = makeSpring(
        selected.offsetLeft + selected.offsetWidth,
        () => {},
      );
      const render = () => {
        host.style.transform = `translateX(${leading.position}px) scaleX(${Math.max(0, trailing.position - leading.position)})`;
      };
      leading.draw = render;
      trailing.draw = render;
      host.style.setProperty(
        "--motion-selection-tint",
        group.matches(".filter5,.material5-tabs") ? "currentColor" : tint,
      );
      group.append(host);
      resize.observe(group);
      record = { layer: host, leading, trailing };
      groups.set(group, record);
    }
    if (record.selected !== selected) {
      record.selected = selected;
      const rightward = selected.offsetLeft > record.leading.position;
      move(
        record.leading,
        selected.offsetLeft,
        rightward ? motionTokens.md : motionTokens.sm,
      );
      move(
        record.trailing,
        selected.offsetLeft + selected.offsetWidth,
        rightward ? motionTokens.sm : motionTokens.md,
      );
    }
  }
  function updateGeometry() {
    for (const [group, state] of groups) {
      const selected = state.selected as HTMLElement | undefined;
      if (!selected) continue;
      const underline = group.dataset.motionTabs === "underline";
      const height = underline ? 2 : selected.offsetHeight;
      state.layer.style.top = `${selected.offsetTop + selected.offsetHeight - height}px`;
      state.layer.style.height = `${height}px`;
      state.layer.style.color = win.getComputedStyle(selected).color;
      if (!springs.has(state.leading) && !springs.has(state.trailing)) {
        state.leading.position = selected.offsetLeft;
        state.trailing.position = selected.offsetLeft + selected.offsetWidth;
        state.leading.draw(state.leading.position);
      }
    }
  }
  function updatePanel(panel: HTMLElement) {
    const shown =
      panel.tagName === "DIALOG" ? panel.hasAttribute("open") : !panel.hidden;
    let record = popups.get(panel);
    if (!record) {
      record = {
        visible: false,
        display: "block",
        inert: panel.inert,
        ariaHidden: panel.getAttribute("aria-hidden"),
      };
      popups.set(panel, record);
    }
    if (record.visible === shown) return;
    record.visible = shown;
    if (shown) {
      if (panel.dataset.motionExiting) {
        if (panel.inert) panel.inert = record.inert;
        if (panel.getAttribute("aria-hidden") === "true") {
          if (record.ariaHidden === null) panel.removeAttribute("aria-hidden");
          else panel.setAttribute("aria-hidden", record.ariaHidden);
        }
      }
      delete panel.dataset.motionExiting;
      const style = win.getComputedStyle(panel),
        rect = panel.getBoundingClientRect();
      record.display = style.display;
      panel.style.setProperty("--motion-display", record.display);
      const owner =
        doc.querySelector<HTMLElement>(
          `[aria-controls="${CSS.escape(panel.id)}"]`,
        ) ?? trigger;
      const origin = owner?.getBoundingClientRect();
      panel.style.transformOrigin = origin
        ? `${origin.left + origin.width / 2 - rect.left}px ${origin.bottom - rect.top}px`
        : "50% 0";
      const ongoing = effects.has(panel);
      animate(
        panel,
        { transform: "none", opacity: 1, filter: "blur(0)" },
        true,
        ongoing
          ? undefined
          : {
              transform: "translateY(-8px) scale(.96)",
              opacity: 0,
              filter: "blur(2px)",
            },
      );
    } else if (panel.isConnected && panel.tagName !== "DIALOG") {
      panel.dataset.motionExiting = "true";
      panel.inert = true;
      panel.setAttribute("aria-hidden", "true");
      const animation = animate(
        panel,
        {
          transform: "translateY(-8px) scale(.96)",
          opacity: 0,
          filter: "blur(2px)",
        },
        false,
      );
      void animation?.finished
        .catch(() => undefined)
        .then(() => {
          if (record?.visible === false) {
            delete panel.dataset.motionExiting;
            panel.inert = record.inert;
            if (record.ariaHidden === null)
              panel.removeAttribute("aria-hidden");
            else panel.setAttribute("aria-hidden", record.ariaHidden);
          }
        });
    }
  }
  function updateLayout(element: HTMLElement) {
    if (
      !rectVisible(element) ||
      element.matches(controls) ||
      element.closest(".onboarding-overlay")
    )
      return;
    // Boxes are kept in scrolled-content coordinates: scrolling a reader moves every paragraph
    // on screen, and that is not a layout change to animate (it used to drag each paragraph
    // back by the scrolled distance, so the text overlapped while it caught up).
    let scrollX = 0,
      scrollY = 0;
    for (
      let parent = element.parentElement;
      parent;
      parent = parent.parentElement
    ) {
      if (boxes.get(parent)?.animation) {
        boxes.delete(element);
        return;
      }
      scrollX += parent.scrollLeft;
      scrollY += parent.scrollTop;
    }
    const contentRect = () => {
      const box = element.getBoundingClientRect();
      return {
        left: box.left + scrollX,
        top: box.top + scrollY,
        width: box.width,
        height: box.height,
      };
    };
    const old = boxes.get(element);
    const matrix = old?.animation
      ? new DOMMatrixReadOnly(win.getComputedStyle(element).transform)
      : undefined;
    const measured = contentRect();
    const target = matrix
      ? {
          left: measured.left - matrix.e,
          top: measured.top - matrix.f,
          width: measured.width / (matrix.a || 1),
          height: measured.height / (matrix.d || 1),
        }
      : measured;
    if (
      old &&
      Math.abs(old.rect.left - target.left) +
        Math.abs(old.rect.top - target.top) +
        Math.abs(old.rect.width - target.width) +
        Math.abs(old.rect.height - target.height) <
        1
    )
      return;
    const before = old
      ? {
          left: old.rect.left + (matrix?.e ?? 0),
          top: old.rect.top + (matrix?.f ?? 0),
          width: old.rect.width * (matrix?.a ?? 1),
          height: old.rect.height * (matrix?.d ?? 1),
        }
      : undefined;
    old?.animation?.cancel();
    const rect = contentRect(),
      next: LayoutState = { rect };
    boxes.set(element, next);
    if (
      !before ||
      !rect.width ||
      !rect.height ||
      reduced.matches ||
      !element.animate
    )
      return;
    const animation = element.animate(
      [
        {
          transform: `translate(${before.left - rect.left}px,${before.top - rect.top}px) scale(${before.width / rect.width},${before.height / rect.height})`,
          transformOrigin: "0 0",
        },
        { transform: "none", transformOrigin: "0 0" },
      ],
      { duration: motionTokens.md, easing: motionTokens.inOut },
    );
    next.animation = animation;
    queueFrame();
    void animation.finished
      .catch(() => undefined)
      .then(() => {
        if (boxes.get(element) === next) next.animation = undefined;
      });
  }
  function scan() {
    scanFrame = 0;
    if (stopped) return;
    for (const [element, state] of buttons)
      if (!element.isConnected) {
        springs.delete(state.shape);
        springs.delete(state.shift);
        win.clearTimeout(state.settle);
        buttons.delete(element);
      }
    for (const [element, state] of ranges)
      if (!element.isConnected) {
        springs.delete(state.spring);
        ranges.delete(element);
      }
    for (const [element, state] of groups)
      if (!element.isConnected) {
        springs.delete(state.leading);
        springs.delete(state.trailing);
        state.layer.remove();
        resize.unobserve(element);
        groups.delete(element);
      }
    for (const [element, animation] of effects)
      if (!element.isConnected) {
        animation.cancel();
        effects.delete(element);
      }
    for (const [element, state] of playing)
      if (!element.isConnected) {
        springs.delete(state.spring);
        playing.delete(element);
      }
    for (const [element] of popups)
      if (!element.isConnected) popups.delete(element);
    for (const [element, state] of boxes)
      if (!element.isConnected) {
        state.animation?.cancel();
        boxes.delete(element);
      }
    doc.querySelectorAll<HTMLElement>(controls).forEach(updateButton);
    doc
      .querySelectorAll<HTMLElement>("[data-motion-play],.speak5-button")
      .forEach(updatePlay);
    doc
      .querySelectorAll<HTMLInputElement>("input[type=range]")
      .forEach(updateRange);
    doc
      .querySelectorAll<HTMLElement>(
        "[role=tablist],.material5-tabs",
      )
      .forEach(updateGroup);
    doc.querySelectorAll<HTMLElement>(panels).forEach(updatePanel);
    doc
      .querySelectorAll<HTMLElement>("[aria-expanded][aria-controls]")
      .forEach((control) => {
        for (const id of (control.getAttribute("aria-controls") ?? "").split(
          /\s+/,
        )) {
          const panel = doc.getElementById(id);
          if (panel && (panel.hidden || popups.has(panel))) updatePanel(panel);
        }
      });
    doc.querySelectorAll<HTMLElement>(layouts).forEach(updateLayout);
    updateGeometry();
  }
  const schedule = () => {
    if (!scanFrame && !stopped) scanFrame = win.requestAnimationFrame(scan);
  };
  const controlAt = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>(controls) : null;
  const clearPress = () => {
    for (const element of pressed) delete element.dataset.motionPressed;
    pressed.clear();
    schedule();
  };
  const pointerDown = (event: PointerEvent) => {
    const element = controlAt(event.target);
    if (
      element &&
      !element.matches(
        ":disabled,[aria-disabled=true],label:has(input:disabled)",
      )
    ) {
      trigger = element;
      element.dataset.motionPressed = "true";
      pressed.add(element);
    }
    if (
      !(event.target instanceof HTMLInputElement) ||
      event.target.type !== "range" ||
      event.target.disabled
    )
      return;
    const input = event.target,
      state = ranges.get(input);
    if (!state) return;
    const box = input.getBoundingClientRect();
    const minimum = Number(input.min) || 0,
      maximum = Number(input.max) || 100;
    const ratio =
      (Number(input.value) - minimum) / Math.max(0.0001, maximum - minimum);
    const base = box.left + 6 + ratio * (box.width - 12);
    const centre = base + state.spring.position;
    drag = {
      input,
      state,
      pointer: event.pointerId,
      offset:
        Math.abs(event.clientX - centre) < 12
          ? event.clientX - base - state.spring.position / 0.2
          : 0,
      time: event.timeStamp,
    };
    springs.delete(state.spring);
    state.dragging = true;
    input.dataset.motionDragging = "true";
    pointerMove(event);
  };
  const pointerMove = (event: PointerEvent) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const { input, state } = drag;
    const box = input.getBoundingClientRect(),
      width = Math.max(1, box.width - 12);
    const raw = event.clientX - drag.offset - box.left - 6;
    const clamped = Math.min(width, Math.max(0, raw));
    const position = reduced.matches ? 0 : rubberBand(raw, 0, width) - clamped;
    state.spring.velocity =
      (position - state.spring.position) /
      Math.max(0.001, (event.timeStamp - drag.time) / 1000);
    state.spring.position = position;
    state.spring.draw(position);
    drag.time = event.timeStamp;
  };
  const pointerUp = () => {
    clearPress();
    if (!drag) return;
    const { input, state } = drag;
    state.dragging = false;
    input.dataset.motionDragging = "false";
    // Pointer timestamp jitter must not inject an unbounded release velocity.
    const limit = Math.max(40, Math.abs(state.spring.position) * 2);
    state.spring.velocity = Math.max(
      -limit,
      Math.min(limit, state.spring.velocity),
    );
    move(state.spring, 0, motionTokens.lg);
    drag = undefined;
  };
  const keyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const element = controlAt(event.target);
    if (
      element &&
      !element.matches(
        ":disabled,[aria-disabled=true],label:has(input:disabled)",
      )
    ) {
      trigger = element;
      element.dataset.motionPressed = "true";
      pressed.add(element);
    }
  };
  const observer = new MutationObserver(schedule);
  observer.observe(doc.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [
      "class",
      "hidden",
      "open",
      "aria-expanded",
      "aria-selected",
      "aria-pressed",
      "aria-busy",
      "disabled",
      "value",
      "data-motion-state",
      "data-motion-busy",
      "data-motion-done",
      "data-motion-play",
    ],
  });
  const resize = new ResizeObserver(schedule);
  resize.observe(doc.body);
  const click = (event: MouseEvent) => {
    const element = controlAt(event.target);
    if (
      element &&
      !element.matches(
        ":disabled,[aria-disabled=true],label:has(input:disabled)",
      )
    )
      trigger = element;
    schedule();
  };
  doc.addEventListener("click", click, true);
  const submit = (event: SubmitEvent) => {
    if (event.submitter instanceof HTMLElement) trigger = event.submitter;
    schedule();
  };
  doc.addEventListener("submit", submit, true);
  doc.addEventListener("pointerdown", pointerDown, true);
  doc.addEventListener("pointermove", pointerMove, true);
  doc.addEventListener("pointerup", pointerUp, true);
  doc.addEventListener("pointercancel", pointerUp, true);
  doc.addEventListener("keydown", keyDown, true);
  doc.addEventListener("keyup", clearPress, true);
  doc.addEventListener("input", schedule, true);
  doc.addEventListener("change", schedule, true);
  doc.addEventListener("scroll", schedule, true);
  doc.addEventListener("timeupdate", schedule, true);
  win.addEventListener("resize", schedule);
  win.addEventListener("blur", pointerUp);
  const motionPreference = () => {
    if (reduced.matches) {
      for (const spring of springs) {
        spring.position = spring.target;
        spring.velocity = 0;
        spring.draw(spring.target);
      }
      springs.clear();
      if (drag) {
        Object.assign(drag.state.spring, {
          position: 0,
          target: 0,
          velocity: 0,
        });
        drag.state.spring.draw(0);
      }
      effects.forEach((animation) => animation.finish());
      boxes.forEach((state) => state.animation?.finish());
    }
    schedule();
  };
  reduced.addEventListener("change", motionPreference);
  const stop = () => {
    stopped = true;
    clearPress();
    observer.disconnect();
    resize.disconnect();
    win.cancelAnimationFrame(frame);
    win.cancelAnimationFrame(scanFrame);
    effects.forEach((animation) => animation.cancel());
    boxes.forEach((state) => state.animation?.cancel());
    playing.forEach((state) => {
      if (state.ownsSvg) state.svg.remove();
      else state.spring.draw(state.target);
    });
    for (const [element, state] of popups) {
      if (!element.dataset.motionExiting) continue;
      delete element.dataset.motionExiting;
      element.inert = state.inert;
      if (state.ariaHidden === null) element.removeAttribute("aria-hidden");
      else element.setAttribute("aria-hidden", state.ariaHidden);
    }
    for (const [element, state] of buttons) {
      win.clearTimeout(state.settle);
      delete element.dataset.motionChain;
      delete element.dataset.motionPhase;
      delete element.dataset.motionIcon;
      delete element.dataset.motionCopy;
      element.style.removeProperty("--motion-shape");
      element.style.removeProperty("--motion-shift");
      element.style.removeProperty("--motion-hover");
      element.style.removeProperty("--motion-ink");
    }
    ranges.forEach((_, input) => {
      delete input.dataset.motionRange;
      delete input.dataset.motionDragging;
      input.style.removeProperty("--motion-rubber");
    });
    groups.forEach((state, group) => {
      state.layer.remove();
      delete group.dataset.motionTabs;
    });
    doc.removeEventListener("click", click, true);
    doc.removeEventListener("submit", submit, true);
    doc.removeEventListener("pointerdown", pointerDown, true);
    doc.removeEventListener("pointermove", pointerMove, true);
    doc.removeEventListener("pointerup", pointerUp, true);
    doc.removeEventListener("pointercancel", pointerUp, true);
    doc.removeEventListener("keydown", keyDown, true);
    doc.removeEventListener("keyup", clearPress, true);
    doc.removeEventListener("input", schedule, true);
    doc.removeEventListener("change", schedule, true);
    doc.removeEventListener("scroll", schedule, true);
    doc.removeEventListener("timeupdate", schedule, true);
    win.removeEventListener("resize", schedule);
    win.removeEventListener("blur", pointerUp);
    win.removeEventListener("pagehide", stop);
    reduced.removeEventListener("change", motionPreference);
    delete root.dataset.motion;
    controllers.delete(win);
  };
  controllers.set(win, stop);
  win.addEventListener("pagehide", stop, { once: true });
  scan();
  return stop;
}
