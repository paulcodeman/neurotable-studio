import {activations,checkArchitecture,layout} from './Architecture.js';
import {precision,packedSize,pack,unpack} from './Quantizer.js';
import {directPayloadBytes,readCurvePayload,writeCurvePayload} from './CurveData.js';
const HEADER=32, MAX=64*1024*1024, encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true});
function crc32(b,end){let c=-1;for(let i=0;i<end;i++){c^=b[i];for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^-1)>>>0;}
const scalar=cp=>Number.isInteger(cp)&&cp>=0&&cp<=0x10ffff&&(cp<0xd800||cp>0xdfff);
export function estimateBytes(architecture,metadata,type='FP32',representation={}){
  const {geometry='sdf',topology,outlines}=representation;
  const q=precision.indexOf(type);if(q<0)throw Error('Неизвестный режим квантования');
  const tensors=geometry==='direct'?[]:layout(architecture,metadata.glyphs.length).tensors, sizes=tensors.map(s=>packedSize(s.reduce((p,x)=>p*x,1),q));
  const meta=4+encoder.encode(metadata.family).length+encoder.encode(metadata.style).length+metadata.glyphs.reduce((s,g)=>s+33+4*g.codes.length,0);
  const weights=sizes.reduce((s,x)=>s+x,0), overhead=HEADER+4+(q>=2?4*tensors.length:0);
  const geometryBytes=geometry==='direct'?directPayloadBytes(outlines):geometry==='curve'?topology.reduce((s,p)=>s+4+p.length,0):0;
  return {total:meta+weights+overhead+geometryBytes,meta,weights,overhead,embedding:architecture?.embedding?sizes[0]:0,geometryBytes};
}
export function encodeNeuralFont(model,metadata,{type='FP32'}={}){
  const {architecture:a,weights=[],geometry='sdf',topology,outlines}=model;
  const mode=['sdf','curve','direct'].indexOf(geometry);if(mode<0)throw Error('Неизвестное представление NFNT');
  const direct=mode===2, paths=direct?outlines:topology;
  if(direct)type='FP32';else checkArchitecture(a);
  const {glyphs}=metadata, n=glyphs.length,q=precision.indexOf(type);
  if(mode&&paths?.length!==n)throw Error('Число контуров не совпадает с таблицей глифов');
  const sizes=estimateBytes(a,metadata,type,model);
  if(!n||n>65535||sizes.total>MAX||!(metadata.truncation>=.001&&metadata.truncation<=1)||!Number.isInteger(metadata.units)||metadata.units<1||metadata.units>65535||![metadata.ascender,metadata.descender].every(Number.isFinite))throw Error('Размеры модели вне диапазона');
  const shape=direct?[]:layout(a,n).tensors;
  if(weights.length!==shape.length||weights.some((w,i)=>w.length!==shape[i].reduce((p,x)=>p*x,1)))throw Error('Форма весов не совпадает');
  const buffer=new ArrayBuffer(sizes.total), b=new Uint8Array(buffer),d=new DataView(buffer);
  b.set([78,70,78,84,mode?2:1,q,a?.embedding??0,a?.layers??0,a?activations.indexOf(a.activation):0,a?.fourier??0]);
  d.setUint16(10,a?.width??0,true);d.setUint32(12,n,true);d.setUint16(16,metadata.units,true);d.setUint16(30,mode,true);
  d.setFloat32(18,metadata.truncation,true);d.setFloat32(22,metadata.ascender,true);d.setFloat32(26,metadata.descender,true);
  let p=HEADER;const u32=v=>{d.setUint32(p,v,true);p+=4;}, f32=v=>{d.setFloat32(p,v,true);p+=4;};
  for(const text of [metadata.family,metadata.style]){const s=encoder.encode(text);if(s.length>65535)throw Error('Имя слишком длинное');d.setUint16(p,s.length,true);p+=2;b.set(s,p);p+=s.length;}
  const seen=new Set();
  for(const g of glyphs){
    if(!Number.isInteger(g.id)||g.id<0||g.id>0xffffffff||g.bbox.length!==4||!g.codes.length||![g.advance,g.bearing,...g.bbox].every(v=>Number.isFinite(Math.fround(v)))||g.bbox[0]>g.bbox[2]||g.bbox[1]>g.bbox[3]||g.bbox.some(x=>Math.abs(x)>metadata.units*128))throw Error('Недопустимые метрики глифа');
    u32(g.id);b[p++]=g.empty?1:0;f32(g.advance);f32(g.bearing);g.bbox.forEach(f32);u32(g.codes.length);for(const cp of g.codes){if(!scalar(cp)||seen.has(cp))throw Error('Недопустимое отображение Unicode');seen.add(cp);u32(cp);}
  }
  for(const w of weights){const {bytes,scale}=pack(w,q);if(q>=2)f32(scale);b.set(bytes,p);p+=bytes.length;}
  if(mode)p=writeCurvePayload(d,p,geometry,paths,metadata.units);
  u32(crc32(b,p));return buffer;
}
export function decodeNeuralFont(buffer){
  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<40||buffer.byteLength>MAX)throw Error('Недопустимый размер NFNT');
  const d=new DataView(buffer),b=new Uint8Array(buffer),end=b.length-4;
  const mode=d.getUint16(30,true),geometry=['sdf','curve','direct'][mode];
  if(d.getUint32(0)!==0x4e464e54||!(b[4]===1&&mode===0||b[4]===2&&mode>=1&&mode<=2))throw Error('Неизвестный формат или версия NFNT');
  if(crc32(b,end)!==d.getUint32(end,true))throw Error('Контрольная сумма NFNT не совпадает');
  const q=b[5],architecture=mode===2?null:{embedding:b[6],layers:b[7],activation:activations[b[8]],fourier:b[9],width:d.getUint16(10,true)};
  if(architecture)checkArchitecture(architecture);else if(b.subarray(5,12).some(Boolean))throw Error('Недопустимый заголовок прямого NFNT');
  const n=d.getUint32(12,true),units=d.getUint16(16,true),truncation=d.getFloat32(18,true),ascender=d.getFloat32(22,true),descender=d.getFloat32(26,true);
  if(q>3||!n||n>65535||!units||!(truncation>=Math.fround(.001)&&truncation<=1)||![ascender,descender].every(Number.isFinite))throw Error('Некорректный заголовок NFNT');
  let p=HEADER;const requireBytes=k=>{if(k>end-p)throw Error('Обрезанный NFNT');};
  const u32=()=>{requireBytes(4);const v=d.getUint32(p,true);p+=4;return v;},f32=()=>{requireBytes(4);const v=d.getFloat32(p,true);p+=4;if(!Number.isFinite(v))throw Error('Недопустимое число');return v;};
  function str(){requireBytes(2);const n=d.getUint16(p,true);p+=2;requireBytes(n);const s=decoder.decode(b.subarray(p,p+n));p+=n;return s;}
  const family=str(),style=str(),glyphs=[],seen=new Set();requireBytes(n*33);
  for(let i=0;i<n;i++){
    const id=u32(), flags=b[p++],advance=f32(),bearing=f32(),bbox=[f32(),f32(),f32(),f32()],count=u32(),codes=[];
    if(flags>1||!count||count>0x110000||bbox[0]>bbox[2]||bbox[1]>bbox[3]||bbox.some(x=>Math.abs(x)>units*128))throw Error('Недопустимые метрики глифа');
    requireBytes(count*4);for(let j=0;j<count;j++){const cp=u32();if(!scalar(cp)||seen.has(cp))throw Error('Некорректный Unicode');seen.add(cp);codes.push(cp);}
    glyphs.push({id,empty:!!flags,advance,bearing,bbox,codes});
  }
  const weights=(architecture?layout(architecture,n).tensors:[]).map(s=>{
    const scale=q>=2?f32():1;if(scale<=0)throw Error('Недопустимый scale');
    const count=s.reduce((m,x)=>m*x,1),len=packedSize(count,q);requireBytes(len);
    const w=unpack(d,p,count,q,scale);p+=len;return w;
  });
  let payload={};
  if(mode){const parsed=readCurvePayload(d,p,end,n,geometry,units);p=parsed.end;payload=mode===1?{topology:parsed.paths}:{outlines:parsed.paths};}
  if(p!==end)throw Error('Лишние данные NFNT');
  return {architecture,metadata:{units,truncation,ascender,descender,family,style,glyphs},weights,type:mode===2?'DELTA':precision[q],geometry,...payload};
}
