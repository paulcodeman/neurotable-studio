export function lineDistance2(x,y,a,b) {
  const dx=b[0]-a[0],dy=b[1]-a[1], n=dx*dx+dy*dy;
  const t=n?Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/n)):0;
  return (x-a[0]-t*dx)**2+(y-a[1]-t*dy)**2;
}
const middle=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
export function flatten(commands, units=1, tolerance=.0005) {
  const contours=[]; let points, current;
  function close(){if(points?.length>1){if(points.at(-1)[0]!==points[0][0]||points.at(-1)[1]!==points[0][1]) points.push(points[0]); contours.push(points);} points=null;}
  function split(curve, depth=0){
    const a=curve[0], b=curve.at(-1);
    if(depth>=18||curve.slice(1,-1).every(p=>lineDistance2(...p,a,b)<=tolerance*tolerance)){points.push(b);return;}
    const left=[a],right=[b];
    while(curve.length>1){curve=curve.slice(1).map((p,i)=>middle(curve[i],p)); left.push(curve[0]);right.unshift(curve.at(-1));}
    split(left,depth+1);split(right,depth+1);
  }
  for(const c of commands){
    const p=[c.x/units,c.y/units];
    if(c.type==='M'){close();points=[p];}
    else if(c.type==='Z'){close();continue;}
    else if(points && c.type==='L')points.push(p);
    else if(points && c.type==='Q')split([current,[c.x1/units,c.y1/units],p]);
    else if(points && c.type==='C')split([current,[c.x1/units,c.y1/units],[c.x2/units,c.y2/units],p]);
    current=p;
  }
  close();return contours;
}
export function glyphDomain(glyph, metadata) {
  const [a,b,c,d]=glyph.bbox.map(v=>v/metadata.units);
  const size=Math.max(c-a,d-b,.3)*1.24;
  const x=(a+c-size)/2,y=(b+d-size)/2;
  return {x,y,size};
}
export function gridPoint(domain,i,j,w,h){return [domain.x+i*domain.size/(w-1),domain.y+(1-j/(h-1))*domain.size];}
