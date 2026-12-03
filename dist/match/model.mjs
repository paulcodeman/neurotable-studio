import {norm} from '../model.mjs';
export const format='neuromatch-linear-v1';
export const signals=['Общие слова','Общие фрагменты','Совпадение кодов','Расхождение кодов','Общие числа','Расхождение чисел','Точное название','Совпадение SKU'];
const count=signals.length;
const tokens=s=>norm(String(s??'')).match(/[\p{L}\p{N}]+/gu)?.slice(0,100)??[];
export function describe(title,sku=''){
  const raw=String(title??'').slice(0,1000), words=tokens(raw), chars=Array.from(words.join(' '));
  const grams=new Set();
  for(let i=0;i+2<chars.length;i++)grams.add(chars.slice(i,i+3).join(''));
  const all=new Set(words);
  return {name:words.join(' '),all,grams,codes:new Set(words.filter(x=>/\p{L}/u.test(x)&&/\p{N}/u.test(x))),
    nums:new Set(words.filter(x=>/^\p{N}+$/u.test(x))),sku:tokens(String(sku).slice(0,120)).join('')};
}
function intersection(a,b){let n=0;for(const x of a)if(b.has(x))n++;return n;}
function ratio(a,b){const n=intersection(a,b);return n/(a.size+b.size-n||1);}
export function vector(a,b){
  const nc=intersection(a.codes,b.codes),nn=intersection(a.nums,b.nums);
  return [ratio(a.all,b.all),2*intersection(a.grams,b.grams)/(a.grams.size+b.grams.size||1),
    a.codes.size&&b.codes.size?nc/Math.max(a.codes.size,b.codes.size):0,
    +(a.codes.size>0&&b.codes.size>0&&!nc),
    a.nums.size&&b.nums.size?nn/Math.max(a.nums.size,b.nums.size):0,
    +(a.nums.size>0&&b.nums.size>0&&!nn), +(!!a.name&&a.name===b.name), +(!!a.sku&&a.sku===b.sku)];
}
const sigmoid=x=>1/(1+Math.exp(-x));
function evaluate(m,x){return sigmoid(x.reduce((s,v,i)=>s+m.weights[i]*v,m.bias));}
export function decision(model,a,b,threshold=.80){
  const evidence=vector(a,b);
  if(!a.name||!b.name)return {score:null,status:'review',evidence};
  const score=evaluate(model,evidence);
  return {score,status:score>=threshold?'match':score<=1-threshold?'different':'review',evidence};
}
function metric(m, rows){
  let tp=0,fp=0,fn=0,correct=0,skuCorrect=0;
  for(const {x,y} of rows){
    const p=+(evaluate(m,x)>=.5);
    correct+=+(p===y);skuCorrect+=+(x[7]===y);
    if(p&&y)tp++;else if(p)fp++;else if(y)fn++;
  }
  return {f1:2*tp/(2*tp+fp+fn||1),accuracy:correct/rows.length,skuAccuracy:skuCorrect/rows.length};
}
export function fit(rows){
  if(rows.length>5000)throw Error('До 5 000 размеченных пар.');
  const seen=new Map(), ready=[];
  for(const r of rows){
    const a=describe(r.left,r.leftSku),b=describe(r.right,r.rightSku);
    if(!a.name||!b.name||![0,1].includes(r.same))throw Error('В каждой строке нужны два названия и метка 0 или 1.');
    const key=[a,b].map(x=>JSON.stringify([x.name,x.sku])).sort().join('\u0001');
    if(seen.has(key)){if(seen.get(key)!==r.same)throw Error('У одинаковой пары разные метки.');continue;}
    seen.set(key,r.same);ready.push({a,b,x:vector(a,b),y:r.same,g:String(r.group??'').trim()});
  }
  const both=xs=>xs.filter(r=>r.y===1).length>=2&&xs.filter(r=>r.y===0).length>=2;
  if(!both(ready))throw Error('Нужно хотя бы две разные пары каждого класса (0 и 1).');
  let training=ready, holdout=[];
  // Refuse to report a holdout when the same title crosses group boundaries.
  const ownership=new Map();let independent=ready.every(r=>!!r.g);
  for(const r of ready)for(const e of [r.a,r.b]){if(ownership.has(e.name)&&ownership.get(e.name)!==r.g)independent=false;ownership.set(e.name,r.g);}
  const gs=[...new Set(ready.map(r=>r.g))].sort();
  if(independent&&gs.length>=4){
    for(let i=0;i<gs.length;i++){
      const n=Math.max(1,Math.floor(gs.length/4)), keys=new Set(Array.from({length:n},(_,j)=>gs[(i+j)%gs.length]));
      const a=ready.filter(r=>!keys.has(r.g)), b=ready.filter(r=>keys.has(r.g));
      if(both(a)&&b.some(r=>r.y===0)&&b.some(r=>r.y===1)){training=a;holdout=b;break;}
    }
  }
  const m={format,weights:Array(count).fill(0),bias:0};
  const positive=training.filter(r=>r.y===1).length;
  for(let e=0;e<320;e++){
    const grad=Array(count).fill(0);let bias=0,sum=0;
    for(const {x,y} of training){
      const w=y?0.5/positive:0.5/(training.length-positive), p=(evaluate(m,x)-y)*w;bias+=p;sum+=w;
      for(let j=0;j<count;j++)grad[j]+=p*x[j];
    }
    const rate=.9/(1+e*.003);m.bias-=rate*bias/sum;
    for(let j=0;j<count;j++)m.weights[j]-=rate*(grad[j]/sum+.008*m.weights[j]);
  }
  return {model:m,training:training.length,holdout:holdout.length,metrics:holdout.length?metric(m,holdout):null};
}
export function unpack(raw){
  const m=JSON.parse(raw);
  if(m?.format!==format||!Array.isArray(m.weights)||m.weights.length!==count||[...m.weights,m.bias].some(x=>!Number.isFinite(x)||Math.abs(x)>100))throw Error('Не поддерживаемый формат NeuroMatch.');
  return m;
}
export async function matchCatalogs(model,left,right,threshold=.8,yieldControl=()=>Promise.resolve()){
  if(!left.length||!right.length||left.length>250||right.length>250)throw Error('В каждом каталоге нужно от 1 до 250 позиций.');
  const prepare=r=>r.map(o=>({...o,d:describe(o.title,o.sku)}));
  const aa=prepare(left),bb=prepare(right),out=[];
  for(const [i,a] of aa.entries()){
    if(!a.d.name){out.push({a,b:null,score:null,status:'review'});continue;}
    let best=null,runner=0;
    for(const b of bb){
      if(!b.d.name)continue;
      const r=decision(model,a.d,b.d,threshold);
      if(!best||r.score>best.score){runner=best?.score??0;best={a,b,...r};}
      else runner=Math.max(runner,r.score);
    }
    if(!best)out.push({a,b:null,score:null,status:'review'});
    else out.push({...best,status:best.status==='match'&&best.score-runner<.08?'review':best.status});
    if(i%20===19)await yieldControl();
  }
  return out;
}
