import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { noSymlinks } from '../textbooks/paths.mjs'
import { ExamError } from './content.mjs'

function validateRecording(bytes) {
  if (bytes.length < 44 || bytes.length > 60_000_000 || bytes.length % 2 !== 0 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE' || bytes.readUInt16LE(20) !== 1 || bytes.readUInt16LE(22) !== 1 || bytes.readUInt32LE(24) !== 16000 || bytes.readUInt16LE(34) !== 16 || bytes.readUInt32LE(40) !== bytes.length - 44) throw new ExamError('录音格式无效。')
}
export async function saveExamRecording(directory, bytes) {
  validateRecording(bytes)
  const recording = `${randomUUID()}.wav`, root = join(directory, 'recordings')
  await noSymlinks(root, { missing: true }); await mkdir(root, { recursive: true })
  await writeFile(join(root, recording), bytes, { flag: 'wx', mode: 0o600 })
  return recording
}

// Stored recordings use PCM16; the existing local Whisper interface expects Float32.
// Convert in memory and preserve the saved recording byte-for-byte.
export function recordingForTranscription(bytes) {
  validateRecording(bytes)
  const count = (bytes.length - 44) / 2, output = Buffer.alloc(44 + count * 4)
  output.write('RIFF', 0); output.writeUInt32LE(output.length - 8, 4); output.write('WAVE', 8)
  output.write('fmt ', 12); output.writeUInt32LE(16, 16); output.writeUInt16LE(3, 20); output.writeUInt16LE(1, 22)
  output.writeUInt32LE(16000, 24); output.writeUInt32LE(64000, 28); output.writeUInt16LE(4, 32); output.writeUInt16LE(32, 34)
  output.write('data', 36); output.writeUInt32LE(count * 4, 40)
  for (let i = 0; i < count; i++) { const sample = bytes.readInt16LE(44 + i * 2); output.writeFloatLE(sample / (sample < 0 ? 32768 : 32767), 44 + i * 4) }
  return output
}
