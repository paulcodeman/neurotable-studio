import {readCsvFile} from './read-csv-file.mjs';
import {parseCSV,predict,pack,unpack} from './model.mjs';
const $=s=>document.getElementById(s);
const demo=[
 ['смартфоны',['Apple iPhone 15 128 ГБ','iPhone 14 смартфон 256 ГБ','Смартфон Samsung Galaxy A55','Samsung Galaxy S24 телефон','Google Pixel 8 смартфон','Смартфон Xiaomi Redmi Note 13','Мобильный телефон Realme 12','Смартфон HONOR 90 256GB','Смартфон Poco X6 Pro','Телефон OnePlus Nord 3','Смартфон Vivo V30','Apple iPhone 13 256 ГБ']],
 ['аксессуары',['Чехол для iPhone 14 силикон','Защитный чехол Samsung Galaxy','Стекло защитное для iPhone 15','Силиконовый чехол Xiaomi Redmi','Защитная плёнка для Google Pixel','Чехол-книжка для Realme','Бампер защитный HONOR','Стекло на экран Poco X6','Чехол прозрачный iPhone 13','Чехол Samsung Galaxy S24','Защитное стекло Vivo V30','Ударопрочный чехол OnePlus']],
 ['кабели',['Кабель USB-C 2 м','Зарядный кабель USB-C 1 м','Кабель Lightning для iPhone','Кабель USB-A на Micro USB','Провод USB-C PD 100 Вт','Кабель HDMI 2 метра','Провод для зарядки Type-C','Кабель Lightning 3 м','Кабель USB-C на USB-C','Кабель DisplayPort 1.4','Удлинитель USB 3.0 кабель','Кабель Ethernet Cat 6']]
];
let table=null, model=null, metrics=null, worker=null, locked=false;
const percent=n=>Math.round(n*100)+'%';
const cell=x=>'"'+String(x).replaceAll('"','""')+'"';
const safe=x=>/^[\t\r\n]|^\s*[=+\-@]/.test(String(x))?"'"+x:x;
function download(name,data,type){
  const u=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);
}
function report(id,msg,err=false){const n=$(id);n.textContent=msg;n.classList.toggle('warn',err);}
function refresh(){
  const raw=$('csv').value;
  try{
    if(raw.length>4_500_000)throw Error('Размер таблицы слишком большой для демо.');
    table=parseCSV(raw);
    for(const [id, fallback, wanted] of [['textCol',0,/^(название|текст|title|text|name)$/i],['labelCol',1,/^(категория|класс|метка|category|label|class)$/i]]){
      const node=$(id),old=node.value;node.replaceChildren(...table.header.map(v=>new Option(v,v)));
      if(table.header.includes(old))node.value=old;
      else node.selectedIndex=Math.max(0,table.header.findIndex(v=>wanted.test(v))<0?Math.min(fallback,table.header.length-1):table.header.findIndex(v=>wanted.test(v)));
    }
    report('dataInfo',table.rows.length+' строк · '+table.header.length+' колонок');
  }catch(e){table=null;for(const id of ['textCol','labelCol'])$(id).replaceChildren();report('dataInfo',raw.trim()?e.message:'Загрузи таблицу или воспользуйся демо.',!!raw.trim());}
  $('train').disabled=locked||!table||table.header.length<2;
}
function setDemo(){$('csv').value='title,category\n'+demo.flatMap(([l,ts])=>ts.map(t=>[t,l].map(cell).join(','))).join('\n');refresh();}
function card(k,v){const wrap=document.createElement('div'),b=document.createElement('b');wrap.className='metric';b.textContent=v;wrap.append(b,k);return wrap;}
function setModel(m,stats){
  model=m;metrics=stats;$('predict').disabled=$('export').disabled=$('batch').disabled=false;$('batchLabel').classList.remove('disabled');
  const bytes=new TextEncoder().encode(pack(model)).length;
  $('metrics').replaceChildren(card('Размер JSON', (bytes/1024).toFixed(1)+' КиБ'),card('Категории',String(m.labels.length)));
  $('validation').hidden=!stats?.validation;
  $('validationRows').replaceChildren();
  if(stats?.validation){
    $('metrics').append(card('Точность на отложенных',percent(stats.accuracy)),card('Macro F1',percent(stats.f1)),card('Обучение / проверка',stats.training+' / '+stats.validation),card('Пропущено строк',String(stats.skipped)));
    for(const v of stats.results.slice(0,40)){const n=document.createElement('div');n.className='vrow'+(v.actual!==v.label?' warn':'');n.textContent=v.text+' · '+v.actual+' → '+v.label+' ('+percent(v.score)+')';$('validationRows').append(n);}
  }
  show();
}
function show(){
  if(!model)return;
  const rs=predict(model,$('query').value),box=$('result');box.replaceChildren();
  if(!rs.length){box.textContent='Введи название товара или другой текст.';return;}
  const manual=rs[0].score<Number($('threshold').value)/100,b=document.createElement('b');
  b.textContent=(manual?'На ручную проверку · ':'Лучшая категория · ')+rs[0].label;b.className=manual?'warn':'';box.append(b);
  for(const a of rs.slice(0,3)){
    const row=document.createElement('div'),name=document.createElement('span'),score=document.createElement('span'),bar=document.createElement('progress');row.className='rank';name.textContent=a.label;score.textContent=percent(a.score);
    bar.value=a.score;bar.max=1;bar.setAttribute('aria-label',a.label);row.append(name,score,bar);box.append(row);
  }
  const p=document.createElement('p');p.className='muted';p.textContent='Оценка модели, не гарантия правильного ответа.';box.append(p);
}
$('sample').onclick=setDemo;$('csv').addEventListener('input',refresh);
$('csvFile').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{if(f.size>4_500_000)throw Error('Ограничение демо: 4,5 МБ.');$('csv').value=await readCsvFile(f);refresh();}catch(e){report('dataInfo',e.message,true);}finally{e.target.value='';}};
$('train').onclick=()=>{
  if(locked||!table)return;
  const a=table.header.indexOf($('textCol').value),b=table.header.indexOf($('labelCol').value);
  if(a<0||b<0||a===b){report('trainStatus','Выбери две разные колонки.',true);return;}
  const rows=table.rows.map(r=>[r[a],r[b]]),options={epochs:Number($('epochs').value),d:Number($('dimensions').value)};
  locked=true;$('train').disabled=true;$('progress').hidden=false;$('progress').value=0;report('trainStatus','Обучение идёт в браузере…');
  const finish=()=>{worker?.terminate();worker=null;locked=false;$('progress').hidden=true;$('train').disabled=!table||table.header.length<2;};
  try{
    worker=new Worker(new URL('./worker.mjs',import.meta.url),{type:'module'});
    worker.onmessage=({data})=>{
      if('value' in data){$('progress').value=data.value;return;}
      finish();if(data.error){report('trainStatus',data.error,true);return;}
      setModel(data.res.model,data.res.metrics);report('trainStatus','Готово. Проверены INT8-веса из экспортируемой модели.');
    };
    worker.onerror=()=>{finish();report('trainStatus','Не удалось запустить обучение. Открой страницу по HTTPS или через локальный HTTP-сервер.',true);};
    worker.postMessage({rows,options});
  }catch(e){finish();report('trainStatus',e.message,true);}
};
$('predict').onclick=show;$('query').onkeydown=e=>{if(e.key==='Enter')show();};
$('threshold').oninput=e=>{$('thresholdValue').textContent=e.target.value+'%';show();};
$('export').onclick=()=>{if(model)download('neurotable-model.json',pack(model),'application/json');};
$('import').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{if(f.size>2_000_000)throw Error('Файл модели слишком большой.');setModel(unpack(await f.text()),null);report('trainStatus','Модель открыта.');}catch(e){report('trainStatus',e.message,true);}finally{e.target.value='';}};
$('batch').onchange=async e=>{const f=e.target.files[0];if(!model||!f)return;try{
  if(f.size>4_500_000)throw Error('Ограничение демо: 4,5 МБ.');
  const t=parseCSV(await readCsvFile(f));if(t.rows.length>20000)throw Error('Ограничение демо: 20 000 строк.');
  let key=t.header.indexOf($('textCol').value);if(key<0&&t.header.length===1)key=0;
  if(key<0)throw Error('В таблице для разметки нет выбранной колонки текста.');
  const h=[...t.header];for(const k of ['nt_category','nt_score','nt_review']){let n=k;while(h.includes(n))n+='_';h.push(n);}
  const threshold=Number($('threshold').value)/100,lines=[h.map(x=>cell(safe(x))).join(',')];let review=0;
  for(let i=0;i<t.rows.length;i++){
    const row=t.rows[i],[best]=predict(model,row[key]);const flag=!best||best.score<threshold;if(flag)review++;
    lines.push([...row,best?.label??'',best?.score.toFixed(4)??'',flag?'yes':'no'].map(x=>cell(safe(x))).join(','));
    if(i&&i%256===0)await new Promise(r=>setTimeout(r,0));
  }
  download('neurotable-predictions.csv','\uFEFF'+lines.join('\r\n'),'text/csv;charset=utf-8');report('trainStatus','Готово: '+t.rows.length+' строк, на проверку '+review+'.');
}catch(e){report('trainStatus',e.message,true);}finally{e.target.value='';}};
setDemo();
