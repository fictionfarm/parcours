import { FLAG_FACE_COVER, SIZE, type SketchScene } from "./sketch";

/** Inspect actual pixels. The annulus excludes the black eye itself. */
export function inspectEyes(
  data: Uint8ClampedArray,
  width: number,
  scene: SketchScene,
) {
  const scale = width / SIZE;
  let brightPixels = 0;
  const bodyRatios: number[] = [];
  for (const eye of scene.eyes) {
    const { center, radius, box } = eye;
    for (
      let y = Math.ceil(box.top * scale);
      y <= Math.floor(box.bottom * scale);
      y++
    ) {
      for (
        let x = Math.ceil(box.left * scale);
        x <= Math.floor(box.right * scale);
        x++
      ) {
        const i = (y * width + x) * 4;
        const luminance =
          0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        // The new forehead layout legitimately exposes tan. White/glints remain forbidden.
        if (luminance > 176.8784) brightPixels++;
      }
    }
    if (eye.closed) continue;
    let body = 0,
      total = 0;
    const outer = radius * 1.8,
      inner = radius * 1.05;
    for (
      let y = Math.ceil((center.y - outer) * scale);
      y <= Math.floor((center.y + outer) * scale);
      y++
    ) {
      for (
        let x = Math.ceil((center.x - outer) * scale);
        x <= Math.floor((center.x + outer) * scale);
        x++
      ) {
        const distance = Math.hypot(
          (x + 0.5) / scale - center.x,
          (y + 0.5) / scale - center.y,
        );
        if (distance < inner || distance > outer) continue;
        total++;
        const i = (y * width + x) * 4;
        if (
          Math.abs(data[i] - 220) <= 8 &&
          Math.abs(data[i + 1] - 168) <= 8 &&
          Math.abs(data[i + 2] - 124) <= 8 &&
          data[i + 3] === 255
        )
          body++;
      }
    }
    bodyRatios.push(total ? body / total : 0);
  }
  return { brightPixels, bodyRatios };
}

/** Maximum scanline widths in the upper 40% and lower 25%, in the body's tilt frame. */
export function headWidthRatio(scene: SketchScene) {
  const c = Math.cos(scene.pose.rot),
    s = Math.sin(scene.pose.rot);
  const points = scene.body.map((p) => ({
    x: p.x * c + p.y * s,
    y: -p.x * s + p.y * c,
  }));
  const top = Math.min(...points.map((p) => p.y)),
    bottom = Math.max(...points.map((p) => p.y));
  let head = 0,
    base = 0;
  for (let i = 1; i < 200; i++) {
    if (i > 80 && i < 150) continue;
    const y = top + ((bottom - top) * i) / 200,
      intersections: number[] = [];
    for (let j = 0; j < points.length; j++) {
      const a = points[j],
        b = points[(j + 1) % points.length];
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y))
        intersections.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    if (intersections.length < 2) continue;
    const width = Math.max(...intersections) - Math.min(...intersections);
    if (i <= 80) head = Math.max(head, width);
    else base = Math.max(base, width);
  }
  return { head, base, ratio: head / base };
}

export function flagMayCoverEyes(scene: SketchScene) {
  return (
    scene.frame >= FLAG_FACE_COVER.first &&
    scene.frame <= FLAG_FACE_COVER.last &&
    scene.props.some((prop) => prop.kind === "flag")
  );
}

/** Check the painted ownership mask after occlusion, rather than empty space in its bounds. */
export function propEyePixels(
  data: Uint8ClampedArray,
  width: number,
  scene: SketchScene,
) {
  const scale = width / SIZE;
  let count = 0;
  for (const { box } of scene.eyes)
    for (
      let y = Math.ceil(box.top * scale);
      y <= Math.floor(box.bottom * scale);
      y++
    )
      for (
        let x = Math.ceil(box.left * scale);
        x <= Math.floor(box.right * scale);
        x++
      ) {
        const i = (y * width + x) * 4;
        if (data[i] > 128 && data[i + 3] > 128) count++;
      }
  return count;
}
