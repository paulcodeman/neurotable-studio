import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {norm,pack,parseCSV,predict,train,unpack} from '../../dist/model.mjs';

const thresholds=[.65,.8];
const thresholdsFor=(rows,outsiders=[])=>Object.fromEntries(thresholds.map(t=>{
  const accepted=rows.filter(r=>r.score>=t),right=accepted.filter(r=>r.actual===r.label).length;
  return [t,{accepted:accepted.length,coverage:accepted.length/rows.length,
    acceptedPrecision:accepted.length?right/accepted.length:null,
    outsideAccepted:outsiders.filter(r=>r.score>=t).length,outsideTotal:outsiders.length}];
}));
const fixed=(m,rows)=>rows.map(([text,actual])=>({text,actual,...predict(m,text)[0]}));
const accuracy=rows=>rows.filter(r=>r.actual===r.label).length/rows.length;
function scoreRun(rows,outsiders,labels){
  const macroF1=labels.reduce((n,label)=>{
    const correct=rows.filter(r=>r.actual===label&&r.label===label).length;
    const denom=rows.filter(r=>r.actual===label).length+rows.filter(r=>r.label===label).length;
    return n+(denom?2*correct/denom:0);
  },0)/labels.length;
  return {top1:accuracy(rows),macroF1,thresholds:thresholdsFor(rows,outsiders)};
}
async function demo(){
  const nodes=new Map();
  globalThis.Option=class {};
  globalThis.document={getElementById(id){
    if(!nodes.has(id))nodes.set(id,{classList:{toggle(){}},addEventListener(){},replaceChildren(){}});
    return nodes.get(id);
  }};
  try{await import('../../dist/app.mjs');}finally{delete globalThis.document;delete globalThis.Option;}
  const {rows}=parseCSV(nodes.get('csv').value);
  const {model,metrics}=train(rows);
  const m=unpack(pack(model));
  const outsiders=fixed(m,[
    'Ноутбук Apple MacBook Air 13 256 ГБ','Проводная мышь USB-C для ноутбука',
    'Микроволновая печь Samsung 23 л','Планшет Lenovo 10 дюймов',
    'Умные часы Garmin Forerunner','Пылесос Dyson V12',
    'Портативная колонка JBL Flip','Объектив Canon EF 50 мм',
  ].map(title=>[title,null]));
  const controls=fixed(m,[
    ['Смартфон Google Pixel 9 128 ГБ','смартфоны'],['Кабель USB-C 5 м','кабели'],
    ['Чехол Samsung Galaxy S25','аксессуары'],['Защитное стекло для iPhone 16','аксессуары']
  ]);
  const brand=/apple|iphone|samsung|galaxy/i;
  const brandTrain=rows.filter(([t])=>!brand.test(t)), brandTest=rows.filter(([t])=>brand.test(t));
  const b=train(brandTrain,{holdout:0}).model;
  return {train:metrics.training,test:metrics.validation,artifactBytes:Buffer.byteLength(pack(m)),
    ...scoreRun(metrics.results,outsiders,m.labels),outsideLabels:outsiders,
    inScopeControls:{count:controls.length,...scoreRun(controls,[],m.labels)},
    brandHoldout:{train:brandTrain.length,test:brandTest.length,...scoreRun(fixed(b,brandTest),[],b.labels)}};
}
const hash=s=>createHash('sha256').update(s).digest('hex');
const key=s=>norm(s).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const field=(p,k)=>p.find(x=>typeof x[k]==='string')?.[k];
const excluded=new Set(['Others','not found']);
const outsideLabels=new Set(['Camera_and_Photo','Office_Products']);
function wdc(file){
  const raw=JSON.parse(gunzipSync(readFileSync(file),{maxOutputLength:256<<20}));
  if(!Array.isArray(raw))throw Error('Expected WDC-25 offer array');
  const byKey=new Map(), conflict=new Set();
  let withProductTitle=0;
  for(const entry of raw){
    const {categoryLabel:label,cluster_id:id}=entry,p=entry['schema.org_properties'];
    if(!label||excluded.has(label)||!id||!Array.isArray(p))continue;
    const t=(field(p,'/name')??field(p,'/title')??'').replace(/^\[\s*|\s*\]$/g,'').trim(),k=key(t);
    if(!k)continue;
    withProductTitle++;
    const old=byKey.get(k),group=String(id);
    if(old&&old.label!==label){conflict.add(k);continue;}
    if(!old||group<old.group)byKey.set(k,{t,label,group,k});
  }
  const clean=[...byKey.values()].filter(r=>!conflict.has(r.k));
  const outsiders=clean.filter(r=>outsideLabels.has(r.label));
  const outsideGroups=new Set(outsiders.map(r=>r.group));
  const known=clean.filter(r=>!outsideLabels.has(r.label)&&!outsideGroups.has(r.group));
  const fold=r=>parseInt(hash('wdc-review-v1|'+r.group).slice(0,8),16)%5;
  let training=known.filter(r=>fold(r)!==0);
  const testing=known.filter(r=>fold(r)===0);
  if(training.length>20000){
    training=training.map(r=>[hash('train-cap|'+r.k),r]).sort(([a],[b])=>a.localeCompare(b)).slice(0,20000).map(([,r])=>r);
  }
  const ids=new Set(training.map(r=>r.group)),keys=new Set(training.map(r=>r.k));
  if([...testing,...outsiders].some(r=>ids.has(r.group)||keys.has(r.k)))throw Error('Product or title crosses split');
  const labels=[...new Set(training.map(r=>r.label))],testLabels=new Set(testing.map(r=>r.label));
  if(labels.length!==21||testLabels.size!==labels.length||labels.some(l=>!testLabels.has(l)))throw Error('Incomplete known-label split');
  const asRows=rs=>rs.map(r=>[r.t,r.label]);
  const counts=new Map();
  for(const r of training)counts.set(r.label,(counts.get(r.label)??0)+1);
  const majority=[...counts].sort(([a,x],[b,y])=>y-x||a.localeCompare(b))[0][0];
  const start=performance.now(),{model}=train(asRows(training),{holdout:0});
  const artifact=pack(model),m=unpack(artifact);
  const trainSeconds=(performance.now()-start)/1000;
  return {sourceOffers:raw.length,withProductTitle,uniqueCleanTitles:clean.length,conflictingTitlesExcluded:conflict.size,train:training.length,test:testing.length,
    trainGroups:ids.size,testGroups:new Set(testing.map(r=>r.group)).size,knownLabels:labels.length,
    excludedLabels:[...excluded],outsideLabels:[...outsideLabels],trainSeconds,artifactBytes:Buffer.byteLength(artifact),
    majorityBaseline:{label:majority,top1:testing.filter(r=>r.label===majority).length/testing.length},
    ...scoreRun(fixed(m,asRows(testing)),fixed(m,asRows(outsiders)),labels)};
}
console.log(JSON.stringify(process.argv[2]?wdc(process.argv[2]):await demo(),null,2));
