import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFile, writeFile } from 'node:fs/promises';
import { bodyBounds, components } from './onboard6Pixels.mjs';

const SIZE=256, STEP=8, COLS=SIZE/STEP, CELLS=(COLS+1)**2;
function analyse(canvas) {
  const pixels=canvas.getContext('2d').getImageData(0,0,SIZE,SIZE).data;
  const body=bodyBounds(pixels,SIZE,SIZE), mask=new Uint8ClampedArray(pixels.length);
  const grey=new Float32Array(SIZE*SIZE),alpha=new Uint8Array(SIZE*SIZE);
  for(let p=0;p<grey.length;p++) {
    const i=p*4, r=pixels[i],g=pixels[i+1],b=pixels[i+2],a=pixels[i+3];
    grey[p]=(r*.3+g*.59+b*.11)*a/255;alpha[p]=a;
    if(a>200 && r>90 && r<150 && g>65 && g<115 && b>55 && b<105 && r/g>1.2 && r/g<1.5 && g/b>1.05 && g/b<1.32)mask[i+3]=255;
  }
  const muzzle=components(mask,SIZE,SIZE).result.find(p=>(p.left+p.right)/2>=64&&(p.left+p.right)/2<=192&&(p.right-p.left)>=(p.bottom-p.top)*.75);
  const dark=new Uint8ClampedArray(pixels.length);
  for(let i=0;i<pixels.length;i+=4)if(pixels[i]<95&&pixels[i+1]<95&&pixels[i+2]<95&&pixels[i+3]>200)dark[i+3]=255;
  const faceX=muzzle?(muzzle.left+muzzle.right)/2:128, faceY=muzzle?(muzzle.top+muzzle.bottom)/2:body.top+body.height*.4;
  const dots=components(dark,SIZE,SIZE).result.filter(part=>part.area>=5&&part.area<=120&&part.right-part.left>=2&&part.right-part.left<=12&&part.bottom-part.top>=2&&part.bottom-part.top<=12&&(part.top+part.bottom)/2<faceY&&(part.top+part.bottom)/2>body.top&&(part.left+part.right)/2>(muzzle?.left??faceX-50)-8&&(part.left+part.right)/2<(muzzle?.right??faceX+50)+8);
  const eyeX=dots.length?dots.reduce((sum,p)=>sum+(p.left+p.right)/2,0)/dots.length:faceX;
  const eyeY=dots.length?dots.reduce((sum,p)=>sum+(p.top+p.bottom)/2,0)/dots.length:faceY-body.height*.2;
  return {canvas,body,grey,alpha,faceX,faceY,eyeX,eyeY};
}
async function load(path) {
  const canvas=createCanvas(SIZE,SIZE);canvas.getContext('2d').drawImage(await loadImage(path),0,0);
  return analyse(canvas);
}
function projection(a,b,x,y) {
  const mappedX=x;
  const faceMapped=a.faceX;
  const headWeight=Math.exp(-(((x-a.faceX)/85)**4+((y-a.faceY)/75)**4));
  const shapeY=yy=>yy<a.body.top ? yy+b.body.top-a.body.top : yy>a.body.bottom ? yy+b.body.bottom-a.body.bottom : b.body.top+(yy-a.body.top)*b.body.height/a.body.height;
  let yy=shapeY(y);
  const eyeMapped=shapeY(a.eyeY), eyePeak=Math.max(a.body.top+8,Math.min(a.body.bottom-8,a.eyeY));
  const progress=y<eyePeak?(y-a.body.top)/(eyePeak-a.body.top):(a.body.bottom-y)/(a.body.bottom-eyePeak);
  const z=Math.max(0,Math.min(1,progress)), eyeWeight=z*z*(3-2*z)*Math.exp(-(((x-a.eyeX)/90)**4));
  const faceLimit=Math.max(6,Math.min(eyePeak-a.body.top,a.body.bottom-eyePeak)*.6);
  yy+=Math.max(-faceLimit,Math.min(faceLimit,b.eyeY-eyeMapped))*eyeWeight;
  return [mappedX+(b.faceX-faceMapped)*headWeight,yy];
}
function field(a,b) {
  const displacement=new Float32Array(CELLS*2),residual=new Float32Array(CELLS),confidence=new Float32Array(CELLS);
  for(let row=0;row<=COLS;row++) for(let column=0;column<=COLS;column++) {
    const index=row*(COLS+1)+column,x=column*STEP,y=row*STEP;
    if(!row||!column||row===COLS||column===COLS)continue;
    const [px,py]=projection(a,b,x,y);let best=Infinity,bestX=0;
    // Refine horizontal facial/contour placement; vertical motion follows the
    // actual body landmarks and cannot grow/shrink a frame to fit its props.
    for(let dx=-16;dx<=16;dx++) {
      let cost=Math.abs(dx)*.35;
      for(const oy of [-6,0,6])for(const ox of [-6,0,6]) {
        const source=(y+oy)*SIZE+x+ox,xx=Math.max(0,Math.min(255,Math.round(px+dx+ox))),yy=Math.max(0,Math.min(255,Math.round(py+oy))),target=yy*SIZE+xx;
        cost+=Math.abs(a.grey[source]-b.grey[target])+Math.abs(a.alpha[source]-b.alpha[target])*.65;
      }
      if(cost<best){best=cost;bestX=dx;}
    }
    displacement[index*2]=px-x;displacement[index*2+1]=py-y;residual[index]=bestX;
    let lo=255,hi=0;for(const oy of [-6,0,6])for(const ox of [-6,0,6]){const sample=a.grey[(y+oy)*SIZE+x+ox];lo=Math.min(lo,sample);hi=Math.max(hi,sample);}confidence[index]=Math.min(1,(hi-lo)/50);
  }
  for(let row=1;row<COLS;row++)for(let column=1;column<COLS;column++) {
    const i=row*(COLS+1)+column;
    let total=residual[i]*confidence[i]*4,weight=confidence[i]*4;for(const j of [i-1,i+1,i-COLS-1,i+COLS+1]){total+=residual[j]*confidence[j];weight+=confidence[j];}displacement[i*2]+=weight?total/weight:0;
  }
  return displacement;
}
function triangle(context,image,source,destination) {
  const [s0,s1,s2]=source,[d0,d1,d2]=destination;
  const det=(s1[0]-s0[0])*(s2[1]-s0[1])-(s2[0]-s0[0])*(s1[1]-s0[1]);
  const aa=((d1[0]-d0[0])*(s2[1]-s0[1])-(d2[0]-d0[0])*(s1[1]-s0[1]))/det;
  const cc=((d2[0]-d0[0])*(s1[0]-s0[0])-(d1[0]-d0[0])*(s2[0]-s0[0]))/det;
  const bb=((d1[1]-d0[1])*(s2[1]-s0[1])-(d2[1]-d0[1])*(s1[1]-s0[1]))/det;
  const dd=((d2[1]-d0[1])*(s1[0]-s0[0])-(d1[1]-d0[1])*(s2[0]-s0[0]))/det;
  const cx=(d0[0]+d1[0]+d2[0])/3,cy=(d0[1]+d1[1]+d2[1])/3;
  context.save();context.beginPath();
  for(let i=0;i<3;i++) {
    const point=destination[i],distance=Math.hypot(point[0]-cx,point[1]-cy)||1,xx=point[0]+(point[0]-cx)/distance*1.4,yy=point[1]+(point[1]-cy)/distance*1.4;
    if(i)context.lineTo(xx,yy);else context.moveTo(xx,yy);
  }
  context.closePath();context.clip();context.transform(aa,bb,cc,dd,d0[0]-aa*s0[0]-cc*s0[1],d0[1]-bb*s0[0]-dd*s0[1]);
  context.drawImage(image,0,0);context.restore();
}
function warp(source,displacement,weight) {
  const canvas=createCanvas(SIZE,SIZE),context=canvas.getContext('2d');
  const point=(x,y)=>{const i=(y*(COLS+1)+x)*2;return[x*STEP+displacement[i]*weight,y*STEP+displacement[i+1]*weight];};
  for(let y=0;y<COLS;y++)for(let x=0;x<COLS;x++) {
    const a=[x*STEP,y*STEP],b=[(x+1)*STEP,y*STEP],c=[(x+1)*STEP,(y+1)*STEP],d=[x*STEP,(y+1)*STEP];
    const aa=point(x,y),bb=point(x+1,y),cc=point(x+1,y+1),dd=point(x,y+1);
    triangle(context,source.canvas,[a,b,c],[aa,bb,cc]);triangle(context,source.canvas,[a,c,d],[aa,cc,dd]);
  }
  return canvas;
}
export async function tweenPair(first,second,weights) {
  const a=await load(first),b=await load(second),ab=field(a,b),ba=field(b,a);
  return weights.map(weight=>weight===0?a.canvas:weight===1?b.canvas:weight<.5?warp(a,ab,weight):warp(b,ba,1-weight));
}
export async function tweenSequence(raw,output,gaps) {
  let a=await load(raw+'/000000.png'),count=0;
  const path=i=>raw+'/'+String(i).padStart(6,'0')+'.png';
  for(let i=0;i<gaps.length;i++) {
    const b=await load(path((i+1)%gaps.length)),gap=gaps[i];
    const ab=gap>2?field(a,b):undefined,ba=gap>1?field(b,a):undefined;
    await writeFile(output+'/'+String(++count).padStart(6,'0')+'.png',await readFile(path(i)));
    for(let j=1;j<gap;j++) {
      const weight=j/gap,canvas=weight<.5?warp(a,ab,weight):warp(b,ba,1-weight);
      await writeFile(output+'/'+String(++count).padStart(6,'0')+'.png',canvas.toBuffer('image/png'));
    }
    a=b;
  }
  return count;
}
