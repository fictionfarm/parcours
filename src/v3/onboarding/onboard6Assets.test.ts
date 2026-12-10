// @vitest-environment node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { expect, it } from 'vitest';
import { readCelFile, standaloneCel } from './pigFrames';
import { SFX_PEAK, SFX_SECONDS, type PigCue } from './pigSfx';

const root='scripts/demo/assets/onboarding-v5/r6/';
// The retired pig prototype's source assets stay out of the repository (scripts/demo/assets),
// so the tests that read them run only on a machine that still has them.
const present=existsSync(root+'manifest.json');
const local=it.skipIf(!present);
interface Manifest {
  fps:number; frames:number; seconds:number; frameSize:number; sourceCels:number;
  loop:{file:string;bytes:number;sha256:string};
  segments:{action:string;startFrame:number;frames:number;seconds:number}[];
  sound:{masterGain:number;cues:(PigCue & {keyCel:{phase:string;cel:number}})[]};
}
interface Audit {
  loopSha256:string; jumps:unknown[];leftHits:unknown[];
  frames:{frame:number;bodyHeight:number;scale:number;footAnchor:{x:number;y:number};leftFragmentsAfter:unknown[]}[];
  sourceFrames:{phase:string;cel:number;frame:number}[];
}
const manifest=(present?JSON.parse(readFileSync(root+'manifest.json','utf8')):undefined) as Manifest;
const audit=(present?JSON.parse(readFileSync(root+'frame-audit.json','utf8')):undefined) as Audit;
const encoded=present?readFileSync(root+manifest.loop.file):Buffer.alloc(0);
const file=(present?readCelFile(encoded.buffer.slice(encoded.byteOffset,encoded.byteOffset+encoded.byteLength)):undefined) as ReturnType<typeof readCelFile>;
const hash=createHash('sha256').update(encoded).digest('hex');

local('ships a 48 second, 24fps viewport-replacing loop below 20 MB',()=>{
  expect([manifest.fps,manifest.frames,manifest.frameSize,manifest.seconds]).toEqual([24,1152,384,48]);
  expect(file.slices).toHaveLength(1152);
  expect(encoded.length).toBe(manifest.loop.bytes);
  expect(encoded.length).toBeLessThanOrEqual(20_000_000);
  expect(hash).toBe(manifest.loop.sha256);
  expect(hash).toBe(audit.loopSha256);
  let duration=0;
  for(const slice of file.slices){const ms=encoded.readUIntLE(slice.start-4,3);expect([41,42]).toContain(ms);duration+=ms;}
  expect(duration).toBe(48000);
  expect(manifest.segments).toHaveLength(8);
  manifest.segments.forEach((segment,index)=>expect([segment.startFrame,segment.frames,segment.seconds]).toEqual([index*144,144,6]));
  expect(manifest.sourceCels).toBeGreaterThan(500);
  const unique=new Set(file.slices.map(slice=>createHash('sha256').update(encoded.subarray(slice.start,slice.end)).digest('hex')));
  expect(unique.size).toBeGreaterThan(800);
});

local('binds the complete body/edge audit to the actual encoded loop, including its seam',()=>{
  expect(audit.frames).toHaveLength(1152);
  expect(audit.jumps).toEqual([]);expect(audit.leftHits).toEqual([]);
  audit.frames.forEach((row,index)=>{
    expect(row.frame).toBe(index);
    expect(row.scale).toBeCloseTo(1.3875,8);
    expect(row.footAnchor).toEqual({x:192,y:337.5});
    expect(row.leftFragmentsAfter).toEqual([]);
    const previous=audit.frames[(index+1151)%1152];
    expect(Math.abs(row.bodyHeight-previous.bodyHeight)/previous.bodyHeight).toBeLessThanOrEqual(.04);
  });
  expect(readFileSync(root+'body-heights.csv','utf8').trim().split('\n')).toHaveLength(1153);
});

local('decodes standalone cels and preserves a complete still for reduced motion/loading',async()=>{
  for(const index of [0,143,288,575,719,863,1007,1151]){
    const image=await loadImage(Buffer.from(standaloneCel(file,index)));
    expect([image.width,image.height]).toEqual([384,384]);
  }
  const idle=await loadImage(root+'idle.png');
  expect([idle.width,idle.height]).toEqual([384,384]);
  const canvas=createCanvas(384,384),context=canvas.getContext('2d');context.drawImage(idle,0,0);
  expect(context.getImageData(0,0,1,1).data[3]).toBe(0);
});

local('keys every sound to its selected painted cel and keeps original PCM short and quiet',()=>{
  const timing=JSON.parse(readFileSync(root+'key-cel-timing.json','utf8')) as {sourceTimes:number[];gaps:number[]};
  expect(timing.gaps.reduce((sum,gap)=>sum+gap,0)).toBe(1152);
  expect(manifest.sound.cues).toHaveLength(39);
  for(const cue of manifest.sound.cues){
    const row=audit.sourceFrames.find(row=>row.phase===cue.keyCel.phase&&row.cel===cue.keyCel.cel);
    expect(row).toBeDefined();expect(cue.frame).toBe(timing.sourceTimes[row!.frame]);
    expect(cue.frame).toBeGreaterThanOrEqual(0);expect(cue.frame).toBeLessThan(1152);
    expect(cue.sound in SFX_SECONDS).toBe(true);
  }
  const sounds=JSON.parse(readFileSync(root+'sfx-manifest.json','utf8')) as {mixedPeak:number;sounds:{name:string;seconds:number}[]};
  expect(sounds.mixedPeak).toBeLessThanOrEqual(SFX_PEAK+1e-7);
  for(const sound of sounds.sounds){
    const wav=readFileSync('scripts/demo/assets/onboarding-v5/sfx/'+sound.name+'.wav');
    expect(wav.toString('ascii',0,4)).toBe('RIFF');expect(wav.toString('ascii',8,12)).toBe('WAVE');
    expect((wav.length-44)/2/wav.readUInt32LE(24)).toBeLessThanOrEqual(.6);
    let peak=0;for(let at=44;at<wav.length;at+=2)peak=Math.max(peak,Math.abs(wav.readInt16LE(at)/32767));
    expect(peak).toBeCloseTo(SFX_PEAK,4);
  }
});
