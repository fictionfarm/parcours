// Slice authored ImageGen animation drawings, register complete cels, then encode
// on a 24 fps clock. Complete key poses and in-betweens share one canvas.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { animatedWebP } from "./animatedWebp.mjs";

const root = resolve("scripts/demo/assets/onboarding-v4");
const temporary = resolve("tmp/v6-home/v4-frames");
const actions = [
  "idle",
  "book",
  "croissant",
  "coffee",
  "flag",
  "tower",
  "wine",
];
const requested = process.argv
  .find((argument) => argument.startsWith("--only="))
  ?.slice(7)
  .split(",");
const selected = requested ?? actions;
const fps = 24;
const frameSize = 512;
const columns = 6;
const rows = 4;

function registration(image) {
  const cell = createCanvas(image.width / columns, image.height / rows);
  const context = cell.getContext("2d");
  context.drawImage(
    image,
    0,
    0,
    cell.width,
    cell.height,
    0,
    0,
    cell.width,
    cell.height,
  );
  const pixels = context.getImageData(0, 0, cell.width, cell.height).data;
  let left = cell.width,
    top = cell.height,
    right = 0,
    bottom = 0;
  for (let y = 0; y < cell.height; y++) {
    for (let x = 0; x < cell.width; x++) {
      if (pixels[(y * cell.width + x) * 4 + 3] <= 230) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (right <= left || bottom <= top)
    throw new Error("Missing opaque character in first cel");
  return {
    center: (left + right) / 2,
    baseline: bottom,
    scaleX: 320 / (right - left + 1),
    scaleY: 365 / (bottom - top + 1),
  };
}

function renderCel(image, index, anchor) {
  const cellWidth = image.width / columns,
    cellHeight = image.height / rows;
  const cell = createCanvas(cellWidth, cellHeight);
  cell
    .getContext("2d")
    .drawImage(
      image,
      (index % columns) * cellWidth,
      Math.floor(index / columns) * cellHeight,
      cellWidth,
      cellHeight,
      0,
      0,
      cellWidth,
      cellHeight,
    );
  const canvas = createCanvas(frameSize, frameSize),
    context = canvas.getContext("2d");
  context.drawImage(
    cell,
    256 - anchor.center * anchor.scaleX,
    450 - anchor.baseline * anchor.scaleY,
    cellWidth * anchor.scaleX,
    cellHeight * anchor.scaleY,
  );
  return canvas;
}

const holds = {
  idle: { 0: 4, 3: 1, 4: 1, 6: 3, 8: 1, 9: 1, 12: 3, 16: 1, 17: 1, 23: 4 },
  book: {
    0: 3,
    3: 1,
    4: 1,
    7: 1,
    8: 1,
    10: 4,
    11: 4,
    12: 3,
    14: 3,
    15: 3,
    18: 1,
    19: 1,
    23: 4,
  },
  croissant: {
    0: 3,
    3: 1,
    4: 1,
    7: 1,
    8: 1,
    12: 4,
    13: 4,
    14: 3,
    15: 3,
    23: 3,
  },
  coffee: {
    0: 3,
    3: 1,
    4: 1,
    7: 1,
    8: 1,
    10: 3,
    11: 3,
    13: 1,
    14: 3,
    17: 4,
    23: 4,
  },
  flag: { 0: 3, 3: 1, 4: 1, 7: 1, 8: 1, 10: 3, 17: 3, 23: 4 },
  tower: {
    0: 3,
    3: 1,
    4: 1,
    7: 1,
    8: 1,
    10: 4,
    12: 3,
    13: 1,
    14: 1,
    16: 4,
    17: 3,
    23: 4,
  },
  wine: {
    0: 3,
    3: 1,
    4: 1,
    7: 1,
    8: 1,
    10: 3,
    11: 3,
    13: 1,
    15: 1,
    17: 3,
    18: 3,
    23: 4,
  },
};

await mkdir(root + "/clips", { recursive: true });
await mkdir(temporary, { recursive: true });
const idleSheet = await loadImage(root + "/sheets/idle.png");
const neutral = renderCel(idleSheet, 0, registration(idleSheet)).toBuffer(
  "image/png",
);
await writeFile(root + "/idle.png", neutral);
const neutralImage = await loadImage(neutral);
const metadata = [];
let combinedIndex = 0;
const combinedFrames = [];
const combined = temporary + "/combined";
await mkdir(combined, { recursive: true });

for (const action of selected) {
  if (!actions.includes(action)) throw new Error(`Unknown action ${action}`);
  const sheetData = await readFile(root + `/sheets/${action}.png`);
  const sheet = await loadImage(sheetData),
    anchor = registration(sheet);
  if (sheet.width % columns || sheet.height % rows)
    throw new Error(`Non-integral grid for ${action}`);
  const directory = temporary + "/" + action;
  await mkdir(directory, { recursive: true });
  const contact = createCanvas(6 * 256, 4 * 256),
    contactContext = contact.getContext("2d");
  contactContext.fillStyle = "#f6f3ec";
  contactContext.fillRect(0, 0, contact.width, contact.height);
  let timelineFrames = 0;
  const frames = [];
  const hashes = new Set();
  for (let index = 0; index < 24; index++) {
    // Every segment starts and ends at the same genuinely drawn idle cel.
    const cel =
      index === 0 || index === 23
        ? neutralImage
        : renderCel(sheet, index, anchor);
    const buffer =
      index === 0 || index === 23 ? neutral : cel.toBuffer("image/png");
    hashes.add(createHash("sha256").update(buffer).digest("hex"));
    contactContext.drawImage(
      cel,
      (index % 6) * 256,
      Math.floor(index / 6) * 256,
      256,
      256,
    );
    const repeat = holds[action][index] ?? 2;
    const fullCel = createCanvas(frameSize, frameSize);
    fullCel.getContext("2d").drawImage(cel, 0, 0);
    frames.push({ webp: fullCel.toBuffer("image/webp", 82), hold: repeat });
    for (let count = 0; count < repeat; count++) {
      await writeFile(
        `${directory}/${String(timelineFrames++).padStart(4, "0")}.png`,
        buffer,
      );
      if (!requested)
        await writeFile(
          `${combined}/${String(combinedIndex++).padStart(4, "0")}.png`,
          buffer,
        );
    }
  }
  await writeFile(
    `${temporary}/${action}-contact.png`,
    contact.toBuffer("image/png"),
  );
  const destination = root + `/clips/${action}.webp`;
  await writeFile(destination, animatedWebP(frames));
  combinedFrames.push(...frames);
  const output = await readFile(destination);
  metadata.push({
    action,
    sourceCels: 24,
    distinctCels: hashes.size,
    webpFrames: frames.length,
    timelineFrames,
    fps,
    seconds: timelineFrames / fps,
    bytes: output.length,
    file: `clips/${action}.webp`,
    sheetSha256: createHash("sha256").update(sheetData).digest("hex"),
  });
}

if (!requested) {
  await writeFile(root + "/loop.webp", animatedWebP(combinedFrames));
  const loop = await readFile(root + "/loop.webp");
  const tutorials = [];
  for (const name of [
    "welcome",
    "ai",
    "speech",
    "transcription",
    "daily",
    "library",
    "practice",
    "reading",
    "exam-radio",
    "complete",
  ]) {
    const image = await loadImage(
      resolve(`scripts/demo/assets/tutorials/${name}.png`),
    );
    const canvas = createCanvas(960, 720);
    canvas.getContext("2d").drawImage(image, 0, 0, 960, 720);
    const buffer = canvas.toBuffer("image/webp", 90);
    const file = `scripts/demo/assets/tutorials/${name}.webp`;
    await writeFile(resolve(file), buffer);
    tutorials.push({ file, width: 960, height: 720, bytes: buffer.length });
  }
  await writeFile(
    root + "/manifest.json",
    JSON.stringify(
      {
        fps,
        frameSize,
        columns,
        rows,
        segments: metadata,
        loop: {
          file: "loop.webp",
          webpFrames: combinedFrames.length,
          timelineFrames: combinedIndex,
          seconds: combinedIndex / fps,
          bytes: loop.length,
        },
        tutorials,
        join: "Shared registered neutral cel at every segment boundary; source key cels held on ones/twos with acting holds.",
      },
      null,
      2,
    ) + "\n",
  );
}
console.log(JSON.stringify(metadata, null, 2));
