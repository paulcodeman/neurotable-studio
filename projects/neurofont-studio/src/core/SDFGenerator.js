import {lineDistance2,gridPoint} from './Geometry.js';

export function createSDF(contours, truncation) {
  const segments=[];
  for(const c of contours) for(let i=1;i<c.length;i++){
    const a=c[i-1],b=c[i],length=Math.hypot(b[0]-a[0],b[1]-a[1]);
    if(length) segments.push({a,b,length,lo:Math.min(a[1],b[1]),hi:Math.max(a[1],b[1]),left:Math.min(a[0],b[0]),right:Math.max(a[0],b[0])});
  }
  const rows=new Map(), rowSize=.0625;
  for(const s of segments) for(let j=Math.floor((s.lo-truncation)/rowSize);j<=Math.floor((s.hi+truncation)/rowSize);j++){
    if(!rows.has(j)) rows.set(j,[]);rows.get(j).push(s);
  }
  return {segments, at(x,y){
    let winding=0, best=truncation**2;
    for(const s of rows.get(Math.floor(y/rowSize))??[]){
      const {a,b,lo,hi,left,right}=s;
      if(y>=lo&&y<hi&&x<right && x<a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1])) winding+=b[1]>a[1]?1:-1;
      const dx=Math.max(left-x,x-right,0),dy=Math.max(lo-y,y-hi,0);
      if(dx*dx+dy*dy<best) best=Math.min(best,lineDistance2(x,y,a,b));
    }
    return Math.sqrt(best)*(winding?-1:1);
  }};
}
export function sampleGrid(evaluate, domain, width, height=width) {
  const data=new Float32Array(width*height);
  for(let j=0;j<height;j++) for(let i=0;i<width;i++) data[j*width+i]=evaluate(...gridPoint(domain,i,j,width,height));
  return {data,width,height,domain};
}
