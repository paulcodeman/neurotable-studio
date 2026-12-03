import * as tf from '@tensorflow/tfjs';
import {checkArchitecture,layout,transferWeights} from './Architecture.js';
import {random} from './DatasetBuilder.js';

const fakeQuant=max=>tf.customGrad(x=>{
  const scale=x.abs().max().div(max).maximum(1e-12);
  return {value:x.div(scale).round().clipByValue(-max,max).mul(scale),gradFunc:dy=>dy};
});

export async function chooseBackend(preference='auto'){
  if((preference==='auto'||preference==='webgpu')&&globalThis.navigator?.gpu) try{await import('@tensorflow/tfjs-backend-webgpu');}catch(error){console.warn(error);}
  const order=[...new Set([...(preference==='auto'?[]:[preference]),...(preference==='cpu'?[]:['webgpu','webgl']),'cpu'])];
  for(const name of order)try{
    if(!tf.findBackendFactory(name)||!await tf.setBackend(name))continue;
    await tf.ready();const probe=tf.tidy(()=>tf.tensor2d([2],[1,1]).matMul(tf.tensor2d([3],[1,1])));
    try{if((await probe.data())[0]!==6)continue;}finally{probe.dispose();}
    if(name!=='cpu'){
      const smoke=new Trainer({embedding:2,width:8,layers:1,fourier:1,activation:'tanh'},{glyphs:[{},{}]},{seed:11,lr:.002,clip:1});
      try{if(!Number.isFinite(await smoke.train({ids:new Int32Array([0,1]),xy:new Float32Array([.1,.3,.2,.4]),target:new Float32Array([-.2,0,.5,0])},.002)))continue;}
      finally{smoke.dispose();}
    }
    return name;
  }catch(error){console.warn(name,error);}
  throw Error('TensorFlow.js backend недоступен');
}
export class Trainer{
  constructor(a,metadata,config,weights){
    checkArchitecture(a);this.a=a;this.metadata=metadata;this.config=config;
    const shape=this.shape=layout(a,metadata.glyphs.length), rng=random(config.seed);
    this.vars=[];
    try{
      for(const [i,s] of shape.tensors.entries())this.vars.push(tf.tidy(()=>{
        const length=s.reduce((m,n)=>m*n,1), values=weights?.[i]??new Float32Array(length);
        if(!weights&&s.length===2){
          const layer=(i-(a.embedding?1:0))/2;
          const limit=layer<0?.3:a.activation==='siren'?(layer===0?1/s[0]:Math.sqrt(6/s[0])/30):Math.sqrt(6/(s[0]+s[1]));
          for(let j=0;j<length;j++) values[j]=(rng()*2-1)*limit;
        }
        return tf.variable(tf.tensor(values,s));
      }));
      this.optimizer=tf.train.adam(config.lr);
    }catch(error){this.vars.forEach(v=>v.dispose());throw error;}
    this.fake=config.qat==='INT4'?fakeQuant(7):config.qat==='INT8'?fakeQuant(127):null;
  }
  forward(ids,xy,quantized=false){
    const {a,shape,vars}=this;let p=0;
    const weight=()=>quantized&&this.fake?this.fake(vars[p++]):vars[p++];
    const id=a.embedding?tf.gather(weight(),ids):tf.stack(Array.from({length:shape.id},(_,i)=>ids.div(2**i).floor().mod(2).mul(2).sub(1)),1);
    const features=[id,xy];
    for(let i=0;i<a.fourier;i++){const f=xy.mul(2**i*Math.PI);features.push(f.sin(),f.cos());}
    let h=tf.concat(features,1);
    for(let i=0;i<=a.layers;i++){
      h=h.matMul(weight()).add(weight());
      if(i<a.layers)h=a.activation==='tanh'?h.tanh():a.activation==='relu'?h.relu():h.mul(30).sin();
    }
    return h;
  }
  loss(batch,config=this.config){
    const n=batch.ids.length,p=this.forward(tf.tensor1d(batch.ids,'int32'),tf.tensor2d(batch.xy,[n,2]),true);
    const [d,c]=tf.split(tf.tensor2d(batch.target,[n,2]),2,1), residual=p.sub(d), diff=residual.square();
    if(config.geometry==='curve'){
      const share=(config.curveLoss??0)/100;
      if(!share)return diff.mean();
      const abs=residual.abs(), quadratic=abs.minimum(.05);
      const huber=quadratic.square().add(abs.sub(quadratic).mul(.1));
      return diff.mul(1-share).add(huber.mul(share)).mean();
    }
    const near=d.abs().mul(-5).exp();
    const regression=diff.mul(near.mul(config.near??2).add(1));
    const sign=tf.softplus(p.mul(d.sign()).mul(-6)).mul(tf.scalar(1).sub(c));
    return regression.add(sign.mul(config.sign??.06)).add(p.square().mul(c).mul(config.contour??2)).mean();
  }
  async train(batch,lr){
    this.optimizer.learningRate=lr;
    const cost=tf.tidy(()=>{
      const {value,grads}=tf.variableGrads(()=>this.loss(batch),this.vars);
      const max=this.config.clip;
      if(max>0){const scale=tf.minimum(1,tf.scalar(max).div(tf.addN(Object.values(grads).map(g=>g.square().sum())).sqrt().add(1e-8)));for(const k of Object.keys(grads))grads[k]=grads[k].mul(scale);}
      this.optimizer.applyGradients(this.vars.map(v=>({name:v.name,tensor:grads[v.name]})));
      return value;
    });
    try{return (await cost.data())[0];}finally{cost.dispose();}
  }
  async validate(batch,config){const t=tf.tidy(()=>this.loss(batch,config));try{return (await t.data())[0];}finally{t.dispose();}}
  async quality(batch){
    const t=tf.tidy(()=>this.forward(tf.tensor1d(batch.ids,'int32'),tf.tensor2d(batch.xy,[batch.ids.length,2]),true));
    try{
      const values=await t.data(),curve=this.config.geometry==='curve';
      let total=0,boundary=0,fills=0,points=0,misses=0;
      for(let i=0;i<values.length;i++){
        const target=batch.target[i*2], exact=batch.target[i*2+1], error=(values[i]-target)**2;
        total+=error;
        if(!curve&&(exact||Math.abs(target)<=.25)){boundary+=error;points++;}
        if(!curve&&!exact&&Math.abs(target)>.05){fills++;if((values[i]<0)!==(target<0))misses++;}
      }
      return {score:total/values.length,boundary:points?boundary/points:0,sign:fills?misses/fills:0};
    }finally{t.dispose();}
  }
  async predict(ids,xy){const t=tf.tidy(()=>this.forward(tf.tensor1d(ids,'int32'),tf.tensor2d(xy,[ids.length,2])));try{return await t.data();}finally{t.dispose();}}
  async snapshot(){return Promise.all(this.vars.map(async v=>Float32Array.from(await v.data())));}
  async transplant(architecture,weights){
    const initial=transferWeights(architecture,this.a,this.metadata.glyphs.length,weights,await this.snapshot());
    tf.tidy(()=>this.vars.forEach((v,i)=>v.assign(tf.tensor(initial[i],v.shape))));
  }
  async checkpoint(){const all=await this.optimizer.getWeights();try{return await Promise.all(all.map(async ({name,tensor})=>({name,shape:tensor.shape,values:await tensor.data()})));}finally{all[0]?.tensor.dispose();}}
  async restore(items){
    if(!items?.length)return;
    const weights=items.map(({name,shape,values})=>({name,tensor:tf.tensor(values,shape,name==='iter'?'int32':'float32')}));
    try{await this.optimizer.setWeights(weights);}finally{weights.forEach(w=>w.tensor.dispose());}
  }
  memory(){return tf.memory();}
  dispose(){this.optimizer.dispose();this.vars.forEach(v=>v.dispose());}
}
