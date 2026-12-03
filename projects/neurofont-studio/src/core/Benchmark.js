import {sampleGrid} from './SDFGenerator.js';
import {glyphDomain} from './Geometry.js';
export function maskIoU(a,b){let inter=0,union=0;for(let i=0;i<a.length;i++){const x=a[i]<0,y=b[i]<0;inter+=x&&y;union+=x||y;}return union?inter/union:1;}
export const goalResolution=32;
export function meanMaskIoU(engine,fields){
  const {metadata}=engine;
  let sum=0,count=0;
  for(const [id,glyph] of metadata.glyphs.entries()){
    if(glyph.empty)continue;
    const reference=sampleGrid(fields[id].at,glyphDomain(glyph,metadata),goalResolution);
    const predicted=engine.renderGlyph(id,{width:goalResolution,fresh:true});
    sum+=maskIoU(reference.data,predicted.data);
    count++;
  }
  return count?sum/count:null;
}
function edgeError(a,b,cutoff){
  if(!a.length&&!b.length)return 0;
  const cell=Math.max(cutoff/4,1e-6),span=Math.ceil(cutoff/cell);
  function directed(points,target){
    if(!target.length)return points.length*cutoff;
    const buckets=new Map();
    for(const p of target){const key=`${Math.floor(p[0]/cell)},${Math.floor(p[1]/cell)}`;if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(p);}
    let sum=0;
    for(const [x,y] of points){
      const ix=Math.floor(x/cell),iy=Math.floor(y/cell);let best=cutoff*cutoff;
      for(let j=-span;j<=span;j++)for(let i=-span;i<=span;i++){
        const dx=Math.max((ix+i)*cell-x,x-(ix+i+1)*cell,0),dy=Math.max((iy+j)*cell-y,y-(iy+j+1)*cell,0);
        if(dx*dx+dy*dy>=best)continue;
        for(const [u,v] of buckets.get(`${ix+i},${iy+j}`)??[])best=Math.min(best,(x-u)**2+(y-v)**2);
      }
      sum+=Math.sqrt(best);
    }return sum;
  }
  return (directed(a,b)+directed(b,a))/(a.length+b.length);
}
export function compare(a,b,truncation=1){
  let inter=0, union=0, mismatch=0, absolute=0,squared=0,aa=0,bb=0;
  const {width:w,height:h}=a, step=a.domain.size/Math.max(w-1,h-1), xs=a.domain.size/(w-1), ys=a.domain.size/(h-1),edgesA=[],edgesB=[];
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const k=j*w+i,x=a.data[k],y=Math.max(-truncation,Math.min(truncation,b.data[k])),error=Math.abs(x-y),p=x<0,q=y<0;
    inter+=p&&q;union+=p||q;aa+=p;bb+=q;mismatch+=p!==q;absolute+=error;squared+=error*error;
    for(let dir=0;dir<2;dir++){
      if(dir?j===h-1:i===w-1)continue;
      const next=k+(dir?w:1),xn=a.data[next],yn=b.data[next];
      if(p!==(xn<0)){const t=x/(x-xn);edgesA.push([(i+(dir?0:t))*xs,(j+(dir?t:0))*ys]);}
      if(q!==(yn<0)){const t=b.data[k]/(b.data[k]-yn);edgesB.push([(i+(dir?0:t))*xs,(j+(dir?t:0))*ys]);}
    }
  }
  return {iou:union?inter/union:1,dice:aa+bb?2*inter/(aa+bb):1,mismatch:mismatch/a.data.length,mae:absolute/a.data.length,rmse:Math.sqrt(squared/a.data.length),boundary:edgesA.length||edgesB.length?edgeError(edgesA,edgesB,truncation):mismatch?truncation:0,step};
}
export const yieldUI=()=>new Promise(r=>setTimeout(r,0));
export async function benchmark(engine,fields,resolutions,onProgress=()=>{},cancelled=()=>false){
  const {metadata}=engine,result=[];
  for(const width of resolutions){
    const items=[];
    for(let i=0;i<fields.length;i++){
      if(cancelled())return result;
      const g=metadata.glyphs[i],a=sampleGrid(fields[i].at,glyphDomain(g,metadata),width),start=performance.now(), b=engine.renderGlyph(i,{width,fresh:true}),ms=performance.now()-start;
      const svgStart=performance.now();engine.renderSVG(i,{resolution:width,fresh:true});const svgMs=performance.now()-svgStart;
      items.push({char:String.fromCodePoint(g.codes[0]),id:i,ms,svgMs,...compare(a,b,metadata.truncation)});onProgress(width,i+1,fields.length);await yieldUI();
    }
    items.sort((a,b)=>a.iou-b.iou);
    const mean=Object.fromEntries(['iou','dice','mismatch','mae','rmse','boundary','ms','svgMs'].map(k=>[k,items.reduce((s,it)=>s+it[k],0)/items.length]));
    result.push({width,mean,worst:items[0],items});
  }return result;
}
