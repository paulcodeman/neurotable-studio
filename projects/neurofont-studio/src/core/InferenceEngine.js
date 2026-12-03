import {layout} from './Architecture.js';
import {decodeNeuralFont} from './Codec.js';
import {glyphDomain,flatten} from './Geometry.js';
import {sampleGrid,createSDF} from './SDFGenerator.js';
import {svgDocument,vectorize} from './Vectorizer.js';
import {curveTypes,curveKeys,curvePosition,curveSlot,normalizePath} from './CurveData.js';

export class NeuralFont{
  static async load(buffer){return new NeuralFont(decodeNeuralFont(buffer));}
  constructor({architecture,metadata,weights=[],geometry='sdf',topology,outlines}){
    Object.assign(this,{architecture,metadata,weights,geometry,topology,outlines});
    this.shape=architecture?layout(architecture,metadata.glyphs.length):null;this.mapping=new Map();this.cache=new Map();this.curveCache=new Map();
    metadata.glyphs.forEach((g,id)=>g.codes.forEach(cp=>this.mapping.set(cp,id)));
  }
  glyphId(char){const id=typeof char==='number'?char:this.mapping.get(char.codePointAt(0));if(!Number.isInteger(id)||!this.metadata.glyphs[id])throw Error(`Нет глифа: ${char}`);return id;}
  network(id){
    const a=this.architecture,{widths,id:k}=this.shape,w=this.weights;
    const work=widths.map(n=>new Float64Array(n)), input=work[0];
    for(let i=0;i<k;i++)input[i]=a.embedding?w[0][id*k+i]:((id>>i)&1)*2-1;
    return (x,y)=>{
      input[k]=x;input[k+1]=y;
      for(let j=0;j<a.fourier;j++){const f=2**j*Math.PI,i=k+2+j*4;input[i]=Math.sin(x*f);input[i+1]=Math.sin(y*f);input[i+2]=Math.cos(x*f);input[i+3]=Math.cos(y*f);}
      let p=+!!a.embedding;
      for(let i=1;i<work.length;i++){
        const from=work[i-1],to=work[i],matrix=w[p++],bias=w[p++];to.set(bias);
        for(let r=0;r<from.length;r++)for(let c=0;c<to.length;c++)to[c]+=from[r]*matrix[r*to.length+c];
        if(i<work.length-1)for(let c=0;c<to.length;c++)to[c]=a.activation==='relu'?Math.max(0,to[c]):a.activation==='tanh'?Math.tanh(to[c]):Math.sin(to[c]*30);
      }return work.at(-1)[0];
    };
  }
  curve(id,{fresh=false}={}){
    if(!fresh&&this.curveCache.has(id))return this.curveCache.get(id);
    let commands;
    if(this.geometry==='direct')commands=normalizePath(this.outlines[id],this.metadata.units);
    else{
      const f=this.network(id),ops=this.topology[id];
      commands=Array.from(ops,(op,i)=>{
        const x=curvePosition(i,ops.length),c={type:curveTypes[op]};
        curveKeys[op].forEach((key,j)=>{const v=f(x,curveSlot(j));if(!Number.isFinite(v)||Math.abs(v)>128)throw Error('Модель предсказала недопустимую координату Безье');c[key]=v;});return c;
      });
    }
    const item={commands};
    if(!fresh){if(this.curveCache.size>=128)this.curveCache.delete(this.curveCache.keys().next().value);this.curveCache.set(id,item);}
    return item;
  }
  evaluator(id,fresh=false){
    if(this.geometry==='sdf'){const f=this.network(id);return (x,y)=>f(x,y)*this.metadata.truncation;}
    const item=this.curve(id,{fresh});
    // Direct mode flattens the source-unit coordinates with the same operation as the reference.
    item.field??=createSDF(this.geometry==='direct'?flatten(this.outlines[id],this.metadata.units):flatten(item.commands),this.metadata.truncation);
    return item.field.at;
  }
  evaluate(char,x,y){return this.evaluator(this.glyphId(char))(x,y);}
  evaluateBatch(char,xy){const f=this.evaluator(this.glyphId(char)), result=new Float32Array(xy.length/2);for(let i=0;i<result.length;i++)result[i]=f(xy[2*i],xy[2*i+1]);return result;}
  cacheSet(key,grid){if(this.cache.size>=24)this.cache.delete(this.cache.keys().next().value);this.cache.set(key,grid);}
  renderGlyph(char,{width=128,height=width,fresh=false}={}){
    if(![width,height].every(n=>Number.isInteger(n)&&n>=2&&n<=2048))throw Error('Разрешение SDF должно быть от 2 до 2048');
    const id=this.glyphId(char),key=`${id}/${width}/${height}`,g=this.metadata.glyphs[id];
    if(!fresh&&this.cache.has(key))return this.cache.get(key);
    const grid=sampleGrid(g.empty?()=>this.metadata.truncation:this.evaluator(id,fresh),glyphDomain(g,this.metadata),width,height);
    if(!fresh)this.cacheSet(key,grid);return grid;
  }
  renderBitmap(char,options){const {data,...grid}=this.renderGlyph(char,options);return {...grid,data:Uint8Array.from(data,v=>v<0?255:0)};}
  outline(char,{resolution=128,fresh=false,...options}={}){
    const id=this.glyphId(char);
    return this.geometry==='sdf'?vectorize(this.renderGlyph(id,{width:resolution,fresh}),options):this.curve(id,{fresh}).commands;
  }
  renderSVG(char,options){const id=this.glyphId(char);return svgDocument(this.outline(id,options),glyphDomain(this.metadata.glyphs[id],this.metadata));}
}
