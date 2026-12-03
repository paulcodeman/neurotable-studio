import {markup} from './Markup.js';
import {$,num,format,pct,facts,Views,vectorOptions} from './Views.js';
import {LossChart} from './LossChart.js';
import {parseFont,selectGlyphs,extractGlyphs} from '../core/FontParser.js';
import {createSDF} from '../core/SDFGenerator.js';
import {checkArchitecture} from '../core/Architecture.js';
import {NeuralFont} from '../core/InferenceEngine.js';
import {encodeNeuralFont,decodeNeuralFont,estimateBytes} from '../core/Codec.js';
import {TrainingSession} from '../core/TrainingSession.js';
import {architectureKeys,correctionLabels,curveCorrectionKeys,samplingKeys} from '../core/AutoCorrection.js';
import {baselines,exportOutlineFont} from '../core/FontExporter.js';
import {curveModes,curveTopology} from '../core/CurveData.js';
import {saveProject,loadProject,listProjects,deleteProject} from '../storage/ProjectStorage.js';

const sdfFields=['nearMix','uniformMix','lineMix','cornerMix','near','sign','contour','patience'];
const setup=['geometry','preset','custom','embedding','width','layers','fourier','activation','truncation','backend','batch','seed','every','decay','clip','qat',...sdfFields,...curveCorrectionKeys];
const textFields=['preview-text','text-size','tracking','leading','text-zoom','ink','paper'];
const previewFields=['resolution','view','aa','guides','zoom','tolerance','min-area','curves'];
const correctionFields=['correction-enabled','correction-mode','correction-every',...Object.keys(correctionLabels).map(id=>`lock-${id}`)];
const savedFields=[...setup,...previewFields,...textFields,...correctionFields,'steps','accuracy-goal','lr','quant','chart-mode','logscale','benchmark-res','glyph','gallery-scale','gallery-count','auto-iou','auto-worst','auto-boundary','auto-time','auto-size','auto-steps'];
const signature=(architecture,config)=>JSON.stringify([architecture,config].map(obj=>Object.keys(obj).sort().filter(key=>key!=='lr').map(key=>[key,obj[key]])));
const runtimeURL=`${import.meta.env.BASE_URL}runtime/neurofont.js`;
const wait=()=>new Promise(r=>setTimeout(r,0));
function download(content,name,type='application/octet-stream'){
  const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function asText(value){return JSON.stringify(value,(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v,2);}
function base64(buffer){const bytes=new Uint8Array(buffer);let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}

export class App{
  constructor(root){
    this.baseToken=0;this.correctionRevision=0;this.highlights=new Map();this.comparison=new Map();root.innerHTML=markup;this.views=new Views(this);this.chart=new LossChart($('chart'));this.log('Готово. Загрузите TTF, OTF или нейрошрифт NFNT.');
    this.bind();this.views.glyphs();this.views.sizes();this.views.metrics();this.buttons();
    this.runtime().then(blob=>{this.runtimeBytes=blob.size;this.views.sizes();}).catch(()=>{});
  }
  bind(){
    const actions={'load-font':()=>$('font-file').click(),'drop':()=>$('font-file').click(),'load-nfont':()=>$('nfont-file').click(),'import-checkpoint':()=>$('checkpoint-file').click(),
      start:()=>this.train(),pause:()=>this.interrupt(false),stop:()=>this.interrupt(true),reset:()=>this.reset(),auto:()=>this.auto(),quantize:()=>this.quantize(),benchmark:()=>this.evaluate(),
      'export-nfont':()=>this.exportNfont(),'export-svg':()=>this.exportSvg(),'export-png':()=>this.exportPng(),'export-ttf':()=>this.exportFont('ttf'),'export-otf':()=>this.exportFont('otf'),
      'export-report':()=>this.report(),'export-checkpoint':()=>this.save(true),'export-runtime':async()=>download(await this.runtime(),'neurofont.js','text/javascript'),
      save:()=>this.save(),projects:()=>this.projects(),'close-dialog':()=>$('project-dialog').close(),'center-view':()=>{this.views.pan=[0,0];$('zoom').value=1;this.views.preview();},
      'prev-page':()=>{this.views.page--;this.views.gallery();},'next-page':()=>{this.views.page++;this.views.gallery();}};
    for(const [id,fn] of Object.entries(actions))$(id).onclick=()=>this.safe(fn);
    for(const [id,fn] of [['font-file',file=>this.loadOriginal(file)],['nfont-file',file=>this.loadNeural(file)],['checkpoint-file',file=>this.importCheckpoint(file)]])$(id).onchange=async e=>{const file=e.target.files[0];e.target.value='';if(file)await this.safe(()=>fn(file));};
    const drop=$('drop');drop.ondragover=e=>{e.preventDefault();if(!this.busy)drop.classList.add('over');};drop.ondragleave=()=>drop.classList.remove('over');
    drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');const file=e.dataTransfer.files[0];if(file&&!this.busy)this.safe(()=>/\.nfont$/i.test(file.name)?this.loadNeural(file):this.loadOriginal(file));};
    for(const id of ['preset','custom','truncation'])$(id).addEventListener('change',()=>this.safe(()=>this.prepare()));
    $('geometry').onchange=()=>this.safe(()=>{this.clearModel();this.projectId=null;this.prepareMode();this.refresh();});
    for(const id of ['embedding','width','layers','activation','fourier'])$(id).onchange=()=>this.safe(()=>{
      if(this.session&&String(this.session.architecture[id])!==$(id).value){
        try{this.readArchitecture();}catch(error){$(id).value=this.session.architecture[id];throw error;}
        this.clearModel();this.prepareMode();this.refresh();
        this.log('Архитектура изменена вручную. Следующее обучение начнётся с новой модели.');
      }else this.views.sizes();
    });
    $('quant').onchange=()=>{this.quantEngine=null;this.quantBench=null;if(this.bench)this.views.benchmarks(this.bench);this.views.preview();this.views.queueText();this.views.sizes();};
    $('correction-enabled').onchange=()=>{
      this.correctionRevision++;this.buttons();
      this.log($('correction-enabled').checked?'Автокорректировка включена.':'Автокорректировка выключена. Обучение использует текущие параметры.');
    };
    for(const id of Object.keys(correctionLabels))$(id).addEventListener('input',()=>this.clearHighlight(id));
    for(const id of ['lr','correction-mode','correction-every'])$(id).oninput=()=>{this.correctionRevision++;};
    for(const id of previewFields)$(id).oninput=()=>this.safe(()=>this.views.preview());
    for(const id of textFields)$(id).oninput=()=>this.views.queueText();
    for(const id of ['chart-mode','logscale'])$(id).onchange=()=>this.views.chart();
    $('glyph').onchange=()=>{this.views.showSelectedPage();this.views.preview();};
    $('gallery-scale').onchange=()=>this.views.gallery();
    $('gallery-count').onchange=()=>this.views.showSelectedPage();
    for(const stage of document.querySelectorAll('.stage')){
      let pos;stage.onpointerdown=e=>{stage.setPointerCapture(e.pointerId);pos=[e.clientX,e.clientY];};
      stage.onpointerup=stage.onpointercancel=()=>{pos=null;};
      stage.onpointermove=e=>{if(!pos)return;this.views.pan[0]+=(e.clientX-pos[0])/stage.clientWidth;this.views.pan[1]+=(e.clientY-pos[1])/stage.clientHeight;pos=[e.clientX,e.clientY];if(!this.panFrame)this.panFrame=requestAnimationFrame(()=>{this.panFrame=0;this.views.preview();});};
    }
  }
  async safe(fn){try{await fn();}catch(error){console.error(error);this.log(error.message,true);if(!this.busy)this.status('Ошибка');}}
  log(message,error=false){const el=document.createElement('div');el.className=error?'error':'';const time=document.createElement('time');time.textContent=new Date().toLocaleTimeString('ru');el.append(time,document.createTextNode(message));const log=$('logs');log.append(el);while(log.childElementCount>100)log.firstElementChild.remove();log.scrollTop=log.scrollHeight;}
  status(text){$('state-badge').textContent=text;}
  buttons(){
    const ready=!!this.metadata?.glyphs.length,source=!!this.source,engine=!!this.engine,busy=!!this.busy,running=this.busy==='train'||this.busy==='auto';
    const mode=$('geometry').value,direct=mode==='direct';
    for(const id of ['load-font','drop','load-nfont','projects','import-checkpoint'])$(id).disabled=busy;
    for(const id of setup)$(id).disabled=id==='geometry'?busy||engine&&!source:busy||!source&&['preset','custom','truncation'].includes(id)||direct&&!['preset','custom','truncation'].includes(id)||mode==='curve'&&sdfFields.includes(id);
    if(engine&&!source)for(const id of [...architectureKeys,'activation'])$(id).disabled=true;
    for(const id of curveCorrectionKeys){$(id).disabled||=mode!=='curve';$(`field-${id}`).hidden=mode!=='curve';}
    for(const id of correctionFields)$(id).disabled=direct||busy&&this.busy!=='train'||mode==='curve'&&sdfFields.includes(id.slice(5));
    for(const id of ['correction-mode','correction-every'])$(id).disabled||=!$('correction-enabled').checked;
    for(const id of ['start','auto'])$(id).disabled=busy||!ready||!source||direct;
    for(const id of ['steps','lr'])$(id).disabled=direct||busy&&this.busy!=='train';
    $('accuracy-goal').disabled=direct||busy;
    for(const id of ['tolerance','min-area','curves'])$(id).disabled=mode!=='sdf';
    for(const id of ['pause','stop'])$(id).disabled=id==='pause'?this.busy!=='train':!running&&this.busy!=='benchmark';
    for(const id of ['reset','save','export-checkpoint'])$(id).disabled=busy||(id==='export-checkpoint'?!this.session:!ready)||id==='reset'&&!source;
    for(const id of ['export-nfont','export-svg','export-png','export-ttf','export-otf','export-report','quantize','benchmark'])$(id).disabled=busy||!engine||(['quantize','benchmark'].includes(id)&&!source)||direct&&id==='quantize';
    $('quant').disabled=busy||direct;
    $('start').textContent=this.session?'▶ Продолжить':'▶ Обучить';
    $('prediction-label').textContent=direct?'Декодированные кривые':'Нейросеть';
    $('prediction-empty').textContent=direct?'Загрузите шрифт':'Запустите обучение';
    $('geometry-note').textContent={sdf:'Сеть предсказывает расстояние до границы. SVG строится по сетке.',direct:'Хранит команды и координаты Безье без обучения и без потерь геометрии.',curve:'Структура контура хранится, координаты предсказывает сеть. Сравнивайте качество по IoU и ошибке границы.'}[mode];
  }
  async job(name,fn){if(this.busy)return;this.busy=name;this.cancelled=false;this.stopRequested=false;this.buttons();try{return await fn();}finally{this.busy=null;this.activeSession=null;this.buttons();}}
  async runtime(){const r=await fetch(runtimeURL);if(!r.ok||!(r.headers.get('content-type')??'').includes('javascript'))throw Error('Соберите runtime: npm run runtime');return r.blob();}
  viewEngine(){return this.quantEngine??this.engine;}
  geometryInfo(){return {geometry:$('geometry').value,topology:this.engine?.topology??this.topology,outlines:this.engine?.outlines??this.outlines};}
  readArchitecture(){const a={...Object.fromEntries(['embedding','width','layers','fourier'].map(id=>[id,num(id)])),activation:$('activation').value};checkArchitecture(a);return a;}
  readConfig(){
    const geometry=$('geometry').value, fields=['batch','seed','every','decay','clip',...(geometry==='sdf'?sdfFields:curveCorrectionKeys)];this.validate([...fields,'lr','steps','truncation']);
    if($('correction-enabled').checked)this.validate(['correction-every']);
    const values=Object.fromEntries(fields.map(id=>[id,num(id)])), mix=samplingKeys.map(id=>values[id]);if(geometry==='sdf'&&!mix.some(n=>n>0))throw Error('Задайте ненулевое распределение выборки');
    return {...values,...(geometry==='sdf'?{mix}:{geometry}),lr:num('lr'),backend:$('backend').value,qat:$('qat').value};
  }
  validate(ids){for(const id of ids){const input=$(id);if(input.type==='number'&&(!input.value||Number(input.value)<Number(input.min)||Number(input.value)>Number(input.max)||input.step==='1'&&!Number.isInteger(num(id))))throw Error(`Проверьте поле «${input.parentElement.textContent.trim()}»`);}}
  clearModel(){for(const id of this.highlights.keys())this.clearHighlight(id);this.session?.dispose();this.session=this.engine=this.quantEngine=null;this.activeSession=null;this.actualBytes=this.actualType=this.nfontBuffer=this.autoResults=this.encodingMs=null;this.bench=this.quantBench=null;$('bench-results').replaceChildren();$('auto-results').replaceChildren();$('actual-backend').textContent='—';}
  reset(){this.clearModel();this.prepareMode();this.refresh();this.log('Модель и история очищены.');}
  refresh(){this.views.preview();this.views.queueText();this.views.metrics();this.views.sizes();this.buttons();}
  async loadOriginal(file){return this.job('load',async()=>{this.status('Чтение шрифта');await wait();await this.setOriginal(await file.arrayBuffer(),file.name);});}
  async setOriginal(buffer,name){
    const source=parseFont(buffer);this.clearModel();this.source=source;this.original=buffer;this.filename=name;this.projectId=null;
    this.showFontInfo();this.prepare();$('preview-text').value=(this.metadata?.glyphs??[]).slice(0,18).map(g=>String.fromCodePoint(g.codes[0])).join('');this.views.queueText();
    this.log(`${source.info.family} · ${source.info.glyphCount} глифов · ${source.info.bytes} байт`);
  }
  showFontInfo(){
    const a=this.source?.info, m=this.metadata;
    const rows=a?[['Семейство',a.family],['Начертание',a.style],['Размер файла',`${format(a.bytes)} байт`],['Глифов / Unicode',`${format(a.glyphCount)} / ${format(a.unicodeCount)}`],['Units per em',format(a.units)],['Ascender / descender',`${a.ascender} / ${a.descender}`],['Контуры / сегменты',`${format(a.contours)} / ${format(a.segments)}`]]:m?[['Семейство',m.family],['Начертание',m.style],['Источник',`.nfont · ${curveModes[this.engine?.geometry??$('geometry').value]}`],['Глифов',format(m.glyphs.length)],['Units per em',format(m.units)],['Ascender / descender',`${m.ascender} / ${m.descender}`]]:[];
    if(rows.length)facts($('font-info'),rows);else $('font-info').textContent='Данные шрифта появятся после загрузки.';
    $('range-box').hidden=!a;const hex=v=>`U+${v.toString(16).toUpperCase().padStart(4,'0')}`;
    $('ranges').textContent=this.source?.ranges.map(([a,b])=>a===b?hex(a):`${hex(a)}–${hex(b)}`).join(', ')??'';
  }
  prepare(){
    $('custom-box').hidden=$('preset').value!=='custom';if(!this.source)return;
    this.validate(['truncation']);const selection=selectGlyphs(this.source,$('preset').value,$('custom').value);
    this.clearModel();this.comparison.clear();this.views.compareModes();const prepared=extractGlyphs(this.source,selection,num('truncation'));
    this.metadata=prepared.metadata;this.contours=prepared.contours;this.outlines=prepared.outlines;this.topology=curveTopology(this.outlines);this.fields=this.contours.map(c=>createSDF(c,this.metadata.truncation));
    $('selection').textContent=`${format(selection.length)} глифов · ${format(this.metadata.glyphs.reduce((s,g)=>s+g.codes.length,0))} символов${selection.length>1000?' · большой набор':''}`;
    this.base=null;const token=++this.baseToken;
    if(selection.length)baselines(this.original,this.metadata).then(base=>{if(this.baseToken===token){this.base=base;this.views.sizes();if(base.woffError)this.log(`WOFF2: ${base.woffError}`);}}).catch(e=>{if(this.baseToken===token)this.log(`Размер поднабора недоступен: ${e.message}`,true);});
    this.prepareMode();this.views.glyphs();this.refresh();
  }
  prepareMode(){
    if(!this.source||!this.metadata?.glyphs.length){this.status(this.source?'Выберите символы':'Ожидание');return;}
    if($('geometry').value!=='direct'){this.status('Готово к обучению');return;}
    const started=performance.now(), payload={geometry:'direct',outlines:this.outlines,metadata:this.metadata};
    const buffer=this.encode(payload);this.engine=new NeuralFont(decodeNeuralFont(buffer));this.nfontBuffer=buffer;this.actualBytes=buffer.byteLength;this.actualType='DELTA';
    this.encodingMs=performance.now()-started;this.status('Контуры упакованы');$('actual-backend').textContent='JS';
  }
  async loadNeural(file){return this.job('load',async()=>{
    const data=await file.arrayBuffer(), model=decodeNeuralFont(data);this.clearModel();++this.baseToken;this.projectId=null;this.source=this.original=this.contours=this.fields=this.base=this.topology=this.outlines=null;this.filename=file.name;
    this.comparison.clear();this.views.compareModes();this.nfontBuffer=data;this.setImported(model,data.byteLength,true);this.log(`${file.name}: ${curveModes[model.geometry]} · ${model.type} · без исходного файла.`);
  });}
  setImported(model,bytes,updateText){
    this.metadata=model.metadata;this.engine=new NeuralFont(model);this.actualBytes=bytes;this.actualType=model.type;$('geometry').value=model.geometry;
    if(model.architecture){$('quant').value=model.type;for(const [k,v] of Object.entries(model.architecture))$(k).value=v;}
    $('truncation').value=model.metadata.truncation;$('selection').textContent=`${format(this.metadata.glyphs.length)} глифов в модели`;
    this.showFontInfo();this.status('Inference · JS');$('actual-backend').textContent='JS';
    if(updateText)$('preview-text').value=this.metadata.glyphs.slice(0,18).map(g=>String.fromCodePoint(g.codes[0])).join('');
    this.views.glyphs();this.refresh();
  }
  model(weights,architecture=this.session?.architecture){const geometry=$('geometry').value;return {architecture,metadata:this.metadata,weights,geometry,...(geometry==='curve'?{topology:this.topology}:{})};}
  live(point,weights,memory){
    this.engine=new NeuralFont(this.model(weights));this.quantEngine=null;point.iou=this.views.preview();point.glyphId=num('glyph');
    this.views.metrics(point,memory);if(this.session.history.length===1||this.session.step%250===0)this.views.queueText();
  }
  correctionSettings(){
    const every=num('correction-every'),lr=num('lr');
    return {enabled:$('correction-enabled').checked,mode:$('correction-mode').value,
      every:Number.isInteger(every)&&every>=1&&every<=10000?every:100,
      lr:lr>=1e-6&&lr<=1?lr:this.session.config.lr,revision:this.correctionRevision,
      locks:new Set(Object.keys(correctionLabels).filter(id=>$(`lock-${id}`).checked))};
  }
  clearHighlight(id){
    clearTimeout(this.highlights.get(id));this.highlights.delete(id);
    $(`field-${id}`).classList.remove('corrected');$(`previous-${id}`).hidden=true;
  }
  correctionEvent({kind,step,key,before,value,structural,reason,baseline,quality,weights,error}){
    const label=correctionLabels[key], change=`${label} ${format(before,6)} → ${format(value,6)}`;
    const test=Number.isFinite(quality)?`MSE ${baseline.toPrecision(4)} → ${quality.toPrecision(4)}`:'нечисловая ошибка';
    const prefix=`Автокорректировка · шаг ${step} · `;
    if(kind==='apply'||kind==='rollback'){
      const rolledBack=kind==='rollback',previous=$(`previous-${key}`);
      $(key).value=rolledBack?before:value;
      this.clearHighlight(key);
      previous.textContent=`Было ${format(rolledBack?value:before,6)}`;previous.hidden=false;
      $(`field-${key}`).classList.add('corrected');
      $(key).closest('details')?.setAttribute('open','');
      const field=$(`field-${key}`);
      this.highlights.set(key,setTimeout(()=>field.classList.remove('corrected'),8000));
      this.sessionSignature=signature(this.session.architecture,this.session.config);
      this.engine=new NeuralFont(this.model(weights));this.actualBytes=null;
      this.views.sizes();this.views.preview();this.views.queueText();
    }
    if(kind==='apply')this.log(prefix+`${change} · нет улучшения · ${reason}${structural?' · checkpoint создан, веса перенесены, Adam перезапущен':''}. Пробное изменение.`);
    if(kind==='keep')this.log(prefix+`${label} · проверка пройдена · ${test}. Параметр сохранён.`);
    if(kind==='rollback')this.log(prefix+`${label} · проверка выявила ухудшение · ${test}. Откат к ${format(before,6)}.`);
    if(kind==='reject')this.log(prefix+`${change} · ${reason}. Проба отклонена · ${error??test}.`);
    if(kind==='interrupted')this.log(prefix+`${label} · проверка прервана изменением настроек. Текущее значение сохранено.`);
  }
  async train(){
    this.validate(['accuracy-goal']);
    const architecture=this.readArchitecture(),config=this.readConfig(),limit=num('steps'),threshold=num('accuracy-goal')/100;
    if(!this.session&&this.metadata.glyphs.length>1000&&!window.confirm(`Обучение ${this.metadata.glyphs.length} глифов может занять много времени. Продолжить?`))return;
    return this.job('train',async()=>{
      const requested=signature(architecture,config);
      if(this.session&&requested!==this.sessionSignature){this.log('Настройки изменились: начата новая модель.');this.clearModel();}
      if(!this.session){this.status('Инициализация');this.session=await TrainingSession.create({architecture,metadata:this.metadata,contours:this.contours,outlines:this.outlines,config});this.sessionSignature=requested;}
      this.activeSession=this.session;this.bench=this.quantBench=this.quantEngine=null;this.actualBytes=null;$('bench-results').replaceChildren();
      $('actual-backend').textContent=this.session.backend.toUpperCase();this.status('Обучение');this.log(`Обучение · ${this.session.backend.toUpperCase()} · шаг ${this.session.step}.`);
      const result=this.cancelled?'Пауза':await this.session.run({limit,learningRate:()=>{const lr=num('lr');return lr>=1e-6&&lr<=1?lr:this.session.config.lr;},
        goal:threshold>0&&this.metadata.glyphs.some(glyph=>!glyph.empty)?{threshold,measure:weights=>this.benchRun(this.model(weights),[],Infinity,true)}:null,
        correction:()=>this.correctionSettings(),onCorrection:event=>this.correctionEvent(event),
        onUpdate:(...args)=>this.live(...args),onStep:step=>{if(step%10===0)$('progress').style.width=`${100*step/limit}%`;}});
      if(this.session.step)this.engine=new NeuralFont(this.model(await this.session.trainer.snapshot()));this.activeSession=null;this.status(this.stopRequested?'Остановлено':result);this.stopRequested=false;
      this.refresh();
      const accuracy=result==='Цель по точности достигнута'?` · IoU ${pct(this.session.history.at(-1).accuracy)} при цели ${pct(threshold)}`:'';
      this.log(`${result}${accuracy} · ${this.session.step} шагов.`);
    });
  }
  interrupt(stop){this.cancelled=true;this.stopRequested=stop;if(this.activeSession)this.activeSession.active=false;this.cancelBenchmark?.();this.status(stop?'Остановка…':'Пауза…');}
  benchRun(engine,resolutions,deadline=Infinity,accuracyOnly=false){
    if(this.cancelled||performance.now()>=deadline)return Promise.resolve(null);
    return new Promise((resolve,reject)=>{
      const worker=new Worker(new URL('../workers/benchmark.worker.js',import.meta.url),{type:'module'});
      let timer;const finish=(fn,value)=>{clearTimeout(timer);worker.terminate();this.cancelBenchmark=null;fn(value);};
      this.cancelBenchmark=()=>finish(resolve,null);
      if(Number.isFinite(deadline))timer=setTimeout(this.cancelBenchmark,Math.max(0,deadline-performance.now()));
      worker.onmessage=({data:m})=>{if(m.progress){const [w,i,n]=m.progress;this.status(`Оценка ${w}² · ${i}/${n}`);}else if(m.error)finish(reject,Error(m.error));else finish(resolve,m.result);};
      worker.onerror=e=>finish(reject,Error(e.message));
      const {architecture,metadata,weights,geometry,topology,outlines}=engine;
      worker.postMessage({model:{architecture,metadata,weights,geometry,topology,outlines},contours:this.contours,resolutions,accuracyOnly});
    });
  }
  resolutions(){return $('benchmark-res').value==='all'?[32,64,128,256,512]:[num('benchmark-res')];}
  recordComparison(results,type,bytes){
    const geometry=$('geometry').value;
    for(const {width,mean} of results)this.comparison.set(`${geometry}/${type}/${width}`,{geometry,type,width,bytes,seconds:this.session?.seconds??0,svgMs:mean.svgMs,iou:mean.iou,boundary:mean.boundary});
    this.views.compareModes();
  }
  async evaluate(){if(this.quantEngine)return this.quantize();return this.job('benchmark',async()=>{const result=await this.benchRun(this.engine,this.resolutions());if(!result){this.status('Оценка отменена');return;}this.bench=result;this.quantBench=null;this.views.benchmarks(result);const direct=this.engine.geometry==='direct';this.recordComparison(result,direct?'DELTA':'FP32',direct?this.actualBytes:this.encode(this.engine,'FP32').byteLength);this.status('Оценка готова');this.log('Контрольные растры рассчитаны для всего выбранного набора.');});}
  encode(engine=this.engine,type=$('quant').value){return encodeNeuralFont(engine,engine.metadata,{type});}
  async quantize(){return this.job('benchmark',async()=>{
    const type=$('quant').value, buffer=this.encode(), quantized=await NeuralFont.load(buffer), resolutions=this.resolutions();
    const before=await this.benchRun(this.engine,resolutions);if(!before){this.status('Оценка отменена');return;}
    const after=await this.benchRun(quantized,resolutions);if(!after){this.status('Оценка отменена');return;}
    this.recordComparison(before,'FP32',this.encode(this.engine,'FP32').byteLength);this.recordComparison(after,type,buffer.byteLength);
    this.quantEngine=quantized;this.actualBytes=buffer.byteLength;this.actualType=type;this.bench=before;this.quantBench=after;this.views.benchmarks(before,after);this.refresh();this.status(`Проверено · ${type}`);this.log(`${type} · ${buffer.byteLength} байт · IoU ${pct(before[0].mean.iou)} → ${pct(after[0].mean.iou)} при ${before[0].width}².`);
  });}
  exportNfont(){const b=this.encode();this.actualBytes=b.byteLength;this.actualType=this.engine.geometry==='direct'?'DELTA':$('quant').value;this.views.sizes();download(b,'neurofont.nfont');this.log(`Экспорт NFNT: ${b.byteLength} байт.`);}
  exportSvg(){const text=this.viewEngine().renderSVG(num('glyph'),{resolution:num('resolution'),...vectorOptions()});download(text,'glyph.svg','image/svg+xml');this.log(`SVG: ${new Blob([text]).size} байт.`);}
  exportPng(){
    const g=this.viewEngine().renderGlyph(num('glyph'),{width:num('resolution')}), c=document.createElement('canvas');c.width=g.width;c.height=g.height;
    const ctx=c.getContext('2d'),img=ctx.createImageData(g.width,g.height),aa=$('aa').checked;
    g.data.forEach((d,i)=>{img.data[4*i+3]=255*(aa?Math.max(0,Math.min(1,.5-d/(g.domain.size/g.width))): +(d<0));});ctx.putImageData(img,0,0);
    c.toBlob(b=>{if(b)download(b,'glyph.png','image/png');},'image/png');
  }
  async exportFont(type){return this.job('export',async()=>{const font=await exportOutlineFont(this.viewEngine(),type,num('resolution'),vectorOptions(),(i,n)=>this.status(`Контуры ${i}/${n}`));download(font,`neurofont.${type}`,`font/${type}`);this.status(`${type.toUpperCase()} экспортирован`);this.log(`Экспорт ${type.toUpperCase()}: ${font.byteLength} байт.`);});}
  report(){download(asText({font:this.metadata,geometry:this.engine.geometry,backend:this.session?.backend??'JS',architecture:this.engine.architecture,settings:this.session?.config,history:this.session?.history,seconds:this.session?.seconds,baseline:this.base,sizes:this.sizes,runtimeBytes:this.runtimeBytes,nfontBytes:this.actualBytes,benchmark:this.bench,quantization:this.engine.geometry==='direct'?null:$('quant').value,quantized:this.quantBench,auto:this.autoResults,comparison:[...this.comparison.values()]}), 'experiment.json','application/json');}
  async auto(){
    const keys=['auto-iou','auto-worst','auto-boundary','auto-time','auto-size','auto-steps'];this.validate(keys);
    const base=this.readArchitecture(),config=this.readConfig(),type=$('quant').value;
    if(this.metadata.glyphs.length>1000&&!window.confirm('Поиск на большом наборе может занять много времени. Продолжить?'))return;
    return this.job('auto',async()=>{
      const deadline=performance.now()+num('auto-time')*1000, min=num('auto-iou'),worst=num('auto-worst'),boundary=num('auto-boundary'),size=num('auto-size'),limit=num('auto-steps');
      this.autoResults=[];let winner=null, fallback=null;const rows=()=>facts($('auto-results'),this.autoResults.map(r=>[`${r.width}×${r.layers} · ${r.bytes} Б`,r.reason]));
      for(const [width,layers] of [[8,2],[16,2],[16,3],[32,3],[64,3],[128,4]]){
        if(this.cancelled||performance.now()>=deadline)break;
        const architecture={...base,width,layers},bytes=estimateBytes(architecture,this.metadata,type,this.geometryInfo()).total, row={width,layers,bytes,reason:'В процессе'};this.autoResults.push(row);rows();
        if(bytes>size){row.reason='Превышен лимит размера';rows();continue;}
        const session=await TrainingSession.create({architecture,metadata:this.metadata,contours:this.contours,outlines:this.outlines,config});this.activeSession=session;$('actual-backend').textContent=session.backend.toUpperCase();
        try{
          this.status(`Auto · ${width}×${layers}`);
          if(!this.cancelled)await session.run({limit,deadline,learningRate:()=>config.lr,onUpdate:p=>{$('step-label').textContent=`Auto ${width}×${layers} · ${p.step}/${limit}`;}});
          const snapshot=await session.checkpoint(), engine=new NeuralFont(this.model(snapshot.weights,architecture)), quant=this.encode(engine,type), decoded=await NeuralFont.load(quant);
          row.bytes=quant.byteLength;const before=await this.benchRun(engine,[64],deadline), after=before&&await this.benchRun(decoded,[64],deadline);
          if(!after){row.reason=this.cancelled?'Отменено':'Лимит времени';rows();break;}
          const a=after[0];Object.assign(row,{iou:a.mean.iou,worst:a.worst.iou,boundary:a.mean.boundary,before:before[0].mean.iou});
          const failures=[row.iou<min?'IoU':null,row.worst<worst?'худший':null,row.boundary>boundary?'контур':null,row.bytes>size?'размер':null].filter(Boolean);
          row.reason=`${pct(row.iou)} · ${failures.length?failures.join(', '):'порог пройден'}`;rows();
          const candidate={row,engine,decoded,architecture,snapshot,before,after};
          if(!fallback||row.iou>fallback.row.iou)fallback=candidate;
          if(!failures.length&&(!winner||row.bytes<winner.row.bytes))winner=candidate;
        }finally{session.dispose();this.activeSession=null;}
      }
      const picked=winner??fallback;
      if(picked){
        this.session?.dispose();this.session=null;this.session=await TrainingSession.create({architecture:picked.architecture,metadata:this.metadata,contours:this.contours,outlines:this.outlines,config,...picked.snapshot});this.sessionSignature=signature(picked.architecture,config);
        this.engine=picked.engine;this.quantEngine=picked.decoded;this.actualBytes=picked.row.bytes;this.actualType=type;this.bench=picked.before;this.quantBench=picked.after;for(const [k,v] of Object.entries(picked.architecture))$(k).value=v;
        this.recordComparison(this.bench,'FP32',this.encode(this.engine,'FP32').byteLength);this.recordComparison(this.quantBench,type,this.actualBytes);
        this.views.benchmarks(this.bench,this.quantBench);this.refresh();
      }
      this.stopRequested=false;this.status(this.cancelled?'Поиск отменён':winner?'Архитектура найдена':'Цель не достигнута');this.log(winner?`Auto: ${winner.row.bytes} байт, IoU ${pct(winner.row.iou)}.`:'Auto: ни один завершённый кандидат не удовлетворил всем ограничениям.');
    });
  }
  settings(){return Object.fromEntries(savedFields.map(id=>[id,$(id).type==='checkbox'?$(id).checked:$(id).value]));}
  async save(toFile=false){return this.job('save',async()=>{
    const id=this.projectId??`${this.metadata.family||'Neural'} · ${curveModes[$('geometry').value]} · ${new Date().toLocaleString('ru')}`;
    const project={version:1,id,filename:this.filename,settings:this.settings(),pan:this.views.pan,original:this.original,history:this.bench,quantHistory:this.quantBench,autoResults:this.autoResults,comparison:[...this.comparison],
      session:this.session?{architecture:this.session.architecture,config:this.session.config,...await this.session.checkpoint()}:null,
      nfont:!this.session&&this.engine?(this.nfontBuffer??this.encode(this.engine,'FP32')):null};
    if(toFile){download(asText({...project,original:project.original?base64(project.original):null,nfont:project.nfont?base64(project.nfont):null}),'training.nfcp','application/json');this.log('Контрольная точка сохранена в файл.');}
    else{await saveProject(project);this.projectId=id;this.log(`Проект сохранён: ${id}.`);}
  });}
  async importCheckpoint(file){return this.job('load',async()=>{
    if(file.size>256*1024*1024)throw Error('Checkpoint слишком большой');const project=JSON.parse(await file.text());
    for(const key of ['original','nfont'])if(typeof project[key]==='string')project[key]=Uint8Array.from(atob(project[key]),c=>c.charCodeAt(0)).buffer;
    await this.restore(project);
  });}
  async projects(){
    const ids=await listProjects(), parent=$('project-list');parent.replaceChildren();
    if(!ids.length)parent.textContent='Сохранённых проектов пока нет.';
    for(const id of ids){const div=document.createElement('div'),b=document.createElement('button'),del=document.createElement('button');b.textContent=id;del.textContent='Удалить';div.append(b,del);parent.append(div);
      b.onclick=()=>this.safe(async()=>{$('project-dialog').close();await this.job('load',async()=>this.restore(await loadProject(id)));});
      del.onclick=()=>this.safe(async()=>{await deleteProject(id);this.log(`Проект удалён: ${id}.`);await this.projects();});
    }if(!$('project-dialog').open)$('project-dialog').showModal();
  }
  async restore(p){
    if(p?.version!==1||!p.settings||!(p.original instanceof ArrayBuffer||p.nfont instanceof ArrayBuffer))throw Error('Неверный формат проекта');
    const imported=p.nfont?decodeNeuralFont(p.nfont):null, source=p.original?parseFont(p.original):null;
    const settings=ids=>{for(const id of ids){const el=$(id),v=p.settings[id];if(v===undefined&&id!=='accuracy-goal'&&!correctionFields.includes(id)&&!curveCorrectionKeys.includes(id))continue;if(el.type==='checkbox')el.checked=v===undefined?el.defaultChecked:!!v;else el.value=v??(el.tagName==='SELECT'?el.options[0].value:el.defaultValue);}};
    this.clearModel();$('geometry').value='sdf';settings(savedFields.filter(id=>id!=='glyph'));this.source=source;this.original=p.original;this.filename=p.filename;
    if(source){this.showFontInfo();this.prepare();}
    else{++this.baseToken;this.contours=this.fields=this.base=this.topology=this.outlines=null;this.nfontBuffer=p.nfont;this.setImported(imported,p.nfont.byteLength,false);}
    if(source&&imported)this.engine=new NeuralFont(imported);
    if(p.session){
      if(!source)throw Error('Checkpoint тренировки требует исходный шрифт');
      const config=p.session.config.geometry==='curve'?{curveMix:0,curveLoss:0,...p.session.config}:p.session.config;
      this.session=await TrainingSession.create({metadata:this.metadata,contours:this.contours,outlines:this.outlines,...p.session,config});
      for(const [key,value] of Object.entries(this.session.architecture))$(key).value=value;
      $('geometry').value=config.geometry??'sdf';
      this.sessionSignature=signature(this.session.architecture,config);
      this.engine=new NeuralFont(this.model(p.session.weights.map(w=>Float32Array.from(w))));$('actual-backend').textContent=this.session.backend.toUpperCase();
    }
    this.projectId=p.id;this.bench=p.history;this.quantBench=p.quantHistory;this.autoResults=p.autoResults;this.comparison=new Map(p.comparison??[]);this.views.compareModes();
    if(this.bench)this.views.benchmarks(this.bench,this.quantBench);
    if(this.engine&&this.quantBench){const packed=this.encode();this.quantEngine=await NeuralFont.load(packed);this.actualBytes=packed.byteLength;this.actualType=$('quant').value;}
    if(this.autoResults?.length)facts($('auto-results'),this.autoResults.map(r=>[`${r.width}×${r.layers} · ${r.bytes} Б`,r.reason]));
    this.views.pan=Array.isArray(p.pan)&&p.pan.length===2&&p.pan.every(Number.isFinite)?p.pan:[0,0];
    if(this.metadata.glyphs[Number(p.settings.glyph)])$('glyph').value=p.settings.glyph;
    this.views.showSelectedPage();this.status('Проект открыт');this.refresh();this.log(`Проект загружен: ${p.id}.`);
  }
}
