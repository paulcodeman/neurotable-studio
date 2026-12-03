import {glyphDomain} from '../core/Geometry.js';
import {sampleGrid} from '../core/SDFGenerator.js';
import {maskIoU} from '../core/Benchmark.js';
import {estimateBytes} from '../core/Codec.js';
import {layout} from '../core/Architecture.js';
import {svgDocument,svgPath} from '../core/Vectorizer.js';
import {paint,drawText} from '../renderers/CanvasRenderer.js';
import {renderVector} from '../renderers/SVGRenderer.js';
import {curveModes} from '../core/CurveData.js';

export const $=id=>document.getElementById(id);
export const num=id=>Number($(id).value);
export const format=(v,d=0)=>Number.isFinite(v)?v.toLocaleString('ru',{maximumFractionDigits:d}):'—';
export const pct=v=>Number.isFinite(v)?`${format(100*v,2)}%`:'—';
export const character=g=>g.empty?'␣':String.fromCodePoint(g.codes[0]);
export const vectorOptions=()=>({tolerance:num('tolerance'),minArea:num('min-area'),curves:$('curves').checked});
export function facts(node,rows){node.replaceChildren(...rows.map(([label,value])=>{const line=document.createElement('div'),a=document.createElement('span'),b=document.createElement('b');a.textContent=label;b.textContent=value;line.append(a,b);return line;}));}

export class Views{
  constructor(app){this.app=app;this.pan=[0,0];this.refCache=new Map();this.page=0;this.pathCache=new Map();this.textTimer=0;}
  glyphs(){
    this.page=0;this.refCache.clear();this.pathCache.clear();this.originalPathCache=new Map();const glyphs=this.app.metadata?.glyphs??[];
    $('glyph').replaceChildren(...glyphs.map((g,i)=>new Option(`${character(g)} · U+${g.codes[0].toString(16).toUpperCase().padStart(4,'0')}`,i)));
    this.gallery();this.preview();this.queueText();
  }
  pageSize(){return [24,48,96].includes(num('gallery-count'))?num('gallery-count'):24;}
  showSelectedPage(){this.page=Math.floor(num('glyph')/this.pageSize());this.gallery();}
  gallery(){
    const a=this.app, glyphs=a.metadata?.glyphs??[], n=this.pageSize(),start=this.page*n, gallery=$('gallery');
    gallery.dataset.scale=$('gallery-scale').value;
    const nodes=glyphs.slice(start,start+n).map((g,i)=>{
      const b=document.createElement('button');b.textContent=character(g);b.className='glyph-tile';b.title=`Глиф ${g.id}`;
      const id=start+i;b.setAttribute('aria-pressed',String(id===num('glyph')));
      const flat=a.contours?.[id];
      if(flat?.length){
        const {x,y,size}=glyphDomain(g,a.metadata),commands=flat.flatMap(r=>[...r.map(([x,y],i)=>({type:i?'L':'M',x,y})),{type:'Z'}]);
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'), path=document.createElementNS(svg.namespaceURI,'path');
        svg.setAttribute('viewBox',`${x} ${-y-size} ${size} ${size}`);svg.setAttribute('aria-hidden','true');path.setAttribute('d',svgPath(commands));path.setAttribute('fill','currentColor');svg.append(path);b.prepend(svg);
      }
      b.onclick=()=>{$('glyph').value=id;this.gallery();this.preview();};return b;
    });
    if(!nodes.length)gallery.textContent='Нет выбранных глифов.';else gallery.replaceChildren(...nodes);
    $('gallery-page').textContent=glyphs.length?`${start+1}–${Math.min(start+n,glyphs.length)} / ${glyphs.length}`:'—';
    $('prev-page').disabled=this.page===0;$('next-page').disabled=start+n>=glyphs.length;
  }
  reference(id,width){
    const a=this.app,key=`${id}/${width}`;if(!a.fields?.[id])return null;
    if(!this.refCache.has(key)){
      if(this.refCache.size>=24)this.refCache.delete(this.refCache.keys().next().value);
      this.refCache.set(key,sampleGrid(a.fields[id].at,glyphDomain(a.metadata.glyphs[id],a.metadata),width));
    }return this.refCache.get(key);
  }
  preview(){
    const a=this.app,id=num('glyph'),width=num('resolution'),g=a.metadata?.glyphs[id],engine=a.viewEngine(),view=$('view').value,zoom=num('zoom');
    const ref=g?this.reference(id,width):null,pred=g&&engine?engine.renderGlyph(id,{width}):null, vector=['vector','points'].includes(view);
    const opt={zoom,pan:this.pan,aa:$('aa').checked,guides:$('guides').checked,bbox:g?.bbox,units:a.metadata?.units,truncation:a.metadata?.truncation};
    const basic=view==='sdf'?'sdf':'bitmap';
    paint($('original'),ref,undefined,{...opt,mode:basic});
    paint($('prediction'),pred,undefined,{...opt,mode:basic});
    const both=ref&&pred;
    paint($('difference'),both?ref:null,both?pred:null,{...opt,mode:view==='overlay'?'overlay':'difference'});
    const commands=pred&&vector?engine.outline(id,{resolution:width,...vectorOptions()}):null;
    $('prediction').style.visibility=commands&&!opt.guides?'hidden':'visible';
    if(commands&&opt.guides){const blank={...pred,data:new Float32Array(width*width).fill(1)};paint($('prediction'),blank,undefined,opt);}
    renderVector($('vectors'),commands,pred?.domain,{...opt,points:view==='points'});
    $('vector-info').textContent=commands?`${commands.filter(c=>['L','Q','C'].includes(c.type)).length} сегм. · ${new Blob([svgDocument(commands,pred.domain)]).size} байт SVG`:'Координаты в em · перетащите для сдвига';
    if(both){const iou=maskIoU(ref.data,pred.data);$('iou').textContent=pct(iou);return iou;}
    $('iou').textContent='—';return null;
  }
  queueText(){clearTimeout(this.textTimer);this.textTimer=setTimeout(()=>this.text(),80);}
  text(){
    const a=this.app,engine=a.viewEngine(),text=$('preview-text').value;
    const settings={size:num('text-size')*num('text-zoom'),tracking:num('tracking'),leading:num('leading'),ink:$('ink').value,paper:$('paper').value};
    const original=id=>{
      if(!a.source)return null;
      if(!this.originalPathCache.has(id)){
        if(this.originalPathCache.size>=128)this.originalPathCache.delete(this.originalPathCache.keys().next().value);
        this.originalPathCache.set(id,a.source.font.glyphs.get(id).path.commands.map(c=>Object.fromEntries(Object.entries(c).map(([k,v])=>[k,k==='type'?v:v/a.metadata.units]))));
      }return this.originalPathCache.get(id);
    };
    if(this.pathEngine!==engine){this.pathEngine=engine;this.pathCache.clear();}
    const neural=id=>{
      if(!engine)return null;
      if(!this.pathCache.has(id)){
        if(this.pathCache.size>=128)this.pathCache.delete(this.pathCache.keys().next().value);
        this.pathCache.set(id,engine.outline(id,{resolution:64,tolerance:.001}));
      }return this.pathCache.get(id);
    };
    drawText($('original-text'),a.metadata,original,text,settings,a.source);drawText($('neural-text'),a.metadata,neural,text,settings);
  }
  sizes(){
    const a=this.app,meta=a.metadata,representation=a.geometryInfo(),direct=representation.geometry==='direct';let architecture;
    try{architecture=a.engine?.architecture??a.readArchitecture();}catch{architecture=null;}
    a.sizes=meta?.glyphs.length?(direct&&representation.outlines?{DELTA:estimateBytes(null,meta,'FP32',representation)}:!direct&&architecture&&(representation.geometry==='sdf'||representation.topology)?Object.fromEntries(['FP32','FP16','INT8','INT4'].map(mode=>[mode,estimateBytes(architecture,meta,mode,representation)])):{}):{};
    const rows=Object.entries(a.sizes).map(([key,val])=>[key,format(val.total)]), mode=direct?'DELTA':$('quant').value,s=a.sizes[mode];
    if(s){
      if(!direct)rows.push(['Параметры MLP',format(layout(architecture,meta.glyphs.length).count)],['Embedding',format(s.embedding)]);
      if(s.geometryBytes)rows.push([direct?'Команды и координаты':'Структура контура',format(s.geometryBytes)]);
      rows.push(['Метаданные',format(s.meta)],['Заголовок / CRC / scale',format(s.overhead)]);
    }
    if(a.source)rows.unshift(['Исходный файл · полный',format(a.source.info.bytes)]);
    if(a.base)rows.push(['Gzip полного',format(a.base.fullGzip)],[a.base.source==='otf'?'Поднабор · OTF → TTF':'Поднабор · TTF без hinting',format(a.base.subset)],['Gzip поднабора',format(a.base.subsetGzip)],['WOFF2 поднабора',a.base.wof?format(a.base.wof):'Недоступен']);
    if(a.base&&s&&a.engine){const b=a.base.subset, ratio=(baseline,total)=>`${format(baseline/total,2)}× · ${pct(1-total/baseline)}`;
      rows.push(['Поднабор / NFNT',ratio(b,s.total)]);if(a.base.subsetGzip)rows.push(['Gzip / NFNT',ratio(a.base.subsetGzip,s.total)]);if(a.base.wof)rows.push(['WOFF2 / NFNT',ratio(a.base.wof,s.total)]);
      if(a.runtimeBytes)rows.push(['Вместе с runtime',ratio(b,s.total+a.runtimeBytes)]);
    }
    if(a.runtimeBytes)rows.push(['Runtime JS',format(a.runtimeBytes)]);if(a.actualBytes)rows.push([`Фактический NFNT · ${a.actualType}`,format(a.actualBytes)]);
    if(rows.length)facts($('sizes'),rows);else $('sizes').textContent='Выберите набор глифов.';
    this.chart();
  }
  metrics(point,memory){
    const a=this.app,s=a.session,p=point??s?.history.at(-1);
    $('loss').textContent=format(p?.loss,5);$('val').textContent=format(p?.validation,5);$('speed').textContent=format(p?.speed,1);
    const direct=$('geometry').value==='direct';
    $('step-label').textContent=direct?'Без обучения':`${format(s?.step??0)} / ${format(num('steps'))} шагов`;
    $('progress').style.width=`${Math.min(100,100*(s?.step??0)/Math.max(1,num('steps')))}%`;
    const history=s?.history??[], estimates=a.bench?.at(-1), items=[];
    if(s)items.push(['Время батчей',`${format(s.seconds,2)} с`],['Learning rate',format(p?.lr??num('lr'),7)]);
    const goalPoint=s?.lastAccuracy;
    if(goalPoint){
      const score=goalPoint.accuracy<1&&goalPoint.accuracy>=.9999995?'>99,9999%':`${format(100*goalPoint.accuracy,4)}%`;
      items.push(['Средний IoU · 32²',`${score} · шаг ${format(goalPoint.step)}`]);
    }
    if(direct&&Number.isFinite(a.encodingMs)&&a.engine)items.push(['Упаковка и распаковка',`${format(a.encodingMs,2)} мс`]);
    if(memory)items.push(['Тензоры / байты',`${format(memory.numTensors)} / ${format(memory.numBytes)}${memory.unreliable?' ≈':''}`]);
    if(estimates)items.push(['IoU всего набора',pct(estimates.mean.iou)],['Худший глиф',`${estimates.worst.char} · ${pct(estimates.worst.iou)}`]);
    if(items.length)facts($('metrics'),items);else $('metrics').textContent='Нет метрик обучения.';
    if(history.length||!p)this.chart();
  }
  chart(){const a=this.app;a.chart.draw($('chart-mode').value,$('logscale').checked,(a.session?.history??[]).slice(-500),a.sizes??{},a.bench?.at(-1));}
  benchmarks(results,quant){
    const parent=$('bench-results');parent.replaceChildren();
    for(const r of results){
      const d=document.createElement('details'),summary=document.createElement('summary'),rows=document.createElement('div');d.append(summary,rows);d.open=results.length===1;
      summary.textContent=`${r.width}² · IoU ${pct(r.mean.iou)}${quant?' → '+pct(quant.find(q=>q.width===r.width)?.mean.iou):''}`;
      const v=r.mean,c=quant?.find(q=>q.width===r.width)?.mean,val=(key,fn)=>v[key]===undefined?'—':`${fn(v[key])}${c?' → '+fn(c[key]):''}`;
      facts(rows,[['Dice',val('dice',pct)],['Pixel mismatch',val('mismatch',pct)],['SDF MAE · em',val('mae',n=>format(n,5))],['SDF RMSE · em',val('rmse',n=>format(n,5))],['Контур · em',val('boundary',n=>format(n,5))],['Растр, мс / глиф',val('ms',n=>format(n,3))],['SVG, мс / глиф',val('svgMs',n=>format(n,3))],['Худшие',r.items.slice(0,5).map(g=>`${g.char} ${pct(g.iou)}`).join(' · ')]]);
      const detail=document.createElement('div');detail.className='glyph-quality';for(const g of r.items){const line=document.createElement('div');const q=quant?.find(q=>q.width===r.width)?.items.find(i=>i.id===g.id);line.textContent=`${g.char} · IoU ${pct(g.iou)}${q?' → '+pct(q.iou):''} · Dice ${pct(g.dice)} · Δpx ${pct(g.mismatch)} · MAE ${format(g.mae,5)} · RMSE ${format(g.rmse,5)} · граница ${format(g.boundary,5)} · ${format(g.ms,2)} мс`;detail.append(line);}d.append(detail);parent.append(d);
    }this.metrics();
  }
  compareModes(){
    const host=$('mode-comparison'),records=[...this.app.comparison.values()];
    if(!records.length){host.textContent='Оцените набор в разных режимах. Замеры сохраняются при переключении режима для текущего поднабора.';return;}
    const table=document.createElement('table'),row=(parent,values,kind)=>{const tr=parent.insertRow();for(const value of values){const cell=document.createElement(kind);cell.textContent=value;tr.append(cell);}};
    row(table.createTHead(),['Режим','Сетка','Байт','Обучение, с','SVG, мс/глиф','IoU','Граница, em'],'th');
    const body=table.createTBody();
    for(const r of records)row(body,[`${curveModes[r.geometry]} · ${r.type}`,`${r.width}²`,format(r.bytes),format(r.seconds,3),format(r.svgMs,3),pct(r.iou),format(r.boundary,5)],'td');
    host.replaceChildren(table);
  }
}
