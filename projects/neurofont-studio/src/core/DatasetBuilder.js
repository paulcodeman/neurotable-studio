import {createSDF} from './SDFGenerator.js';
import {glyphDomain} from './Geometry.js';

export function random(seed){let a=seed>>>0;return ()=>{let t=a=(a+0x6D2B79F5)>>>0;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};}
export function dataset(metadata,contours,settings){
  const fields=contours.map(c=>createSDF(c,metadata.truncation));
  const domains=metadata.glyphs.map(g=>glyphDomain(g,metadata));
  const totals=fields.map(f=>{let sum=0;return f.segments.map(s=>sum+=s.length);});
  const corners=fields.map(f=>f.segments.filter((s,i,list)=>{
    const prev=list[(i+list.length-1)%list.length];
    return prev.b!==s.a || ((prev.b[0]-prev.a[0])*(s.b[0]-s.a[0])+(prev.b[1]-prev.a[1])*(s.b[1]-s.a[1]))/(s.length*prev.length)<.88;
  }));
  const order=fields.map((_,i)=>i), shuffle=random(settings.seed^0x156123);
  for(let i=order.length-1;i>0;i--){const j=Math.floor(shuffle()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
  return {fields, batch(step,n,validation=false,weights=settings.mix){
    const sum=weights.reduce((a,b)=>a+b,0), mix=weights.map(w=>w/sum);
    const rng=random(settings.seed^Math.imul(step+1,0x27d4eb2d)^(validation?0x6ed9eba1:0));
    const ids=new Int32Array(n), xy=new Float32Array(n*2), target=new Float32Array(n*2);
    for(let i=0;i<n;i++){
      const id=order[((step*n+i)%order.length+order.length)%order.length], field=fields[id], domain=domains[id];
      const m=rng(), segments=field.segments, lengths=totals[id];let x,y,exact=0;
      if(!segments.length||(m>=mix[0]&&m<mix[0]+mix[1])){
        x=domain.x+rng()*domain.size;y=domain.y+rng()*domain.size;
      }else{
        const pos=rng()*lengths.at(-1);let lo=0,hi=lengths.length-1;
        while(lo<hi){const mid=(lo+hi)>>>1;if(lengths[mid]<pos)lo=mid+1;else hi=mid;}
        const s=segments[lo],t=rng(),complex=m>=1-mix[3], list=corners[id];
        [x,y]=complex&&list.length?list[Math.floor(rng()*list.length)].a:[s.a[0]+t*(s.b[0]-s.a[0]),s.a[1]+t*(s.b[1]-s.a[1])];
        exact=+(m>=mix[0]+mix[1]&&!complex);
        if(!exact){const radius=metadata.truncation*(rng()**2)*.65, angle=2*Math.PI*rng();x+=radius*Math.cos(angle);y+=radius*Math.sin(angle);}
      }
      ids[i]=id;xy[2*i]=x;xy[2*i+1]=y;target[2*i]=exact?0:field.at(x,y)/metadata.truncation;target[2*i+1]=exact;
    }
    return {ids,xy,target};
  }};
}
