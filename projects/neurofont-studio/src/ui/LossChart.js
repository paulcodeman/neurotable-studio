import {Chart,LineController,LineElement,PointElement,LinearScale,LogarithmicScale,CategoryScale,Legend,Tooltip,BarController,BarElement} from 'chart.js';
Chart.register(LineController,LineElement,PointElement,LinearScale,LogarithmicScale,CategoryScale,Legend,Tooltip,BarController,BarElement);
const theme=['#ab91ff','#6ee7c8','#ffb984','#71adff'];
export class LossChart{
  constructor(canvas){this.canvas=canvas;}
  draw(mode,log,history,sizes,results){
    const bar=mode==='size'||mode==='quality', labels=mode==='size'?Object.keys(sizes):mode==='quality'?(results?.items??[]).slice(0,24).map(g=>g.char):history.map(p=>p.step);
    const lines=mode==='size'?[['Байт',Object.values(sizes).map(s=>s.total)]]:mode==='quality'?[['IoU',(results?.items??[]).slice(0,24).map(g=>g.iou)]]:mode==='loss'?[['Train',history.map(p=>p.loss)],['Validation',history.map(p=>p.validation)]]:mode==='iou'?[['IoU',history.map(p=>p.iou)]]:[['Шагов/с',history.map(p=>p.speed)]];
    if(mode==='loss'&&history.some(p=>Number.isFinite(p.quality)))lines.push(['Контроль MSE',history.map(p=>p.quality)]);
    if(mode==='iou'&&history.some(p=>Number.isFinite(p.accuracy)))lines.push(['IoU набора',history.map(p=>p.accuracy)]);
    const data={labels,datasets:lines.map(([label,data],i)=>({label,data,borderColor:theme[i],backgroundColor:theme[i],borderWidth:2,pointRadius:history.length>40?0:2,tension:.2,spanGaps:['Validation','Контроль MSE','IoU набора'].includes(label)}))};
    const scale=mode==='loss'&&log?'logarithmic':'linear';
    if(this.chart&&this.key===`${mode}/${scale}`){this.chart.data=data;this.chart.update('none');return;}
    this.chart?.destroy();this.key=`${mode}/${scale}`;
    this.chart=new Chart(this.canvas,{type:bar?'bar':'line',data,options:{animation:false,responsive:true,maintainAspectRatio:false,scales:{x:{ticks:{color:'#a2aabf',maxTicksLimit:7},grid:{color:'#262c3c'}},y:{type:scale,ticks:{color:'#a2aabf',maxTicksLimit:6},grid:{color:'#262c3c'},...(mode==='iou'||mode==='quality'?{min:0,max:1}:{})}},plugins:{legend:{labels:{color:'#c9cde0',boxWidth:9}}}}});
  }
}
