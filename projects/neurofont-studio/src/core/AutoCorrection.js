export const correctionLabels={
  lr:'Learning rate',batch:'Батч',nearMix:'Около контура',uniformMix:'Равномерно',
  lineMix:'На контуре',cornerMix:'Углы',near:'Штраф около границы',sign:'Штраф за знак',
  contour:'Штраф на контуре',curveMix:'Доля управляющих координат',curveLoss:'Доля Huber',
  width:'Ширина',layers:'Слои',embedding:'Embedding',fourier:'Fourier bands'
};
export const architectureKeys=['width','layers','embedding','fourier'];
export const samplingKeys=['nearMix','uniformMix','lineMix','cornerMix'];
export const curveCorrectionKeys=['curveMix','curveLoss'];

export class AutoCorrection{
  constructor(){this.reset();this.trial=null;}
  reset(){this.last=null;this.next=null;this.turn=0;this.soft=0;this.capacity=0;}
  proposal(quality,architecture,config,settings){
    const previous=this.last;this.last=quality.score;
    if(previous===null||quality.score<1e-10||quality.score<previous*.99)return null;

    const curve=config.geometry==='curve', boundary=quality.boundary>quality.score*1.25, sign=quality.sign>.2;
    const sample=curve?'curveMix':boundary?'nearMix':sign?'uniformMix':'lineMix';
    const loss=curve?'curveLoss':boundary?'near':sign?'sign':'contour';
    const soft=[
      ['lr',Math.max(.000001,Math.round(settings.lr*.65*1e6)/1e6)],
      [sample,Math.min(100,(config[sample]??0)+15)],
      ['batch',Math.min(16384,Math.ceil(config.batch*1.5))],
      [loss,Math.min(100,(config[loss]??({near:2,sign:.06,contour:2}[loss]??0))+({sign:.04,curveLoss:20}[loss]??1))],
      ...(!curve?[
        ...samplingKeys.filter(key=>key!==sample).map(key=>[key,Math.min(100,(config[key]??0)+10)]),
        ...['near','sign','contour'].filter(key=>key!==loss).map(key=>[key,Math.min(100,(config[key]??0)+.1)])
      ]:[])
    ];
    const capacity=[
      ['width',Math.min(256,architecture.width+Math.max(4,Math.ceil(architecture.width/4)))],
      ['fourier',Math.min(8,architecture.fourier+1)],
      ['embedding',Math.min(32,architecture.embedding?architecture.embedding+2:Math.max(2,Math.ceil(Math.log2(settings.glyphs))))],
      ['layers',Math.min(8,architecture.layers+1)]
    ];
    const full=settings.mode==='full';
    const groups=full?(this.turn++%2?[['capacity',capacity],['soft',soft]]:[['soft',soft],['capacity',capacity]]):[['soft',soft]];
    for(const [group,choices] of groups){
      for(let i=0;i<choices.length;i++){
        const [key,value]=choices[this[group]++%choices.length];
        const before=key==='lr'?settings.lr:group==='capacity'?architecture[key]:config[key]??0;
        if(settings.locks.has(key)||value===before)continue;
        const detail=curve?'координаты Безье':boundary?'повышенная ошибка у границы':sign?'частые ошибки знака SDF':'ошибка SDF';
        return {key,before,value,structural:group==='capacity',reason:`MSE ${quality.score.toPrecision(4)} (было ${previous.toPrecision(4)}) · ${detail}`};
      }
    }
    return null;
  }
}
