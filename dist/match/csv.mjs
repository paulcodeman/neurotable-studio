import {parseCSV} from '../model.mjs';

function headerIndex(header){
  const entries=header.map((name,index)=>[name.toLowerCase(),index]);
  const seen=new Set();
  for(const [name] of entries){
    if(seen.has(name))throw Error('Повторяющаяся колонка без учёта регистра: '+name+'.');
    seen.add(name);
  }
  return Object.fromEntries(entries);
}

export function parsePairs(raw){
  const {header,rows}=parseCSV(raw),ix=headerIndex(header);
  if(!['left','right','same'].every(k=>Number.isInteger(ix[k])))throw Error('Ожидаются колонки left, right, same.');
  return rows.map(a=>{const s=a[ix.same].trim();return {left:a[ix.left],right:a[ix.right],same:s==='0'?0:s==='1'?1:-1,leftSku:a[ix.left_sku],rightSku:a[ix.right_sku],group:a[ix.group]};});
}

export function catalogFrom(raw){
  const {header,rows}=parseCSV(raw),ix=headerIndex(header);
  if(ix.title===undefined||rows.length===0||rows.length>250)throw Error('Нужны колонка title и 1–250 строк.');
  return rows.map((r,i)=>({id:r[ix.id]||String(i+1),title:r[ix.title],sku:r[ix.sku]||''}));
}
