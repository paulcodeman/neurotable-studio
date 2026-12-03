import {lineDistance2} from './Geometry.js';
import {marchingSquares} from './ContourExtractor.js';

function simplify(points,i,j,t,out){
  let k=-1,d=t*t;
  for(let p=i+1;p<j;p++){const v=lineDistance2(...points[p],points[i],points[j]);if(v>d){d=v;k=p;}}
  if(k<0)out.push(points[j]);else{simplify(points,i,k,t,out);simplify(points,k,j,t,out);}
}
export function vectorize(grid,{tolerance=.001,minArea=.000002,curves=true}={}){
  const commands=[];
  for(const ring of marchingSquares(grid,minArea)){
    const pts=[ring[0]], cut=Math.floor(ring.length/2),loop=[...ring,ring[0]];
    simplify(loop,0,cut,tolerance*.5,pts);simplify(loop,cut,ring.length,tolerance*.5,pts);pts.pop();
    if(pts.length<3)continue;
    const mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
    const xy=(type,p)=>({type,x:p[0],y:p[1]});
    commands.push(xy('M',pts[0]));
    for(let i=1;i<=pts.length;i++){
      const p=pts[i%pts.length],a=pts[i-1],b=pts[(i+1)%pts.length];
      if(curves&&i<pts.length){
        const l=Math.hypot(p[0]-a[0],p[1]-a[1]),r=Math.hypot(p[0]-b[0],p[1]-b[1]);
        const t=Math.min(l/3,r/3,tolerance*.5);
        if(t>0&&l&&r){
          const left=[p[0]+(a[0]-p[0])*t/l,p[1]+(a[1]-p[1])*t/l],right=[p[0]+(b[0]-p[0])*t/r,p[1]+(b[1]-p[1])*t/r];
          if(Math.hypot(...mid(left.map((v,i)=>v-p[i]),right.map((v,i)=>v-p[i])))<t*.85){commands.push(xy('L',left),{...xy('Q',right),x1:p[0],y1:p[1]});continue;}
        }
      }
      commands.push(xy('L',p));
    }commands.push({type:'Z'});
  }
  return commands;
}
export function svgPath(commands){const f=x=>+x.toFixed(8);return commands.map(c=>c.type==='Z'?'Z':c.type==='Q'?`Q${f(c.x1)} ${f(-c.y1)} ${f(c.x)} ${f(-c.y)}`:c.type==='C'?`C${f(c.x1)} ${f(-c.y1)} ${f(c.x2)} ${f(-c.y2)} ${f(c.x)} ${f(-c.y)}`:`${c.type}${f(c.x)} ${f(-c.y)}`).join('');}
export function svgDocument(commands,{x,y,size}){return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${-y-size} ${size} ${size}"><path fill-rule="nonzero" d="${svgPath(commands)}"/></svg>`;}
