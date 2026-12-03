export const activations=['tanh','relu','siren'];
export function layout(a,n){
  const id=a.embedding||Math.max(1,Math.ceil(Math.log2(n)));
  const widths=[id+2+4*a.fourier,...Array(a.layers).fill(a.width),1];
  const tensors=a.embedding?[[n,a.embedding]]:[];
  for(let i=1;i<widths.length;i++)tensors.push([widths[i-1],widths[i]],[widths[i]]);
  return {id,widths,tensors,count:tensors.reduce((sum,s)=>sum+s.reduce((p,v)=>p*v,1),0)};
}
export function checkArchitecture(a){
  for(const [key,lo,hi] of [['embedding',0,32],['width',8,256],['layers',1,8],['fourier',0,8]])if(!Number.isInteger(a[key])||a[key]<lo||a[key]>hi)throw Error(`Недопустимая архитектура: ${key}`);
  if(a.embedding===1||!activations.includes(a.activation))throw Error('Недопустимая активация или embedding');
}

export function transferWeights(before,after,n,weights,fresh){
  const old=layout(before,n), next=layout(after,n);
  const oldOffset=Number(Boolean(before.embedding)), offset=Number(Boolean(after.embedding));
  if(after.embedding){
    for(let id=0;id<n;id++)for(let j=0;j<old.id;j++){
      fresh[0][id*next.id+j]=before.embedding?weights[0][id*old.id+j]:(Math.floor(id/2**j)%2)*2-1;
    }
  }
  for(let layer=0;layer<before.layers;layer++){
    const source=oldOffset+2*layer,target=offset+2*layer;
    const oldRows=old.widths[layer],rows=next.widths[layer];
    for(let row=0;row<rows;row++){
      // Coordinates and Fourier terms move when the glyph encoding grows.
      const from=layer===0&&row>=next.id?row-next.id+old.id:row;
      const shared=from<oldRows&&(layer!==0||row<old.id||row>=next.id);
      for(let col=0;col<before.width;col++){
        fresh[target][row*after.width+col]=shared?weights[source][from*before.width+col]:0;
      }
    }
    fresh[target+1].set(weights[source+1]);
  }
  // An inserted final hidden layer starts close to identity around zero.
  const scale=before.activation==='relu'?1:.25;
  for(let layer=before.layers;layer<after.layers;layer++){
    const matrix=fresh[offset+2*layer];matrix.fill(0);
    for(let i=0;i<after.width;i++)matrix[i*after.width+i]=scale/(before.activation==='siren'?30:1);
  }
  const output=fresh.at(-2);output.fill(0);
  const gain=scale**(after.layers-before.layers);
  weights.at(-2).forEach((value,i)=>output[i]=value/gain);
  fresh.at(-1).set(weights.at(-1));
  return fresh;
}
