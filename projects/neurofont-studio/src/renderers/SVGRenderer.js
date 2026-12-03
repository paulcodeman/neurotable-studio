import {svgPath} from '../core/Vectorizer.js';
export function renderVector(svg,commands,domain,{zoom,pan,points}){
  svg.hidden=!commands;if(!commands)return;
  const side=domain.size/zoom,left=domain.x+(domain.size-side)/2-pan[0]*side,top=-domain.y-domain.size+(domain.size-side)/2-pan[1]*side;
  svg.setAttribute('viewBox',`${left} ${top} ${side} ${side}`);
  const dot=(x,y,r,fill)=>`<circle cx="${x}" cy="${-y}" r="${side/r}" fill="${fill}"/>`;
  svg.innerHTML=`<path d="${svgPath(commands)}" fill="${points?'none':'#bca9ff'}" stroke="#bca9ff" stroke-width="${side/235}"/>${points?commands.filter(c=>c.type!=='Z').map(c=>dot(c.x,c.y,145,'#6fe2ce')+(c.x1===undefined?'':dot(c.x1,c.y1,180,'#ffc184'))+(c.x2===undefined?'':dot(c.x2,c.y2,180,'#ffc184'))).join(''):''}`;
}
