import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pack,unpack,toHalf,fromHalf} from '../src/core/Quantizer.js';
import {encodeNeuralFont,decodeNeuralFont,estimateBytes} from '../src/core/Codec.js';
import {NeuralFont} from '../src/core/InferenceEngine.js';
import {Trainer,chooseBackend} from '../src/core/Trainer.js';
import {TrainingSession} from '../src/core/TrainingSession.js';
import {AutoCorrection,correctionLabels} from '../src/core/AutoCorrection.js';
import {parseFont,selectGlyphs,extractGlyphs} from '../src/core/FontParser.js';
import {dataset} from '../src/core/DatasetBuilder.js';
import {benchmark} from '../src/core/Benchmark.js';
import {exportOutlineFont} from '../src/core/FontExporter.js';
import {syntheticFont} from './synthetic-font.js';

const source=parseFont(syntheticFont());
const {metadata,contours}=extractGlyphs(source,selectGlyphs(source,'digits'),.12);
const config={seed:42,lr:.003,mix:[50,25,15,10],clip:1};
const architecture={embedding:4,width:24,layers:2,fourier:2,activation:'tanh'};
const ready=chooseBackend('cpu');

test('real INT4 nibble packing, signed unpacking and FP16 rounding',()=>{
  const {bytes,scale}=pack([-7,7,-1,1,2],3);assert.deepEqual([...bytes],[0x79,0x1f,0x02]);assert.equal(bytes.byteLength,3);
  assert.deepEqual([...unpack(new DataView(bytes.buffer),0,5,3,scale)],[-7,7,-1,1,2]);
  assert.equal(toHalf(1),0x3c00);assert.equal(toHalf(2**-24),1);assert.equal(toHalf(1+2**-11),0x3c00);assert.equal(fromHalf(0xbc00),-1);assert.equal(fromHalf(toHalf(-0)),-0);
});
test('FP32 runtime agrees with TF for all activations and both glyph encodings',async()=>{
  await ready;
  const ids=new Int32Array([0,1,0,1]),xy=new Float32Array([.1,.3,.25,.1,-.1,1,1,0]);
  for(const activation of ['tanh','relu','siren'])for(const embedding of [0,4]){
    const a={...architecture,activation,embedding}, t=new Trainer(a,metadata,config);
    try{
      const model={architecture:a,weights:await t.snapshot()}, b=encodeNeuralFont(model,metadata), js=await NeuralFont.load(b), tf=await t.predict(ids,xy);
      tf.forEach((p,i)=>assert.ok(Math.abs(p*metadata.truncation-js.evaluate(ids[i],xy[2*i],xy[2*i+1]))<2e-6));
      for(const type of ['FP32','FP16','INT8','INT4']){
        const f=encodeNeuralFont(model,metadata,{type});assert.equal(f.byteLength,estimateBytes(a,metadata,type).total);assert.equal(decodeNeuralFont(f).type,type);
      }
      const corrupt=b.slice(0);new Uint8Array(corrupt)[40]^=1;assert.throws(()=>decodeNeuralFont(corrupt),/сумма/);assert.throws(()=>decodeNeuralFont(b.slice(0,27)),/размер/);
    }finally{t.dispose();}
  }
});
test('Adam checkpoint resumes within float tolerance; no tensor growth; QAT trains',async()=>{
  await ready;
  const d=dataset(metadata,contours,config), batch=d.batch(0,64), a=new Trainer(architecture,metadata,{...config,qat:'INT4'});
  let b;
  try{
    await a.train(batch,config.lr);
    const count=a.memory().numTensors;
    for(let i=0;i<4;i++)assert.ok(Number.isFinite(await a.train(d.batch(i+1,64),config.lr)));
    assert.equal(a.memory().numTensors,count);
    b=new Trainer(architecture,metadata,{...config,qat:'INT4'},await a.snapshot());await b.restore(await a.checkpoint());
    const p=await a.train(batch,config.lr),q=await b.train(batch,config.lr);assert.equal(p,q);
    (await a.snapshot()).forEach((v,i)=>{const restored=b.vars[i].dataSync();v.forEach((x,j)=>assert.ok(Math.abs(x-restored[j])<1e-7));});
  }finally{a.dispose();b?.dispose();}
});
test('architecture growth retains predictions when extra features, neurons and ReLU layers are inserted',async()=>{
  await ready;
  const before={...architecture,embedding:0,activation:'relu'};
  const after={...before,embedding:6,fourier:3,width:32,layers:3};
  const original=new Trainer(before,metadata,config), expanded=new Trainer(after,metadata,config);
  const batch=dataset(metadata,contours,config).batch(3,64);
  try{
    await original.train(batch,config.lr);
    await expanded.transplant(before,await original.snapshot());
    const prediction=await expanded.predict(batch.ids,batch.xy);
    const expected=await original.predict(batch.ids,batch.xy);
    prediction.forEach((value,i)=>assert.ok(Math.abs(value-expected[i])<1e-6));
    assert.ok(Number.isFinite(await expanded.train(batch,config.lr)));
  }finally{original.dispose();expanded.dispose();}
});
test('live controller rolls back weights and Adam at a batch boundary without rewinding steps',async()=>{
  await ready;
  const training={...config,batch:32,every:2};
  const data=dataset(metadata,contours,config), trainer=new Trainer(architecture,metadata,training);
  const worker={send:async ({step,size,validation,sampling})=>data.batch(step,size,validation,sampling),close(){}};
  const session=Object.assign(new TrainingSession(),{architecture,metadata,config:training,validationConfig:training,
    backend:'cpu',trainer,worker,controller:new AutoCorrection(),step:0,seconds:0,history:[],best:Infinity,stale:0});
  const settings={enabled:true,mode:'full',every:1,lr:config.lr,revision:0,
    locks:new Set(Object.keys(correctionLabels).filter(key=>key!=='width'))};
  const events=[];
  try{
    const result=await session.run({limit:4,learningRate:()=>config.lr,correction:()=>settings,onStep:()=>{
      if(session.trainer===trainer)trainer.quality=async ()=>({score:1,boundary:1,sign:0});
    },onCorrection:event=>{
      events.push(event);
      if(event.kind==='apply'){
        session.trainer.quality=async ()=>({score:2,boundary:2,sign:0});
        assert.ok(session.architecture.width>architecture.width);
      }
    }});
    assert.equal(result,'Цель по шагам достигнута');
    assert.deepEqual(events.map(({kind,step})=>[kind,step]),[['apply',2],['rollback',3]]);
    assert.equal(session.step,4);assert.equal(session.trainer,trainer);
    assert.deepEqual(session.architecture,architecture);
    assert.deepEqual(session.history.map(p=>p.step),[1,2,3,4]);
    assert.equal((await trainer.checkpoint())[0].values[0],3);
  }finally{session.dispose();}
});
test('soft correction changes the next batch and keeps that setting when disabled during the trial',async()=>{
  await ready;
  const training={...config,batch:32,every:2};
  const data=dataset(metadata,contours,config), trainer=new Trainer(architecture,metadata,training);
  const batches=[],events=[];
  const worker={send:async ({step,size,validation,sampling})=>{
    if(!validation)batches.push(size);
    return data.batch(step,size,validation,sampling);
  },close(){}};
  const session=Object.assign(new TrainingSession(),{architecture,metadata,config:training,validationConfig:training,
    backend:'cpu',trainer,worker,controller:new AutoCorrection(),step:0,seconds:0,history:[],best:Infinity,stale:0});
  const settings={enabled:true,mode:'soft',every:1,lr:config.lr,revision:0,locks:new Set(['lr','uniformMix'])};
  try{
    await session.run({limit:4,learningRate:()=>config.lr,correction:()=>settings,
      onStep:()=>{session.trainer.quality=async ()=>({score:1,boundary:1,sign:.5});},
      onCorrection:({kind,key})=>{
        events.push([kind,key]);
        if(kind==='apply'){settings.enabled=false;settings.revision++;}
      }});
    assert.deepEqual(events,[['apply','batch'],['interrupted','batch']]);
    assert.deepEqual(batches,[32,32,48,48]);
    assert.equal(session.architecture,architecture);
    assert.equal((await session.trainer.checkpoint())[0].values[0],4);
  }finally{session.dispose();}
});
test('full CPU cycle: fit real geometry, encode, reload quantized, benchmark and export TTF',async(t)=>{
  await ready;
  const d=dataset(metadata,contours,config), trainer=new Trainer(architecture,metadata,config), validation=d.batch(0,512,true), start=performance.now();
  try{
    const initial=await trainer.validate(validation);
    for(let step=0;step<480;step++)await trainer.train(d.batch(step,192),config.lr);
    const final=await trainer.validate(validation), weights=await trainer.snapshot(), model={architecture,metadata,weights}, fp=new NeuralFont(model);
    const b=encodeNeuralFont(model,metadata,{type:'INT8'}), q=await NeuralFont.load(b), sizes=[32,64,128,256,512];
    const before=await benchmark(fp,d.fields,sizes), after=await benchmark(q,d.fields,sizes);
    t.diagnostic(JSON.stringify({initial,final,steps:480,bytes:b.byteLength,seconds:(performance.now()-start)/1000,iou:before.map((r,i)=>[r.width,r.mean.iou,after[i].mean.iou]),worst64:after[1].worst.iou,boundary64:after[1].mean.boundary}));
    assert.ok(final<initial*.55);assert.ok(after[1].mean.iou>.72);assert.ok(Math.abs(before[1].mean.iou-after[1].mean.iou)<.12);
    assert.match(q.renderSVG('0',{resolution:64}),/<path .*d="M/);assert.equal(q.renderGlyph('1',{width:32}).data.length,1024);
    q.metadata.glyphs[0].codes.push(0x1d7ce); // Alias above BMP, same outline and metrics.
    for(const type of ['ttf','otf']){
      const exported=parseFont(await exportOutlineFont(q,type,64,{}));assert.equal(exported.mapping.size,3);assert.ok(exported.info.contours>0);assert.equal(exported.mapping.get(0x1d7ce),exported.mapping.get(48));
      const g=exported.font.glyphs.get(exported.mapping.get(48));assert.equal(g.advanceWidth,metadata.glyphs[0].advance);assert.equal(g.leftSideBearing,metadata.glyphs[0].bearing);
    }
  }finally{trainer.dispose();}
});
