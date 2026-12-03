export const format = 'neurotable-int8-v1';
export const norm = s => String(s).normalize('NFKC').toLowerCase().replace(/ё/g,'е').trim();
export function parseCSV(raw) {
  raw = raw.replace(/^\uFEFF/,'');
  const first = raw.split(/\r?\n/,1)[0].replace(/"(?:[^"]|"")*"/g,'');
  const count = x => first.split(x).length-1;
  const sep = [',',';','\t'].sort((a,b)=>count(b)-count(a))[0];
  const rows=[]; let row=[], s='', quoted=false, closed=false;
  const end=()=>{ row.push(s); s=''; closed=false; };
  const line=()=>{end(); if(row.some(x=>x.trim()))rows.push(row); row=[];};
  for(let i=0;i<raw.length;i++){
    const c=raw[i];
    if(quoted){if(c==='"'){if(raw[i+1]==='"'){s+='"';i++;}else{quoted=false;closed=true;}}else{s+=c;}continue;}
    if(c===sep){end();continue;}
    if(c==='\n'||c==='\r'){if(c==='\r'&&raw[i+1]==='\n')i++;line();continue;}
    if(closed){if(c===' ')continue;throw Error('После закрывающей кавычки ожидается разделитель.');}
    if(c==='"'&&!s){quoted=true;continue;} s+=c;
  }
  if(quoted)throw Error('В CSV осталась незакрытая кавычка.');
  if(row.length||s||closed)line();
  if(!rows.length)throw Error('CSV пуст.');
  const header=rows.shift().map(x=>x.trim());
  if(header.length<1||header.some(x=>!x)||new Set(header).size!==header.length)throw Error('Нужны непустые уникальные заголовки колонок.');
  if(rows.some(r=>r.length!==header.length))throw Error('Число колонок в строках не совпадает с заголовком.');
  return {header,rows};
}
function hash(s){let h=2166136261;for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);return h>>>0;}
export function features(s,d) {
  const tokens=norm(s).match(/[\p{L}\p{N}]+/gu)?.slice(0,100)??[], map=new Map();
  const add=(g,w)=>{const j=hash(g)%d;map.set(j,(map.get(j)??0)+w);};
  for(let i=0;i<tokens.length;i++){
    const t=tokens[i].slice(0,80);add('w'+t,1.8);
    if(i)add('b'+tokens[i-1].slice(0,80)+' '+t,1.4);
    const z=Array.from('^'+t+'$');
    for(let n=2;n<=4;n++)for(let j=0;j+n<=z.length;j++)add('c'+z.slice(j,j+n).join(''),.45);
  }
  const mag=Math.hypot(...map.values())||1;
  return [...map].map(([i,v])=>[i,v/mag]);
}
function probabilities(m,x) {
  const vals=m.labels.map((_,k)=>{
    let z=m.bias[k], b=k*m.d;
    for(const [j,v] of x) z+=m.w[b+j]*v*(m.scale?.[k]??1);
    return z;
  });
  const a=Math.max(...vals); let sum=0;
  for(let i=0;i<vals.length;i++)sum+=(vals[i]=Math.exp(vals[i]-a));
  return vals.map(x=>x/sum);
}
export function predict(m,text){
  const x=features(text,m.d);if(!x.length)return [];
  return probabilities(m,x).map((score,i)=>({label:m.labels[i],score})).sort((a,b)=>b.score-a.score);
}
function random(seed=1368){return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};}
function shuffle(a,r){for(let i=a.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
const textKey=s=>norm(s).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function train(rows,{epochs=20,d=2048,holdout=.25,onProgress=()=>{}}={}) {
  if(rows.length>20000)throw Error('Демо принимает до 20 000 строк.');
  const seen=new Map();let skipped=0;
  for(const [text,label] of rows){
    const t=String(text).trim(),l=String(label).trim(),key=textKey(t);
    if(!key||!l){skipped++;continue;}
    if(seen.has(key)){if(seen.get(key).label!==l)throw Error('Одинаковые названия имеют разные категории. Исправь разметку.');skipped++;continue;}
    if(l.length>120)throw Error('Слишком длинное название категории.');
    seen.set(key,{text:t,label:l});
  }
  const groups=new Map();for(const e of seen.values()){if(!groups.has(e.label))groups.set(e.label,[]);groups.get(e.label).push(e);}
  if(groups.size<2||groups.size>80)throw Error('Нужно от 2 до 80 категорий.');
  if([...groups.values()].some(g=>g.length<2))throw Error('Для каждой категории нужны хотя бы два разных примера.');
  const labels=[...groups.keys()].sort(), k=labels.length, rnd=random(), training=[], validation=[];
  for(const [i,l] of labels.entries()){
    const g=shuffle(groups.get(l),rnd), n=holdout?Math.max(1,Math.min(g.length-1,Math.round(g.length*holdout))):0;
    for(let j=0;j<g.length;j++){const e=g[j]; (j<n?validation:training).push({x:features(e.text,d),i,text:e.text});}
  }
  const m={d,labels,w:new Float32Array(d*k),bias:new Float32Array(k)};
  for(let e=0;e<epochs;e++){
    shuffle(training,rnd);
    const rate=.34/(1+e*.10);
    for(const {i,x} of training){
      const ps=probabilities(m,x);
      for(let j=0;j<k;j++){
        const error=rate*(ps[j]-(i===j?1:0));m.bias[j]-=error;
        for(const [n,v] of x)m.w[j*d+n]-=error*v;
      }
    }
    onProgress((e+1)/epochs);
  }
  const w=new Int8Array(k*d),scale=[];
  for(let j=0;j<k;j++){
    const a=j*d;let max=0;for(let i=0;i<d;i++)max=Math.max(max,Math.abs(m.w[a+i]));
    const s=max/127||1;scale.push(s);for(let i=0;i<d;i++)w[a+i]=Math.round(m.w[a+i]/s);
  }
  const model={d,labels,w,scale,bias:[...m.bias]};
  const matrix=Array.from({length:k},()=>Array(k).fill(0));
  const results=validation.map(({i,text})=>{const [{label,score}]=predict(model,text); const j=labels.indexOf(label);matrix[i][j]++;return {text,actual:labels[i],label,score};});
  const accuracy=results.length?results.filter(x=>x.actual===x.label).length/results.length:null;
  const f1=results.length?matrix.reduce((total,row,i)=>{const twice=2*row[i], denom=row.reduce((a,b)=>a+b,0)+matrix.reduce((a,b)=>a+b[i],0);return total+(denom?twice/denom:0);},0)/k:null;
  return {model,metrics:{training:training.length,validation:validation.length,skipped,accuracy,f1,results}};
}
const encode = a => {let s='';for(let i=0;i<a.length;i+=8192)s+=String.fromCharCode(...a.subarray(i,i+8192));return btoa(s);};
export function pack(m){return JSON.stringify({format,d:m.d,labels:m.labels,scale:m.scale,bias:m.bias,weights:encode(new Uint8Array(m.w.buffer,m.w.byteOffset,m.w.byteLength))});}
export function unpack(raw){
  const m=JSON.parse(raw);
  if(m?.format!==format||!Number.isInteger(m.d)||m.d<1||m.d>16384||!Array.isArray(m.labels)||m.labels.length<2||m.labels.length>80||m.labels.some(x=>typeof x!=='string'||!x||x.length>120)||new Set(m.labels).size!==m.labels.length)throw Error('Не поддерживаемый формат модели.');
  for(const k of ['scale','bias'])if(!Array.isArray(m[k])||m[k].length!==m.labels.length||m[k].some(x=>!Number.isFinite(x)||Math.abs(x)>1e8||(k==='scale'&&x<=0)))throw Error('Повреждены параметры модели.');
  const length=m.d*m.labels.length;
  if(typeof m.weights!=='string'||m.weights.length!==4*Math.ceil(length/3))throw Error('Неверный размер весов.');
  const w=Int8Array.from(atob(m.weights),c=>c.charCodeAt(0));
  if(w.length!==length)throw Error('Неверный размер весов.');
  return {d:m.d,labels:m.labels,scale:m.scale,bias:m.bias,w};
}
