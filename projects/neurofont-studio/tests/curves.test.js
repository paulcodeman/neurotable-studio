import {test} from 'node:test';
import assert from 'node:assert/strict';
import {NeuralFont} from '../src/core/InferenceEngine.js';
import {encodeNeuralFont,decodeNeuralFont,estimateBytes} from '../src/core/Codec.js';
import {curveTopology,normalizePath} from '../src/core/CurveData.js';
import {curveDataset} from '../src/core/CurveDataset.js';
import {Trainer,chooseBackend} from '../src/core/Trainer.js';
import {createSDF} from '../src/core/SDFGenerator.js';
import {flatten} from '../src/core/Geometry.js';
import {benchmark} from '../src/core/Benchmark.js';
import {parseFont,selectGlyphs,extractGlyphs} from '../src/core/FontParser.js';
import {syntheticFont} from './synthetic-font.js';

test('NFNT v2 DELTA round-trips quadratic/cubic commands, fractional units, holes and empty glyphs',async()=>{
  const path=[{type:'M',x:-128,y:0},{type:'Q',x1:-400.125,y1:450,x:0,y:600},{type:'C',x1:190,y1:650,x2:645,y2:275.0000001,x:500,y:0},{type:'Z'},
    {type:'M',x:120,y:100},{type:'L',x:220,y:220},{type:'L',x:260,y:100},{type:'Z'}];
  const metadata={family:'Curves',style:'Regular',units:1000,truncation:Math.fround(.12),ascender:800,descender:-200,glyphs:[
    {id:1,codes:[65],advance:650,bearing:-128,bbox:[-145,0,600,620],empty:false},{id:2,codes:[32],advance:300,bearing:0,bbox:[0,0,0,0],empty:true}]};
  const model={metadata,geometry:'direct',outlines:[path,[]]}, data=encodeNeuralFont(model,metadata);
  assert.equal(data.byteLength,estimateBytes(null,metadata,'FP32',model).total);
  const decoded=decodeNeuralFont(data);assert.equal(decoded.type,'DELTA');assert.deepEqual(decoded.outlines,model.outlines);assert.deepEqual(decoded.weights,[]);
  const font=await NeuralFont.load(data);
  assert.deepEqual(font.outline('A'),normalizePath(path,1000));assert.deepEqual(font.outline(' '),[]);
  assert.match(font.renderSVG('A'),/\bM[^Q]+Q[^C]+C/);
  const [measure]=await benchmark(font,model.outlines.map(p=>createSDF(flatten(p,1000),metadata.truncation)),[32]);
  assert.equal(measure.mean.iou,1);assert.equal(measure.mean.boundary,0);
  const corrupt=data.slice(0);new Uint8Array(corrupt)[45]^=1;assert.throws(()=>decodeNeuralFont(corrupt),/сумма/);
});

test('Bezier MLP trains on curve coordinates, exports only topology and quantized weights',async t=>{
  await chooseBackend('cpu');
  const source=parseFont(syntheticFont()),{metadata,outlines,contours}=extractGlyphs(source,selectGlyphs(source,'digits'),.12);
  const architecture={embedding:4,width:24,layers:2,fourier:2,activation:'tanh'}, config={geometry:'curve',seed:42,lr:.003,clip:1};
  const d=curveDataset(metadata,outlines,config), tnet=new Trainer(architecture,metadata,config), start=performance.now();
  try{
    const check=d.batch(0,128),initial=await tnet.validate(check);
    for(let step=0;step<360;step++)await tnet.train(d.batch(step,128),config.lr);
    const seconds=(performance.now()-start)/1e3, loss=await tnet.validate(check), topology=curveTopology(outlines), model={architecture,metadata,geometry:'curve',topology,weights:await tnet.snapshot()};
    const b=encodeNeuralFont(model,metadata,{type:'INT8'}), fp=new NeuralFont(model), quant=await NeuralFont.load(b), decoded=decodeNeuralFont(b);
    assert.equal(b.byteLength,estimateBytes(architecture,metadata,'INT8',model).total);assert.equal(decoded.geometry,'curve');assert.equal(decoded.outlines,undefined);assert.deepEqual(decoded.topology,topology);
    assert.equal(loss<initial*.1,true);assert.deepEqual(quant.outline('0').map(c=>c.type),outlines[0].map(c=>c.type));
    const fields=contours.map(c=>createSDF(c,Math.fround(metadata.truncation))), [before]=await benchmark(fp,fields,[64]),[after]=await benchmark(quant,fields,[64]);
    assert.ok(after.mean.iou>.75);assert.match(quant.renderSVG('0'),/<path.*d="M/);
    const direct=encodeNeuralFont({geometry:'direct',outlines},metadata);
    t.diagnostic(JSON.stringify({initial,loss,steps:360,seconds,fpIoU:before.mean.iou,int8IoU:after.mean.iou,svgMs:after.mean.svgMs,bytes:b.byteLength,directBytes:direct.byteLength}));
  }finally{tnet.dispose();}
});
