// Pixel registration and audits use the actor's tan body, never a prop's bounds.
export function components(pixels, width, height, threshold = 32) {
  const labels = new Int32Array(width * height),
    result = [];
  const queue = new Int32Array(width * height);
  for (let seed = 0; seed < labels.length; seed++) {
    if (labels[seed] || pixels[seed * 4 + 3] < threshold) continue;
    const id = result.length + 1;
    let head = 0,
      tail = 1,
      left = width,
      right = -1,
      top = height,
      bottom = -1;
    queue[0] = seed;
    labels[seed] = id;
    while (head < tail) {
      const point = queue[head++],
        x = point % width,
        y = Math.floor(point / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx,
            ny = y + dy,
            next = ny * width + nx;
          if (
            nx < 0 ||
            nx >= width ||
            ny < 0 ||
            ny >= height ||
            labels[next] ||
            pixels[next * 4 + 3] < threshold
          )
            continue;
          labels[next] = id;
          queue[tail++] = next;
        }
    }
    result.push({ id, area: tail, left, right, top, bottom });
  }
  result.sort((a, b) => b.area - a.area);
  return { labels, result };
}
function primaryId(pixels,labels,result) {
  const scores=new Uint32Array(result.length+1);
  for(let p=0;p<labels.length;p++) {
    const i=p*4,r=pixels[i],g=pixels[i+1],b=pixels[i+2];
    if(pixels[i+3]>=200 && r>145 && r/g>1.2 && r/g<1.68 && g/b>1.1 && g/b<1.54 && r-b>45 && r-g>(g-b)*.95)scores[labels[p]]++;
  }
  let best=result[0]?.id??0;
  for(const part of result)if(scores[part.id]>scores[best])best=part.id;
  return best;
}
/** Body height: lower edge of the beret / head interface to tan torso base.
 * This observable landmark survives a flag covering the forehead and excludes
 * ears, hat crown and all held props. Raw tan bounds remain in the audit too.
 */
export function bodyBounds(pixels,width,height) {
  const tan=new Uint8ClampedArray(pixels.length),blue=new Uint8ClampedArray(pixels.length),unit=width/256;
  for(let i=0;i<pixels.length;i+=4) {
    const r=pixels[i],g=pixels[i+1],b=pixels[i+2],a=pixels[i+3];
    if(a>=200 && r>145 && r/g>1.2 && r/g<1.68 && g/b>1.1 && g/b<1.54 && r-b>45 && r-g>(g-b)*.95)tan[i+3]=255;
    if(a>=200 && b>r+25 && b>g+15)blue[i+3]=255;
  }
  const main=components(tan,width,height).result[0];
  if(!main||main.area<400*unit*unit)throw new Error('No actor torso');
  const hats=components(blue,width,height).result.filter(part=>part.area>60*unit*unit && part.right-part.left>20*unit && part.bottom-part.top>5*unit && part.bottom-part.top<110*unit && (part.left+part.right)/2>width*.1 && (part.left+part.right)/2<width*.9);
  const rank=part=>part.top/unit+Math.abs((part.left+part.right)/2-width/2)/unit*.6+Math.max(0,1.4-(part.right-part.left)/(part.bottom-part.top))*60+Math.max(0,40-(part.right-part.left)/unit)*2;
  hats.sort((a,b)=>rank(a)-rank(b));
  const hat=hats[0];
  if(!hat)throw new Error('Missing beret landmark');
  const top=hat.bottom+1;
  if(top>=main.bottom)throw new Error('Invalid actor registration');
  return {...main,top,hat:{left:hat.left,top:hat.top,right:hat.right,bottom:hat.bottom},tanTop:main.top,tanHeight:main.bottom-main.top+1,width:main.right-main.left+1,height:main.bottom-top+1};
}
export function cleanCel(pixels, width, height) {
  // Reject generated semitransparent backdrop haze, then retain the full actor component.
  const core = new Uint8ClampedArray(pixels);
  for (let i = 3; i < core.length; i += 4) if (core[i] < 128) core[i] = 0;
  const { labels, result } = components(core, width, height);
  if (!result[0]) throw new Error("Empty cel");
  const main = primaryId(core,labels,result);
  const removed = result
    .filter(part=>part.id!==main)
    .map(({ left, right, top, bottom, area }) => ({
      left,
      right,
      top,
      bottom,
      area,
    }));
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== main) core[i * 4 + 3] = 0;
  }
  return { pixels: core, removed };
}
export function footAnchor(pixels,width,height,body,expected=height-8) {
  const unit=width/256, candidates=[];
  for(const [lo,hi] of [[.08,.38],[.62,.90]]) {
    const left=Math.ceil(width*lo),right=Math.floor(width*hi);
    for(let y=Math.min(height-1,Math.round(expected+12*unit));y>=Math.max(0,Math.round(expected-24*unit));y--) {
      let count=0;
      for(let x=left;x<=right;x++) {
        const i=(y*width+x)*4;
        if(pixels[i+3]>200&&Math.max(pixels[i],pixels[i+1],pixels[i+2])<120)count++;
      }
      if(count>=Math.max(2,Math.round(2*unit))) {candidates.push(y+1);break;}
    }
  }
  candidates.sort((a,b)=>Math.abs(a-expected)-Math.abs(b-expected));
  return {x:width/2,y:candidates[0]??body.bottom+1,feetDetected:candidates.length>0};
}
export function edgeFragments(pixels, width, height) {
  const { labels,result } = components(pixels, width, height, 32);
  const main=primaryId(pixels,labels,result);
  return result.filter((part) => part.id!==main && part.left < 24);
}
