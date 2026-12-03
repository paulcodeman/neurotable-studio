import opentype from 'opentype.js';
import {yieldUI} from './Benchmark.js';

async function fontEditor(){return import('fonteditor-core');}
let woffReady;
export async function exportOutlineFont(engine,type,width,options,onProgress=()=>{}){
  const {metadata:m}=engine, glyphs=[new opentype.Glyph({name:'.notdef',advanceWidth:Math.round(m.units/2),path:new opentype.Path()})];
  for(const [i,g] of m.glyphs.entries()){
    const path=new opentype.Path(), commands=engine.outline(i,{resolution:width,...options}), u=m.units;
    for(const c of commands){
      const {x,y,x1,y1}=c;
      if(c.type==='M')path.moveTo(x*u,y*u);else if(c.type==='L')path.lineTo(x*u,y*u);
      else if(c.type==='Q')path.quadraticCurveTo(x1*u,y1*u,x*u,y*u);
      else if(c.type==='C')path.curveTo(x1*u,y1*u,c.x2*u,c.y2*u,x*u,y*u);else path.close();
    }
    // opentype.js 1.x does not copy options.unicodes; cmap 12 is inferred from glyph.unicode.
    const glyph=new opentype.Glyph({name:`uni${g.codes[0].toString(16).toUpperCase()}`,unicode:g.codes.find(cp=>cp>0xffff)??g.codes[0],advanceWidth:Math.round(g.advance),path});
    glyph.unicodes=[...g.codes];
    glyph.leftSideBearing=Math.round(g.bearing);glyphs.push(glyph);onProgress(i+1,m.glyphs.length);await yieldUI();
  }
  const otf=new opentype.Font({familyName:`${m.family||'Neural'} Neuro`,styleName:m.style||'Regular',unitsPerEm:m.units,ascender:Math.round(m.ascender),descender:Math.min(0,Math.round(m.descender)),glyphs}).toArrayBuffer();
  if(type==='otf')return otf;
  const {createFont}=await fontEditor(), font=createFont(otf,{type:'otf'});
  font.get().glyf.forEach((g,i)=>{if(i&&m.glyphs[i-1])g.leftSideBearing=Math.round(m.glyphs[i-1].bearing);});
  return font.write({type:'ttf',toBuffer:false});
}
async function gzip(buffer){if(!globalThis.CompressionStream)return null;return (await new Response(new Blob([buffer]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()).byteLength;}
export async function baselines(original,metadata){
  const {createFont,woff2}=await fontEditor(), type=new DataView(original).getUint32(0)===0x4f54544f?'otf':'ttf';
  const cps=metadata.glyphs.flatMap(g=>g.codes), allowed=new Set(cps);
  const font=createFont(original,{type,subset:cps,compound2simple:true,hinting:false});
  const data=font.get();for(const g of data.glyf)if(g.unicode)g.unicode=g.unicode.filter(cp=>allowed.has(cp));
  const subset=font.write({type:'ttf',toBuffer:false});
  const actual=Object.entries(opentype.parse(subset).tables.cmap.glyphIndexMap).filter(([,id])=>id!==0).map(([cp])=>+cp);
  if(actual.length!==allowed.size||actual.some(cp=>!allowed.has(cp)))throw Error('Кодек поднабора не сохранил выбранный Unicode-набор');
  const result={full:original.byteLength,fullGzip:await gzip(original),subset:subset.byteLength,subsetGzip:await gzip(subset),wof:null,source:type};
  try{
    woffReady??=import('../../node_modules/fonteditor-core/woff2/woff2.wasm?url').then(({default:wasm})=>woff2.init(wasm));
    await woffReady;result.wof=font.write({type:'woff2',toBuffer:false}).byteLength;
  }catch(error){result.woffError=error.message;}
  return result;
}
