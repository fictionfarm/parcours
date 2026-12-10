/** Nine cached map tiles. Resizing only moves/stretches feImage tiles; it does
 * not regenerate the displacement field or its encoded pixel assets. */
const NS = "http://www.w3.org/2000/svg";
const tiles = new Map<
  string,
  Promise<{ url: string; width: number; height: number }>
>();
let sequence = 0;
interface Corner {
  x: number;
  y: number;
}
export function lensSupported(userAgent: string, supportsURL: boolean) {
  return (
    supportsURL &&
    /(?:Chrome|Chromium|Edg)\//u.test(userAgent) &&
    !/(?:Firefox|FxiOS|CriOS|OPiOS)\//u.test(userAgent)
  );
}
export function lensRim(width: number, height: number) {
  return Math.max(4, Math.min(44, Math.min(width, height) / 3.5));
}
export function rimOffset(distance: number, rim: number) {
  return 1.1 * rim * Math.max(0, 1 - distance / rim) ** 2.6;
}
function mapTile(kind: string, rim: number, radius: Corner, doc: Document) {
  const key = `${kind}:${rim.toFixed(2)}:${radius.x.toFixed(2)}:${radius.y.toFixed(2)}`;
  let promise = tiles.get(key);
  if (promise) return promise;
  promise = (async () => {
    const corner = kind.length === 2,
      width = corner
        ? Math.ceil(Math.max(rim, radius.x))
        : kind === "l" || kind === "r"
          ? Math.ceil(rim)
          : 1;
    const height = corner
      ? Math.ceil(Math.max(rim, radius.y))
      : kind === "t" || kind === "b"
        ? Math.ceil(rim)
        : 1;
    const canvas = doc.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("没有可用的透镜画布");
    const pixels = context.createImageData(width, height),
      maxOffset = 1.1 * rim;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const px = kind.includes("r") ? width - x - 0.5 : x + 0.5,
          py = kind.includes("b") ? height - y - 0.5 : y + 0.5;
        let distance = kind === "l" || kind === "r" ? px : py,
          nx = kind === "l" ? 1 : kind === "r" ? -1 : 0,
          ny = kind === "t" ? 1 : kind === "b" ? -1 : 0;
        if (corner) {
          if (px < radius.x && py < radius.y && radius.x > 0 && radius.y > 0) {
            const dx = radius.x - px,
              dy = radius.y - py,
              radial = Math.hypot(dx / radius.x, dy / radius.y);
            distance = (1 - radial) * Math.min(radius.x, radius.y);
            const gx = dx / radius.x ** 2,
              gy = dy / radius.y ** 2,
              norm = Math.hypot(gx, gy) || 1;
            nx = (gx / norm) * (kind.includes("r") ? -1 : 1);
            ny = (gy / norm) * (kind.includes("b") ? -1 : 1);
          } else {
            distance = Math.min(px, py);
            nx = px < py ? (kind.includes("r") ? -1 : 1) : 0;
            ny = py <= px ? (kind.includes("b") ? -1 : 1) : 0;
          }
        }
        const offset = distance < 0 ? 0 : rimOffset(distance, rim),
          index = (y * width + x) * 4;
        pixels.data[index] = Math.round(
          128 + ((nx * offset) / (2 * maxOffset)) * 254,
        );
        pixels.data[index + 1] = Math.round(
          128 + ((ny * offset) / (2 * maxOffset)) * 254,
        );
        pixels.data[index + 2] = 128;
        pixels.data[index + 3] = 255;
      }
    context.putImageData(pixels, 0, 0);
    const url = canvas.toDataURL("image/png"),
      image = doc.createElement("img");
    image.src = url;
    await image.decode();
    return { url, width, height };
  })();
  tiles.set(key, promise);
  void promise.catch(() => tiles.delete(key));
  return promise;
}
function radius(value: string): Corner {
  const values = value.split(/\s+/u).map(Number.parseFloat);
  return {
    x: Number.isFinite(values[0]) ? values[0] : 0,
    y: Number.isFinite(values[1]) ? values[1] : values[0] || 0,
  };
}
function svgElement<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  name: K,
  attributes: Record<string, string | number>,
) {
  const element = doc.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes))
    element.setAttribute(key, String(value));
  return element;
}
export interface GlassLens {
  resize: (width: number, height: number) => void;
  dispose: () => void;
}
export async function attachGlassLens(target: HTMLElement): Promise<GlassLens> {
  const doc = target.ownerDocument,
    style = doc.defaultView!.getComputedStyle(target),
    rect = target.getBoundingClientRect(),
    rim = lensRim(rect.width, rect.height);
  const corners = [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ].map(radius);
  const kinds = ["tl", "tr", "br", "bl", "t", "r", "b", "l"];
  const maps = await Promise.all(
    kinds.map((kind, index) =>
      mapTile(kind, rim, corners[index] ?? { x: 0, y: 0 }, doc),
    ),
  );
  const id = `benjour-glass-lens-${++sequence}`,
    svg = svgElement(doc, "svg", {
      width: 0,
      height: 0,
      "aria-hidden": "true",
      focusable: "false",
    });
  svg.style.position = "absolute";
  svg.style.pointerEvents = "none";
  const defs = svgElement(doc, "defs", {}),
    filter = svgElement(doc, "filter", {
      id,
      filterUnits: "userSpaceOnUse",
      primitiveUnits: "userSpaceOnUse",
      x: 0,
      y: 0,
      "color-interpolation-filters": "sRGB",
    });
  const neutral = svgElement(doc, "feFlood", {
    "flood-color": "rgb(128 128 128)",
    result: "neutral",
  });
  filter.append(neutral);
  const images = maps.map((map, index) => {
    const image = svgElement(doc, "feImage", {
      href: map.url,
      result: `tile${index}`,
      preserveAspectRatio: "none",
    });
    filter.append(image);
    return image;
  });
  const merge = svgElement(doc, "feMerge", { result: "rim-map" });
  merge.append(svgElement(doc, "feMergeNode", { in: "neutral" }));
  maps.forEach((_, index) =>
    merge.append(svgElement(doc, "feMergeNode", { in: `tile${index}` })),
  );
  filter.append(merge);
  const split = rim > Math.min(rect.width, rect.height) / 4 ? 0.08 : 0.15;
  const scales = [1 + split, 1, 1 - split];
  scales.forEach((factor, index) => {
    filter.append(
      svgElement(doc, "feDisplacementMap", {
        in: "SourceGraphic",
        in2: "rim-map",
        scale: 2 * 1.1 * rim * factor,
        xChannelSelector: "R",
        yChannelSelector: "G",
        result: `bend${index}`,
      }),
    );
    const matrix = Array(20).fill(0) as number[];
    matrix[index * 5 + index] = 1;
    matrix[18] = 1;
    filter.append(
      svgElement(doc, "feColorMatrix", {
        in: `bend${index}`,
        type: "matrix",
        values: matrix.join(" "),
        result: `channel${index}`,
      }),
    );
  });
  filter.append(
    svgElement(doc, "feBlend", {
      in: "channel0",
      in2: "channel1",
      mode: "screen",
      result: "red-green",
    }),
  );
  filter.append(
    svgElement(doc, "feBlend", {
      in: "red-green",
      in2: "channel2",
      mode: "screen",
    }),
  );
  defs.append(filter);
  svg.append(defs);
  const resize = (width: number, height: number) => {
    filter.setAttribute("width", String(width));
    filter.setAttribute("height", String(height));
    const placements = [
      [0, 0, maps[0].width, maps[0].height],
      [width - maps[1].width, 0, maps[1].width, maps[1].height],
      [
        width - maps[2].width,
        height - maps[2].height,
        maps[2].width,
        maps[2].height,
      ],
      [0, height - maps[3].height, maps[3].width, maps[3].height],
      [maps[0].width, 0, width - maps[0].width - maps[1].width, maps[4].height],
      [
        width - maps[5].width,
        maps[1].height,
        maps[5].width,
        height - maps[1].height - maps[2].height,
      ],
      [
        maps[3].width,
        height - maps[6].height,
        width - maps[3].width - maps[2].width,
        maps[6].height,
      ],
      [
        0,
        maps[0].height,
        maps[7].width,
        height - maps[0].height - maps[3].height,
      ],
    ];
    placements.forEach((values, index) =>
      ["x", "y", "width", "height"].forEach((name, n) =>
        images[index].setAttribute(
          name,
          String(n > 1 ? Math.max(0, values[n]) : values[n]),
        ),
      ),
    );
  };
  resize(rect.width, rect.height);
  doc.body.append(svg);
  target.style.setProperty("--ui-glass-lens", `url(#${id})`);
  target.dataset.uiGlassLens = "on";
  return {
    resize,
    dispose: () => {
      target.style.removeProperty("--ui-glass-lens");
      delete target.dataset.uiGlassLens;
      svg.remove();
    },
  };
}
