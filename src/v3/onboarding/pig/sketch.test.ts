// @vitest-environment node
import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import {
  inspectEyes,
  flagMayCoverEyes,
  propEyePixels,
  headWidthRatio,
} from "./sketchAudit";
import { LOOP, poseAt } from "./story";
import {
  FPS,
  FRAME_COUNT,
  SIZE,
  drawSketchFrame,
  drawPropMask,
  drawEarAttachmentMask,
  drawFaceAuditFrame,
  FLAG_FACE_COVER,
  frameAt,
  overlaps,
  sketchScene,
} from "./sketch";

function stage() {
  const canvas = createCanvas(480, 480);
  const context = canvas.getContext("2d");
  context.scale(480 / SIZE, 480 / SIZE);
  return { canvas, context: context as unknown as CanvasRenderingContext2D };
}

/**
 * Whether any pixel's alpha is above half. A plain loop over the alpha bytes: « .some » with a callback on
 * every byte of 2400 full masks took 3–4 s here and over 30 s on a loaded CI runner with coverage.
 */
function anyOpaque(data: Uint8ClampedArray) {
  for (let i = 3; i < data.length; i += 4) if (data[i] > 128) return true;
  return false;
}

describe("Benjour hand-drawn frames", () => {
  it("quantizes the browser clock to the same 1200 export frames", () => {
    expect(FRAME_COUNT).toBe(1200);
    for (let frame = 0; frame < FRAME_COUNT; frame++) {
      expect(frameAt(frame / FPS)).toBe(frame);
      expect(frameAt(frame / FPS + 0.039)).toBe(frame);
    }
    expect(frameAt(LOOP)).toBe(0);
    expect(frameAt(-0.04)).toBe(1199);
  });

  it("keeps a single held prop away from both eyes throughout the film", () => {
    const { context: mask } = stage();
    for (let frame = 0; frame < FRAME_COUNT; frame++) {
      const scene = sketchScene(poseAt(frame / FPS), frame);
      expect(scene.props.length).toBeLessThanOrEqual(1);
      for (const prop of scene.props) {
        const permitted = prop.kind === "flag" && flagMayCoverEyes(scene);
        if (!permitted) {
          if (prop.behind) {
            drawPropMask(mask, scene, prop);
            expect(
              propEyePixels(mask.getImageData(0, 0, 480, 480).data, 480, scene),
              "visible eye overlap at " + frame,
            ).toBe(0);
          } else
            for (const eye of scene.eyes)
              expect(
                overlaps(prop.bound, eye.box),
                "eye overlap at " + frame,
              ).toBe(false);
        }
        if (!prop.grounded) {
          for (const grip of prop.grips) {
            expect(
              scene.hands.some(
                (hand) =>
                  Math.hypot(hand.end.x - grip.x, hand.end.y - grip.y) < 0.01,
              ),
              "missing grip at " + frame,
            ).toBe(true);
          }
        }
      }
      if (frame / FPS >= 10.25 && frame / FPS <= 16)
        expect(scene.props[0].grips).toHaveLength(2);
    }
  });

  it("keeps solid eyes on the tan forehead in all 1200 frames", () => {
    const { context } = stage();
    for (let frame = 0; frame < FRAME_COUNT; frame++) {
      const scene = drawSketchFrame(context, frame, "#FFFFFF");
      if (flagMayCoverEyes(scene)) drawFaceAuditFrame(context, scene);
      const pixels = context.getImageData(0, 0, 480, 480).data;
      const check = inspectEyes(pixels, 480, scene);
      expect(check.brightPixels, "eye light at " + frame).toBe(0);
      for (const ratio of check.bodyRatios)
        expect(ratio, "dark eye surround at " + frame).toBeGreaterThanOrEqual(
          0.6,
        );
      for (const eye of scene.eyes.filter((eye) => !eye.closed)) {
        const index =
          (Math.round((eye.center.y * 480) / SIZE) * 480 +
            Math.round((eye.center.x * 480) / SIZE)) *
          4;
        expect(
          [...pixels.slice(index, index + 3)],
          "solid black eye at " + frame,
        ).toEqual([17, 17, 17]);
      }
    }
  }, 30000);

  it("detects a dark ring without counting the black pupil as surround", () => {
    const { context } = stage(),
      scene = sketchScene(poseAt(4.8), 120);
    context.fillStyle = "#DCA87C";
    context.fillRect(0, 0, SIZE, SIZE);
    for (const eye of scene.eyes) {
      context.beginPath();
      context.arc(eye.center.x, eye.center.y, eye.radius, 0, Math.PI * 2);
      context.fillStyle = "#111111";
      context.fill();
    }
    const good = inspectEyes(
      context.getImageData(0, 0, 480, 480).data,
      480,
      scene,
    );
    expect(good.bodyRatios.every((r) => r > 0.95)).toBe(true);
    context.fillStyle = "#72594D";
    context.fillRect(0, 0, SIZE, SIZE);
    expect(
      inspectEyes(context.getImageData(0, 0, 480, 480).data, 480, scene)
        .bodyRatios,
    ).toEqual([0, 0]);
  });

  it("matches the neutral face proportions and keeps a short separate forehead blaze", () => {
    const scene = sketchScene(poseAt(4.8), 120);
    const bodyWidth = scene.bodyBounds.right - scene.bodyBounds.left;
    const mask = {
      left: Math.min(...scene.mask.map((p) => p.x)),
      right: Math.max(...scene.mask.map((p) => p.x)),
      top: Math.min(...scene.mask.map((p) => p.y)),
    };
    expect((mask.right - mask.left) / bodyWidth).toBeGreaterThanOrEqual(0.55);
    expect((mask.right - mask.left) / bodyWidth).toBeLessThanOrEqual(0.65);
    const topFraction =
      (mask.top - scene.bodyBounds.top) /
      (scene.bodyBounds.bottom - scene.bodyBounds.top);
    expect(topFraction).toBeGreaterThanOrEqual(0.3);
    expect(topFraction).toBeLessThanOrEqual(0.35);
    const spacing =
      (scene.eyes[1].center.x - scene.eyes[0].center.x) / bodyWidth;
    expect(spacing).toBeGreaterThanOrEqual(0.3);
    expect(spacing).toBeLessThanOrEqual(0.4);
    for (const eye of scene.eyes) {
      expect((eye.radius * 2) / bodyWidth).toBeGreaterThanOrEqual(0.04);
      expect((eye.radius * 2) / bodyWidth).toBeLessThanOrEqual(0.05);
      expect(eye.center.y).toBeLessThan(mask.top);
    }
    const blazeTop = Math.max(
      scene.bodyBounds.top,
      Math.min(...scene.blaze.map((p) => p.y)),
    );
    const blazeBottom = Math.max(...scene.blaze.map((p) => p.y));
    const ratio = (blazeBottom - blazeTop) / (mask.top - scene.bodyBounds.top);
    expect(ratio).toBeGreaterThanOrEqual(0.4);
    expect(ratio).toBeLessThanOrEqual(0.6);
    expect(mask.top - blazeBottom).toBeGreaterThan(20);
  });

  it("keeps the rounded standing head broad and both ears attached in every frame", () => {
    const { context } = stage();
    for (let frame = 0; frame < FRAME_COUNT; frame++) {
      const scene = sketchScene(poseAt(frame / FPS), frame);
      if (scene.pose.sq >= 0.83)
        expect(
          headWidthRatio(scene).ratio,
          "narrow head at " + frame,
        ).toBeGreaterThanOrEqual(0.8);
      for (const ear of scene.ears) {
        drawEarAttachmentMask(context, scene, ear);
        expect(
          anyOpaque(context.getImageData(0, 0, 480, 480).data),
          "detached ear at " + frame,
        ).toBe(true);
      }
    }
    const s = sketchScene(poseAt(8.52), 213);
    expect(Math.abs(s.map(0, 1).x - s.map(0, 0).x)).toBeLessThan(20);
    drawEarAttachmentMask(
      context,
      s,
      s.ears[1].map((p) => ({ x: p.x + SIZE, y: p.y })),
    );
    expect(
      context.getImageData(0, 0, 480, 480).data.every((v) => v === 0),
    ).toBe(true);
  }, 30000);

  it("covers both eyes with the single flag, then peeks within a bounded exemption", () => {
    const { context } = stage();
    expect(FLAG_FACE_COVER).toEqual({ first: 819, last: 862 });
    for (const frame of [818, 863])
      expect(flagMayCoverEyes(sketchScene(poseAt(frame / FPS), frame))).toBe(
        false,
      );
    for (const time of [33, 33.5, 34.12]) {
      const scene = drawSketchFrame(context, frameAt(time), "white");
      expect(scene.props).toHaveLength(1);
      expect(flagMayCoverEyes(scene)).toBe(true);
      drawPropMask(context, scene, scene.props[0]);
      const data = context.getImageData(0, 0, 480, 480).data;
      for (const e of scene.eyes) {
        const i =
          (Math.round((e.center.y * 480) / SIZE) * 480 +
            Math.round((e.center.x * 480) / SIZE)) *
          4;
        expect(data[i]).toBe(255);
        expect(data[i + 3]).toBe(255);
      }
    }
    const peek = drawSketchFrame(context, frameAt(34.48), "white");
    const data = context.getImageData(0, 0, 480, 480).data;
    for (const e of peek.eyes) {
      const i =
        (Math.round((e.center.y * 480) / SIZE) * 480 +
          Math.round((e.center.x * 480) / SIZE)) *
        4;
      expect([...data.slice(i, i + 3)]).toEqual([17, 17, 17]);
    }
    const unrelated = sketchScene(poseAt(25.24), 631);
    unrelated.frame = 830;
    expect(flagMayCoverEyes(unrelated)).toBe(false);
  });

  it("leans the tower over the head before the dodge and reaches it for the poke", () => {
    const upright = sketchScene(poseAt(38.8), 970),
      falling = sketchScene(poseAt(39.36), 984);
    expect(upright.props[0].behind).toBe(true);
    expect(upright.props[0].bound.top).toBeLessThan(
      upright.bodyBounds.top - 80,
    );
    expect(falling.props[0].polygon[3].x).toBeLessThan(
      upright.props[0].polygon[3].x - 100,
    );
    const poke = sketchScene(poseAt(40.65), frameAt(40.65));
    const a = poke.props[0].polygon[5],
      b = poke.props[0].polygon[6],
      hand = poke.hands[1].end;
    const t =
      ((hand.x - a.x) * (b.x - a.x) + (hand.y - a.y) * (b.y - a.y)) /
      ((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
    expect(
      Math.hypot(
        hand.x - a.x - t * (b.x - a.x),
        hand.y - a.y - t * (b.y - a.y),
      ),
    ).toBeLessThan(4);
  });

  it("touches the mouth with the pastry or cup rim and raises the toast above the eyes", () => {
    for (const time of [17.76, 18.96, 22.2, 25.24, 28.4, 45.24]) {
      const frame = frameAt(time),
        scene = sketchScene(poseAt(frame / FPS), frame);
      const edge = scene.props[0].polygon[0];
      expect(
        Math.hypot(edge.x - scene.mouth.x - 5, edge.y - scene.mouth.y - 1),
        "mouth contact at " + time,
      ).toBeLessThan(2);
    }
    const toast = sketchScene(poseAt(44.5), frameAt(44.5));
    expect(toast.props[0].bound.top).toBeLessThan(
      Math.min(...toast.eyes.map((e) => e.box.top)) - 50,
    );
    expect(toast.props[0].bound.left).toBeGreaterThan(
      Math.max(...toast.eyes.map((e) => e.box.right)),
    );
  });

  it("is pixel deterministic across unrelated draws and wraps exactly", () => {
    const { context } = stage();
    for (const frame of [0, 93, 160, 339, 504, 660, 835, 984, 1145, 1199]) {
      drawSketchFrame(context, frame, "#FFFFFF");
      const first = Buffer.from(context.getImageData(0, 0, 480, 480).data);
      drawSketchFrame(context, 251, "#FFFFFF");
      drawSketchFrame(context, frame, "#FFFFFF");
      expect(
        Buffer.from(context.getImageData(0, 0, 480, 480).data).equals(first),
      ).toBe(true);
    }
    drawSketchFrame(context, 0, "#FFFFFF");
    const start = Buffer.from(context.getImageData(0, 0, 480, 480).data);
    drawSketchFrame(context, FRAME_COUNT, "#FFFFFF");
    expect(
      Buffer.from(context.getImageData(0, 0, 480, 480).data).equals(start),
    ).toBe(true);
  });

  it("rebuilds the bent silhouette instead of rigidly rotating the standing body", () => {
    const standing = sketchScene(poseAt(19.6), 490);
    const diving = sketchScene(poseAt(20.4), 510);
    const midpointBend = (scene: typeof standing) => {
      const a = scene.map(0, 0),
        b = scene.map(0, 0.5),
        c = scene.map(0, 1);
      return Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    };
    expect(midpointBend(diving)).toBeGreaterThan(500);
    expect(diving.bodyBounds.bottom - diving.bodyBounds.top).toBeLessThan(
      standing.bodyBounds.bottom - standing.bodyBounds.top,
    );
    expect(sketchScene(poseAt(10), 250).seed).toBe(
      sketchScene(poseAt(10.04), 251).seed,
    );
  });
});
