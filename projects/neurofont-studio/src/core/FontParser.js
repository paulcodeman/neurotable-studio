import opentype from 'opentype.js';
import {flatten} from './Geometry.js';

const name=(font,key)=>font.names[key]?.en??Object.values(font.names[key]??{})[0]??'';
export function parseFont(buffer){
  const font=opentype.parse(buffer), mapping=new Map(), glyphs=new Map();
  const cmap=font.tables.cmap.glyphIndexMap;
  for(const [cp,id] of Object.entries(cmap)) if(id&&+cp<=0x10ffff&&(+cp<0xd800||+cp>0xdfff)){
    mapping.set(+cp,id);
    if(!glyphs.has(id)) glyphs.set(id,[]);
    glyphs.get(id).push(+cp);
  }
  let contours=0,segments=0;
  for(let id=0;id<font.numGlyphs;id++) for(const c of font.glyphs.get(id).path.commands){
    if(c.type==='M')contours++;else if(c.type!=='Z')segments++;
  }
  const ranges=[];
  for(const cp of [...mapping.keys()].sort((a,b)=>a-b)){
    if(ranges.at(-1)?.[1]===cp-1) ranges.at(-1)[1]=cp; else ranges.push([cp,cp]);
  }
  return {font,mapping,glyphs,ranges,info:{family:name(font,'fontFamily'),style:name(font,'fontSubfamily'),units:font.unitsPerEm,ascender:font.ascender,descender:font.descender,bytes:buffer.byteLength,glyphCount:font.numGlyphs,unicodeCount:mapping.size,contours,segments}};
}
const presets={digits:/^[0-9]$/, latin:/^\p{Script=Latin}$/u, cyrillic:/^\p{Script=Cyrillic}$/u, ascii:/^[\x20-\x7E]$/, both:/^[\p{Script=Latin}\p{Script=Cyrillic}]$/u};
export function selectGlyphs(source,preset,text){
  const cps=preset==='custom'?[...new Set([...text].map(ch=>ch.codePointAt(0)))]:[...source.mapping.keys()].filter(cp=>preset==='all'||presets[preset]?.test(String.fromCodePoint(cp)));
  const ids=new Map();
  for(const cp of cps){const id=source.mapping.get(cp);if(id){if(!ids.has(id))ids.set(id,[]);ids.get(id).push(cp);}}
  return [...ids];
}
export function extractGlyphs(source, selection, truncation){
  const {units,family,style,ascender,descender}=source.info;
  const contours=[],outlines=[];
  const glyphs=selection.map(([id,codes])=>{
    const g=source.font.glyphs.get(id), p=g.getBoundingBox();
    const flat=flatten(g.path.commands,units);contours.push(flat);outlines.push(flat.length?g.path.commands:[]);
    return {id,codes,advance:g.advanceWidth??0,bearing:g.leftSideBearing??p.x1,bbox:[p.x1,p.y1,p.x2,p.y2],empty:!flat.length};
  });
  return {metadata:{units,family,style,ascender,descender,truncation,glyphs},contours,outlines};
}
