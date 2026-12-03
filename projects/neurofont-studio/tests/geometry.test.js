import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flatten,lineDistance2,glyphDomain} from '../src/core/Geometry.js';
import {createSDF,sampleGrid} from '../src/core/SDFGenerator.js';
import {area,marchingSquares} from '../src/core/ContourExtractor.js';
import {svgDocument,vectorize} from '../src/core/Vectorizer.js';
import {compare} from '../src/core/Benchmark.js';
import {parseFont,selectGlyphs,extractGlyphs} from '../src/core/FontParser.js';
import {dataset} from '../src/core/DatasetBuilder.js';
import {syntheticFont} from './synthetic-font.js';

const rect=(a,b)=>[[a,a],[b,a],[b,b],[a,b],[a,a]];
test('segments, quadratic/cubic subdivision and global em coordinates',()=>{
  assert.equal(lineDistance2(2,1,[0,0],[1,0]),2);
  assert.equal(lineDistance2(.5,1,[0,0],[1,0]),1);
  const [ring]=flatten([{type:'M',x:-100,y:0},{type:'Q',x1:0,y1:500,x:100,y:0},{type:'C',x1:180,y1:-200,x2:-180,y2:-200,x:-100,y:0},{type:'Z'}],1000);
  assert.ok(ring.length>20);assert.deepEqual(ring[0],[-.1,0]);assert.deepEqual(ring[0],ring.at(-1));assert.ok(ring.some(p=>p[1]===.25));assert.ok(ring.some(p=>p[1]<0));
  const d=glyphDomain({bbox:[-100,-240,420,600]},{units:1000});assert.ok(d.y<-.24&&d.x<-.1&&d.y+d.size>.6);
});
test('rectangle, nonzero winding, hole and signed distance clipping',()=>{
  const sdf=createSDF([rect(0,1),rect(.25,.75).reverse()],.25);
  assert.equal(sdf.at(.5,.5),.25);assert.equal(sdf.at(.125,.5),-.125);assert.equal(sdf.at(3,3),.25);assert.equal(Math.abs(sdf.at(0,.5)),0);
  assert.equal(createSDF([rect(0,1),rect(.25,.75)],.25).at(.5,.5),-.25);
  const circle=Array.from({length:257},(_,i)=>[Math.cos(i*2*Math.PI/256),Math.sin(i*2*Math.PI/256)]);
  const f=createSDF([circle],2);
  assert.ok(Math.abs(f.at(0,0)+1)<.0001);assert.ok(Math.abs(f.at(.25,.25)-(Math.hypot(.25,.25)-1))<.0001);assert.equal(f.at(1.5,0),.5);
});
test('TTF and OTF parse empty glyph, Unicode, metrics and reproducible balanced batch',()=>{
  for(const type of ['ttf','otf']){
    const source=parseFont(syntheticFont(type));assert.equal(source.info.family,'Synthetic Lab');assert.equal(source.info.units,1000);
    const {metadata,contours}=extractGlyphs(source,selectGlyphs(source,'custom','0 11'),.12);
    assert.deepEqual(metadata.glyphs.map(g=>g.codes[0]),[48,32,49]);assert.equal(metadata.glyphs[1].empty,true);assert.equal(metadata.glyphs[0].bbox[1],-30);assert.equal(metadata.glyphs[0].advance,690);
    const data=dataset(metadata,contours,{seed:42,mix:[50,25,15,10]}), b=data.batch(0,96);assert.deepEqual(data.batch(0,96),b);assert.notDeepEqual(data.batch(0,96,true).xy,b.xy);
    for(let i=0;i<3;i++)assert.equal(b.ids.filter(x=>x===i).length,32);
  }
  assert.throws(()=>parseFont(new ArrayBuffer(16)));
});
test('Marching squares closes contours, retains hole orientation, exports a real path',()=>{
  const g=sampleGrid(createSDF([rect(0,1),rect(.25,.75).reverse()],.12).at,{x:-.2,y:-.2,size:1.4},100);
  const rings=marchingSquares(g);assert.equal(rings.length,2);const sizes=rings.map(area).sort((a,b)=>a-b);assert.ok(Math.abs(sizes[0]+.25)<.002);assert.ok(Math.abs(sizes[1]-1)<.002);
  const commands=vectorize(g);assert.equal(commands.filter(c=>c.type==='Z').length,2);assert.match(svgDocument(commands,g.domain),/<path .*d="M/);
});
test('metrics count masks, distances and perfect agreement',()=>{
  const a={width:2,height:2,domain:{size:1},data:new Float32Array([-1,-1,1,1])}, b={...a,data:new Float32Array([-1,1,-1,1])};
  const r=compare(a,b);assert.equal(r.iou,1/3);assert.equal(r.dice,.5);assert.equal(r.mismatch,.5);assert.equal(r.mae,1);assert.equal(r.rmse,Math.sqrt(2));
  assert.deepEqual(compare(a,a),{iou:1,dice:1,mismatch:0,mae:0,rmse:0,boundary:0,step:1});
});
