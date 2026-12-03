export const precision=['FP32','FP16','INT8','INT4'];
export const packedSize=(n,q)=>q===0?n*4:q===1?n*2:q===2?n:Math.ceil(n/2);
const scratch=new DataView(new ArrayBuffer(4));
export function toHalf(x){
  scratch.setFloat32(0,x);const b=scratch.getUint32(0), sign=(b>>>16)&0x8000;
  const a=Math.abs(scratch.getFloat32(0));
  if(!Number.isFinite(a))return sign|(Number.isNaN(a)?0x7e00:0x7c00);
  const round=v=>{const f=Math.floor(v);return f+ +(v-f>.5||(v-f===.5&&f%2));};
  if(a<2**-14)return sign|round(a*2**24);
  if(a>=65520)return sign|0x7c00;
  const e=((b>>>23)&255)-127;
  return sign|(((e+15)<<10)+round((a/2**e-1)*1024));
}
export function fromHalf(v){const e=(v>>10)&31,f=v&1023;return (v&0x8000?-1:1)*(e===31?(f?NaN:Infinity):e===0?f*2**-24:(1+f/1024)*2**(e-15));}
export function pack(values,q){
  const bytes=new Uint8Array(packedSize(values.length,q)), d=new DataView(bytes.buffer);
  const max=q===2?127:7;let scale=1;
  if(q>=2){let peak=0;for(const v of values)peak=Math.max(peak,Math.abs(v));scale=Math.fround(peak/max)||1;}
  for(let i=0;i<values.length;i++){
    const v=values[i];if(!Number.isFinite(v))throw Error('Нечисловой вес модели');
    if(q===0)d.setFloat32(i*4,v,true);
    if(q===1){const half=toHalf(v);if((half&0x7c00)===0x7c00)throw Error('Вес вне диапазона FP16');d.setUint16(i*2,half,true);}
    if(q===2)d.setInt8(i,Math.round(v/scale));
    if(q===3)bytes[i>>1]|=(Math.round(v/scale)&15)<<((i%2)*4);
  }
  return {bytes,scale};
}
export function unpack(view,offset,n,q,scale){
  const a=new Float32Array(n);
  for(let i=0;i<n;i++){
    if(q===0)a[i]=view.getFloat32(offset+i*4,true);
    if(q===1)a[i]=fromHalf(view.getUint16(offset+i*2,true));
    if(q===2)a[i]=view.getInt8(offset+i)*scale;
    if(q===3){const v=(view.getUint8(offset+(i>>1))>>((i%2)*4))&15;a[i]=(v>=8?v-16:v)*scale;}
    if(!Number.isFinite(a[i]))throw Error('Повреждённые веса');
  }
  return a;
}
