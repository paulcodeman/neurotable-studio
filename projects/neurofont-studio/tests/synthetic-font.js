import {createFont} from 'fonteditor-core';
import opentype from 'opentype.js';

const box=(p,x0,y0,x1,y1,reverse=false)=>{
  p.moveTo(x0,y0);if(reverse){p.lineTo(x0,y1);p.lineTo(x1,y1);p.lineTo(x1,y0);}else{p.lineTo(x1,y0);p.lineTo(x1,y1);p.lineTo(x0,y1);}p.close();
};
export function syntheticFont(type='ttf'){
  const empty=new opentype.Path(), zero=new opentype.Path(), one=new opentype.Path();
  box(zero,40,-30,620,710);box(zero,185,105,475,575,true);
  box(one,240,-30,420,710);
  const glyphs=[['.notdef',undefined,empty,690],['space',32,empty,310],['zero',48,zero,690],['one',49,one,690]].map(([name,unicode,path,advanceWidth])=>new opentype.Glyph({name,unicode,path,advanceWidth}));
  const data=new opentype.Font({familyName:'Synthetic Lab',styleName:'Regular',unitsPerEm:1000,ascender:800,descender:-200,glyphs}).toArrayBuffer();
  return type==='ttf'?createFont(data,{type:'otf'}).write({type:'ttf',toBuffer:false}):data;
}
