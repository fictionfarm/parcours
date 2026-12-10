function chunk(kind, data) {
  const header = Buffer.alloc(8);
  header.write(kind);
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data, Buffer.alloc(data.length % 2)]);
}

// The installed ffmpeg has no WebP encoder. Canvas already supplies libwebp
// still-image encoding. Mux its complete cels into the standard ANMF container.
export function animatedWebP(frames, frameSize = 512, loopCount = 0, fps = 24) {
  const extended = Buffer.alloc(10);
  extended[0] = 0x12; // Alpha and animation.
  extended.writeUIntLE(frameSize - 1, 4, 3);
  extended.writeUIntLE(frameSize - 1, 7, 3);
  const animation = Buffer.alloc(6);
  animation.writeUInt16LE(loopCount, 4);
  const chunks = [chunk("VP8X", extended), chunk("ANIM", animation)];
  let elapsed = 0;
  for (const frame of frames) {
    const imageChunks = [];
    for (let offset = 12; offset < frame.webp.length;) {
      const kind = frame.webp.toString("ascii", offset, offset + 4);
      const size = frame.webp.readUInt32LE(offset + 4);
      const end = offset + 8 + size + (size % 2);
      if (["ALPH", "VP8 ", "VP8L"].includes(kind))
        imageChunks.push(frame.webp.subarray(offset, end));
      offset = end;
    }
    if (!imageChunks.length)
      throw new Error("Canvas did not produce a WebP image");
    const header = Buffer.alloc(16);
    header.writeUIntLE(frameSize - 1, 6, 3);
    header.writeUIntLE(frameSize - 1, 9, 3);
    const start = Math.round((elapsed * 1000) / fps);
    elapsed += frame.hold;
    header.writeUIntLE(Math.round((elapsed * 1000) / fps) - start, 12, 3);
    header[15] = 2; // Replace the whole transparent canvas, without blending.
    chunks.push(chunk("ANMF", Buffer.concat([header, ...imageChunks])));
  }
  const body = Buffer.concat([Buffer.from("WEBP"), ...chunks]);
  const riff = Buffer.alloc(8);
  riff.write("RIFF");
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}
