function color(v,t){const n=Math.min(1,Math.abs(v)/t);return v<0?[27+35*n,38+122*n,64+130*n]:[38+152*n,36+53*n,61+92*n];}
export function paint(canvas,grid,other,{mode='bitmap',zoom=1,pan=[0,0],aa=true,guides=false,bbox,units=1,truncation=.12}={}){
  const source=grid??other;canvas.hidden=!source;if(!source)return;
  const {width:w,height:h,domain}=source, tile=document.createElement('canvas');tile.width=w;tile.height=h;
  const tc=tile.getContext('2d'),image=tc.createImageData(w,h), pixels=image.data, radius=domain.size/w;
  for(let i=0;i<w*h;i++){
    const a=grid?.data[i]??0,b=other?.data[i]??0;let rgb;
    if(mode==='difference'||mode==='errors')rgb=(a<0)===(b<0)?a<0?[77,88,110]:[22,27,39]:b<0?[243,103,118]:[87,165,249];
    else if(mode==='sdf')rgb=color(a,truncation);
    else if(mode==='overlay')rgb=Math.abs(b)<=radius&&other?[248,125,199]:Math.abs(a)<=radius?[107,227,217]:[23,28,40];
    else{const coverage=aa?Math.min(1,Math.max(0,.5-a/radius)): +(a<0);rgb=[22+207*coverage,27+211*coverage,39+211*coverage];}
    const k=4*i;pixels[k]=rgb[0];pixels[k+1]=rgb[1];pixels[k+2]=rgb[2];pixels[k+3]=255;
  }
  tc.putImageData(image,0,0);
  const dim=320;canvas.width=canvas.height=dim;const ctx=canvas.getContext('2d');ctx.fillStyle='#161b27';ctx.fillRect(0,0,dim,dim);ctx.imageSmoothingEnabled=aa;
  const side=dim*zoom, left=(dim-side)/2+pan[0]*dim,top=(dim-side)/2+pan[1]*dim;
  ctx.drawImage(tile,left,top,side,side);
  if(guides&&bbox){
    const x=v=>left+(v-domain.x)/domain.size*side,y=v=>top+(1-(v-domain.y)/domain.size)*side;
    ctx.strokeStyle='#69e2d0';ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(0,y(0));ctx.lineTo(dim,y(0));ctx.stroke();
    const [a,b,c,d]=bbox.map(n=>n/units);ctx.strokeStyle='#bca5ff';ctx.strokeRect(x(a),y(d),x(c)-x(a),y(b)-y(d));
  }
}
export function drawText(canvas,metadata,getCommands,text,settings,source){
  const context=canvas.getContext('2d'), {size,tracking,leading,ink,paper}=settings, em=metadata?.units??1000;
  const map=new Map();metadata?.glyphs.forEach((g,id)=>g.codes.forEach(cp=>map.set(cp,id)));
  const lines=text.slice(0,1600).split('\n').slice(0,24), scale=size/em, resolve=ch=>source?source.mapping.get(ch.codePointAt(0)):map.get(ch.codePointAt(0));
  const advance=id=>id===undefined?size*.65:(source?source.font.glyphs.get(id).advanceWidth:metadata.glyphs[id].advance)*scale;
  const lineHeight=Math.max(size*.5,size*leading), baseline=12+size*Math.max(.75,(metadata?.ascender??750)/em);
  canvas.width=Math.min(2400,Math.ceil(Math.max(240,...lines.map(line=>[...line].reduce((s,c)=>s+advance(resolve(c))+tracking,24)))));
  canvas.height=Math.min(2600,Math.ceil(Math.max(70,baseline+lineHeight*(lines.length-1)+size*.45+12)));
  context.fillStyle=paper;context.fillRect(0,0,canvas.width,canvas.height);context.fillStyle=context.strokeStyle=ink;
  lines.forEach((line,index)=>{
    let x=12;const y=baseline+index*lineHeight;
    for(const ch of line){
      const id=resolve(ch), commands=id===undefined?null:getCommands(id);
      if(!commands){context.strokeRect(x+2,y-size*.72,size*.52,size*.72);context.font=`${Math.max(8,size*.44)}px monospace`;context.fillText('?',x+size*.15,y-size*.18);}
      else{
        context.beginPath();
        for(const c of commands){const px=x+c.x*size,py=y-c.y*size;
          if(c.type==='M')context.moveTo(px,py);else if(c.type==='L')context.lineTo(px,py);else if(c.type==='Q')context.quadraticCurveTo(x+c.x1*size,y-c.y1*size,px,py);else if(c.type==='C')context.bezierCurveTo(x+c.x1*size,y-c.y1*size,x+c.x2*size,y-c.y2*size,px,py);else context.closePath();}
        context.fill('nonzero');
      }
      x+=advance(id)+tracking;
    }
  });
}
