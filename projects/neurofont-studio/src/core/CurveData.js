export const curveTypes=['M','L','Q','C','Z'];
export const curveKeys=[['x','y'],['x','y'],['x1','y1','x','y'],['x1','y1','x2','y2','x','y'],[]];
export const curveModes={sdf:'SDF · поле расстояний',direct:'Безье · прямое хранение',curve:'Безье · нейросеть'};

export function curveTopology(outlines){return outlines.map(path=>Uint8Array.from(path,c=>curveTypes.indexOf(c.type)));}
export function validTopology(path){
  let open=false;
  for(const op of path){if(!Number.isInteger(op)||op<0||op>4||op!==0&&!open)return false;open=op!==4;}
  return true;
}
export function curvePosition(index,count){return count<=1?0:2*index/(count-1)-1;}
export function curveSlot(index){return 2*index/5-1;}
export function normalizePath(commands,units){
  return commands.map(c=>{
    const result={type:c.type};for(const k of curveKeys[curveTypes.indexOf(c.type)]) result[k]=c[k]/units;return result;
  });
}

// Integer deltas use zigzag varints; fractional source coordinates use exact float64.
function coordinateCode(current,previous){
  const delta=current-previous;
  return Number.isInteger(delta)&&delta>=-0x40000000&&delta<0x40000000&&Object.is(previous+delta,current)?(delta<0?-2*delta-1:2*delta)+1:0;
}
function coordinateBytes(code){return !code?9:code<128?1:code<16384?2:code<2097152?3:code<268435456?4:5;}
export function directPayloadBytes(outlines){
  let size=0;
  for(const path of outlines){
    size+=4+path.length;const previous=[0,0];
    for(const c of path){
      const keys=curveKeys[curveTypes.indexOf(c.type)];if(!keys)throw Error('Неизвестная команда контура');
      keys.forEach((k,s)=>{const axis=s&1,v=c[k];size+=coordinateBytes(coordinateCode(v,previous[axis]));previous[axis]=v;});
    }
  }return size;
}
export function writeCurvePayload(view,start,mode,paths,units){
  let p=start;
  const put=n=>view.setUint8(p++,n);
  for(const path of paths){
    const ops=mode==='direct'?path.map(c=>curveTypes.indexOf(c.type)):path;
    if(!validTopology(ops)||ops.length>1_000_000)throw Error('Некорректная структура контура');
    view.setUint32(p,ops.length,true);p+=4;
    for(const op of ops)put(op);
    if(mode!=='direct')continue;
    const previous=[0,0];
    path.forEach((c,i)=>curveKeys[ops[i]].forEach((k,s)=>{
      const axis=s&1,v=c[k];if(!Number.isFinite(v)||Math.abs(v)>units*128)throw Error('Некорректная координата Безье');
      let code=coordinateCode(v,previous[axis]);previous[axis]=v;
      if(!code){put(0);view.setFloat64(p,v,true);p+=8;return;}
      while(code>=128){put(code%128+128);code=Math.floor(code/128);}put(code);
    }));
  }return p;
}
export function readCurvePayload(view,start,end,n,mode,units){
  let p=start;const paths=[];
  const requireBytes=k=>{if(k>end-p)throw Error('Обрезаны данные контура NFNT');};
  const byte=()=>{requireBytes(1);return view.getUint8(p++);};
  function coordinate(previous){
    let b=byte(),v;
    if(!b){requireBytes(8);v=view.getFloat64(p,true);p+=8;}
    else{
      let code=b&127,mul=1;
      while(b>=128){if(mul>=2**28)throw Error('Слишком длинная координата NFNT');b=byte();mul*=128;code+=(b&127)*mul;}
      if(!code||code>0x80000000)throw Error('Недопустимый delta-код NFNT');
      const delta=code-1;v=previous+(delta%2?-(delta+1)/2:delta/2);
    }
    if(!Number.isFinite(v)||Math.abs(v)>units*128)throw Error('Некорректная координата NFNT');return v;
  }
  for(let i=0;i<n;i++){
    requireBytes(4);const count=view.getUint32(p,true);p+=4;requireBytes(count);
    if(count>1_000_000)throw Error('Слишком много команд в глифе NFNT');
    const ops=new Uint8Array(view.buffer,view.byteOffset+p,count).slice();p+=count;
    if(!validTopology(ops))throw Error('Некорректная структура контура NFNT');
    if(mode==='curve'){paths.push(ops);continue;}
    const path=[], previous=[0,0];
    for(const op of ops){
      const c={type:curveTypes[op]};curveKeys[op].forEach((key,s)=>{const axis=s&1;c[key]=previous[axis]=coordinate(previous[axis]);});path.push(c);
    }paths.push(path);
  }return {paths,end:p};
}
