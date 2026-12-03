export function area(points){return points.reduce((s,p,i)=>{const q=points[(i+1)%points.length];return s+p[0]*q[1]-q[0]*p[1];},0)/2;}
export function marchingSquares(grid,minArea=1e-6){
  const {data,width:w,height:h,domain}=grid, edges=new Map();
  const value=k=>{const v=data[k];return v===0?1e-12:v;};
  function edge(a,b){
    const key=Math.min(a,b)*2+ +(Math.abs(b-a)!==1);
    if(!edges.has(key)){
      const fa=value(a),fb=value(b),t=fa/(fa-fb);
      const x=(1-t)*(a%w)+t*(b%w),y=(1-t)*Math.floor(a/w)+t*Math.floor(b/w);
      edges.set(key,{p:[domain.x+x*domain.size/(w-1),domain.y+(1-y/(h-1))*domain.size],adj:[]});
    }return edges.get(key);
  }
  for(let j=0;j<h-1;j++)for(let i=0;i<w-1;i++){
    const k=j*w+i, v=[k,k+1,k+w+1,k+w], f=v.map(value), hits=[];
    for(let l=0;l<4;l++)if((f[l]<0)!==(f[(l+1)%4]<0))hits.push(edge(v[l],v[(l+1)%4]));
    const link=(a,b)=>{hits[a].adj.push(hits[b]);hits[b].adj.push(hits[a]);};
    if(hits.length===2)link(0,1);
    if(hits.length===4){if(f[0]*f[2]-f[1]*f[3]>=0){link(0,1);link(2,3);}else{link(0,3);link(1,2);}}
  }
  const seen=new Set(), rings=[];
  for(const start of edges.values()){
    if(seen.has(start))continue;
    const points=[];let prev=null,cur=start;
    while(cur&&!seen.has(cur)){seen.add(cur);points.push(cur.p);const next=cur.adj.find(n=>n!==prev);prev=cur;cur=next;}
    if(cur===start&&points.length>=3&&Math.abs(area(points))>=minArea)rings.push(points);
  }
  const contains=(r,[x,y])=>r.reduce((inside,p,i)=>{const q=r[(i+1)%r.length];return ((p[1]>y)!==(q[1]>y)&&x<p[0]+(y-p[1])*(q[0]-p[0])/(q[1]-p[1]))?!inside:inside;},false);
  return rings.map(r=>{
    const depth=rings.filter(s=>s!==r&&contains(s,r[0])).length;
    return (area(r)>0)===(depth%2===0)?r:r.reverse();
  });
}
