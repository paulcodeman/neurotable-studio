import {parseCSV} from '../model.mjs';
import {fit,unpack,describe,decision,matchCatalogs,signals} from './model.mjs';
const $=s=>document.getElementById(s);
const groups=[
 ['Acme X20','смартфон','телефон','128','256'],['Vesta TV55','телевизор','смарт ТВ','55','65'],
 ['Raven P8','пылесос','уборочный робот','400','500'],['Astro R90','роутер','маршрутизатор','1200','1800'],
 ['Kite M70','монитор','дисплей','27','32'],['Trio H53','наушники','гарнитура','3','5'],
 ['Panda Z12','электрочайник','чайник','1700','2200'],['Sova K44','клавиатура','клавиатура','87','104']
];
const samples=groups.flatMap(([p,a,b,n,m],i)=>{
  const key='family-'+(i+1), sku='demo-'+(i+1), tag=p+' '+n, other=p+' '+m, left=a+' '+tag;
  return [
    [left,tag+' '+b,1,'','',key],
    [a+' '+other,b+' '+other,1,sku+'b',sku+'b',key],
    [left,b+' '+other,0,'','',key],
    ['Чехол '+p+' '+n,left,0,sku+'case',sku+'a',key],
  ];
});
const pct=v=>(v*100).toFixed(0)+'%';
const csvCell=v=>'"'+String(v??'').replaceAll('"','""')+'"';
const safe=v=>/^[\t\r\n]|^\s*[=+\-@]/.test(String(v))?"'"+v:v;
const labels={match:'Вероятный дубль',review:'На проверку',different:'Скорее разные'};
let model=null, catalog=[null,null], batchRows=[], busy=false;
function status(id,v,error=false){const n=$(id);n.textContent=v;n.classList.toggle('warn',error);}
function download(name,text,type){const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function parsePairs(raw){
  const {header:h,rows}=parseCSV(raw),ix=Object.fromEntries(h.map((x,i)=>[x.toLowerCase(),i]));
  if(!['left','right','same'].every(k=>Number.isInteger(ix[k])))throw Error('Ожидаются колонки left, right, same.');
  return rows.map(a=>{const s=a[ix.same].trim();return {left:a[ix.left],right:a[ix.right],same:s==='0'?0:s==='1'?1:-1,leftSku:a[ix.left_sku],rightSku:a[ix.right_sku],group:a[ix.group]};});
}
function card(k,v){const n=document.createElement('div'),b=document.createElement('b');n.className='metric';b.textContent=v;n.append(b,k);return n;}
function setModel(m){model=m;$('compare').disabled=$('export').disabled=false;clearBatch();compare();}
function toggleBatch(){$('batch').disabled=busy||!model||!catalog.every(x=>x?.length);$('exportCsv').disabled=busy||!batchRows.length;}
function clearBatch(){batchRows=[];$('candidates').replaceChildren();toggleBatch();}
function compare(){
  if(!model)return;
  const r=decision(model,describe($('left').value,$('leftSku').value),describe($('right').value,$('rightSku').value),+($('threshold').value)/100);
  const el=$('result'),b=document.createElement('b'),p=document.createElement('p');el.replaceChildren();b.textContent=labels[r.status]+(r.score===null?'': ' · '+pct(r.score));b.className=r.status==='review'?'warn':'';
  p.className='muted';p.textContent=r.score===null?'Нужны два непустых названия.':signals.filter((_,i)=>r.evidence[i]>.25).join(' · ')||'Нет заметных общих признаков.';
  el.append(b,p);
}
function setDemo(){$('pairs').value='left,right,same,left_sku,right_sku,group\n'+samples.map(a=>a.map(csvCell).join(',')).join('\n');}
$('sample').onclick=setDemo;
$('pairFile').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>2e6)throw Error('Лимит файла: 2 МБ.');$('pairs').value=await f.text();status('status','Пары загружены.');}catch(x){status('status',x.message,true);}finally{e.target.value='';}};
$('train').onclick=async()=>{
  $('train').disabled=true;status('status','Обучение…');await new Promise(r=>setTimeout(r,0));
  try{
    if($('pairs').value.length>2e6)throw Error('Лимит таблицы: 2 МБ.');
    const {model:m,training,holdout,metrics}=fit(parsePairs($('pairs').value));setModel(m);
    $('metrics').replaceChildren(card('Пар в обучении',training),card('Пар в проверке',holdout),card('Модель JSON',new TextEncoder().encode(JSON.stringify(m)).length+' Б'));
    if(metrics)$('metrics').append(card('F1 на проверке',pct(metrics.f1)),card('Точность модели',pct(metrics.accuracy)),card('Только равный SKU',pct(metrics.skuAccuracy)));
    status('status',holdout?'Модель обучена. Метрики при пороге 50%; демо-данные синтетические.':'Модель обучена. Независимой проверки нет: укажи непересекающиеся группы.');
  }catch(e){status('status',e.message,true);}finally{$('train').disabled=false;}
};
$('threshold').oninput=e=>{$('thresholdValue').textContent=e.target.value+'%';clearBatch();compare();};
$('compare').onclick=compare;
$('export').onclick=()=>download('neuromatch-model.json',JSON.stringify(model),'application/json');
$('import').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>50_000)throw Error('Лимит модели: 50 КБ.');setModel(unpack(await f.text()));$('metrics').replaceChildren();status('status','Модель открыта.');}catch(x){status('status',x.message,true);}finally{e.target.value='';}};
function catalogFrom(raw){
  const {header:h,rows}=parseCSV(raw),ix=Object.fromEntries(h.map((x,i)=>[x.toLowerCase(),i]));
  if(ix.title===undefined||rows.length===0||rows.length>250)throw Error('Нужны колонка title и 1–250 строк.');
  return rows.map((r,i)=>({id:r[ix.id]||String(i+1),title:r[ix.title],sku:r[ix.sku]||''}));
}
for(const [i,name] of ['catalogA','catalogB'].entries())$(name).onchange=async e=>{
  const f=e.target.files[0];catalog[i]=null;clearBatch();if(!f)return;
  try{if(f.size>250_000)throw Error('Лимит каталога: 250 КБ.');catalog[i]=catalogFrom(await f.text());status('batchStatus','Каталог '+(i?'B':'A')+': '+catalog[i].length+' позиций.');}catch(x){status('batchStatus',x.message,true);}finally{toggleBatch();}
};
$('sampleCatalogs').onclick=()=>{catalog=[
 [{id:'A1',title:'Смартфон Acme X20 128 ГБ'},{id:'A2',title:'Kite M70 монитор 32'},{id:'A3',title:'Серебряное кольцо с камнем'}],
 [{id:'B1',title:'Acme X20 128 ГБ телефон'},{id:'B2',title:'Дисплей Kite M70 32'},{id:'B3',title:'Acme X20 256 ГБ смартфон'},{id:'B4',title:'Клавиатура Sova K44 104'}]
];for(const k of ['catalogA','catalogB'])$(k).value='';clearBatch();status('batchStatus','Демо: 3 позиции в A, 4 позиции в B.');};
$('batch').onclick=async()=>{
  if(busy)return;busy=true;toggleBatch();status('batchStatus','Сравниваем каталоги…');
  const currentModel=model, currentCatalog=[...catalog], threshold=+$('threshold').value/100;
  try{
    const [left,right]=currentCatalog;
    const numberedRight=right.map((r,i)=>({...r,sourceRow:i+1}));
    const rows=await matchCatalogs(currentModel,left,numberedRight,threshold,()=>new Promise(r=>setTimeout(r,0)));
    if(model!==currentModel||currentCatalog.some((x,i)=>x!==catalog[i])||threshold!==+$('threshold').value/100){status('batchStatus','Настройки изменились. Запусти сравнение ещё раз.');return;}
    const candidateCounts=new Map();
    const isCandidate=r=>r.b && r.status!=='different';
    for(const r of rows) if(isCandidate(r)){
      const key=r.b.sourceRow;
      candidateCounts.set(key,(candidateCounts.get(key)||0)+1);
    }
    batchRows=rows.map(r=>({...r,rightCandidateCount:isCandidate(r)?candidateCounts.get(r.b.sourceRow):null}));
    $('candidates').replaceChildren();
    for(const r of batchRows.slice(0,20)){
      const li=document.createElement('li');
      const shared=r.rightCandidateCount>1?' · кандидат для '+r.rightCandidateCount+' строк A (строка B '+r.b.sourceRow+')':'';
      li.textContent=r.a.id+' · '+r.a.title+' → '+(r.b?r.b.id+' · '+r.b.title:'нет кандидата')+' · '+labels[r.status]+(r.score===null?'':' ('+pct(r.score)+')')+shared;
      $('candidates').append(li);
    }
    const likely=rows.filter(x=>x.status==='match').length,review=rows.filter(x=>x.status==='review').length;
    status('batchStatus','Строк A: '+rows.length+' · совпадений: '+likely+' · на проверку: '+review+(rows.length>20?' · показаны первые 20':''));
  }catch(e){status('batchStatus',e.message,true);}finally{busy=false;toggleBatch();}
};
$('exportCsv').onclick=()=>{
  const header=['left_id','left_title','right_id','right_title','score','status','right_source_row','right_candidate_count'];
  const rows=batchRows.map(r=>[r.a.id,r.a.title,r.b?.id,r.b?.title,r.score?.toFixed(5),r.status,r.b?.sourceRow,r.rightCandidateCount]);
  download('neuromatch-candidates.csv','\uFEFF'+[header,...rows].map(a=>a.map(x=>csvCell(safe(x))).join(',')).join('\r\n'),'text/csv;charset=utf-8');
};
setDemo();
