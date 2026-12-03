import {Trainer,chooseBackend} from './Trainer.js';
import {WorkerClient} from './WorkerClient.js';
import {yieldUI} from './Benchmark.js';
import {AutoCorrection,samplingKeys} from './AutoCorrection.js';

async function makeTrainer(backend,args){
  if(backend!=='cpu'||!globalThis.Worker)return new Trainer(...args);
  const worker=new WorkerClient(new Worker(new URL('../workers/training.worker.js',import.meta.url),{type:'module'}));
  const call=(method,...args)=>worker.send({method,args});
  try{await call('init',...args);}catch(e){worker.close();throw e;}
  return Object.assign(Object.fromEntries(['train','validate','quality','snapshot','memory','checkpoint','restore','transplant'].map(method=>[method,(...args)=>call(method,...args)])),{dispose:()=>worker.close()});
}
export class TrainingSession{
  static async create({architecture,metadata,contours,outlines,config,weights,optimizer,step=0,seconds=0,history=[],best,stale=0,validationConfig=config}){
    const backend=await chooseBackend(config.backend), trainer=await makeTrainer(backend,[architecture,metadata,config,weights]);
    const worker=new WorkerClient(new Worker(new URL('../workers/dataset.worker.js',import.meta.url),{type:'module'}));
    worker.worker.postMessage({init:[metadata,config.geometry==='curve'?outlines:contours,config]});
    try{await trainer.restore(optimizer);}catch(e){trainer.dispose();worker.close();throw e;}
    return Object.assign(new TrainingSession(),{architecture,metadata,config,validationConfig,backend,trainer,worker,step,seconds,history,best:best??Infinity,stale,active:false,controller:new AutoCorrection(),
      lastAccuracy:history.findLast(point=>Number.isFinite(point.accuracy))});
  }
  sampling(config){return config.geometry==='curve'?config.curveMix??0:config.mix;}
  validationBatch(){
    return this.controlBatch??=this.worker.send({step:0,size:Math.min(8192,Math.max(256,this.metadata.glyphs.length*2)),validation:true,sampling:this.sampling(this.validationConfig)});
  }
  finishTrial(){
    const trial=this.controller.trial;
    if(trial){trial.trainer.dispose();this.controller.trial=null;}
  }
  async checkCorrection(read,onCorrection,{final=false,failed=false}={}){
    const controller=this.controller, step=this.step;
    const settings=read();
    const isCurrent=(current,proposal)=>current.enabled&&current.revision===settings.revision&&
      (!proposal||!current.locks.has(proposal.key)&&(!proposal.structural||current.mode==='full'));
    const notify=(kind,proposal,extra)=>onCorrection?.({kind,step,...proposal,...extra});
    const discardInterruptedTrial=current=>{
      const trial=controller.trial;
      if(trial&&(!isCurrent(current,trial.proposal)||current.revision!==trial.revision)){
        notify('interrupted',trial.proposal);this.finishTrial();controller.reset();
      }
    };
    discardInterruptedTrial(settings);
    if(controller.revision!==settings.revision){controller.reset();controller.revision=settings.revision;}
    if(!settings.enabled){controller.reset();return;}
    if(controller.next===null)controller.next=step+settings.every;
    if(step<controller.next&&!(controller.trial&&(final||failed)))return;
    if(final&&!controller.trial)return;

    const batch=await this.validationBatch();
    const beforeCheck=read();
    discardInterruptedTrial(beforeCheck);
    if(!isCurrent(beforeCheck)||controller.next===null)return;
    const quality=failed?{score:Infinity}:await this.trainer.quality(batch);
    const current=read();
    discardInterruptedTrial(current);
    if(!isCurrent(current)||controller.next===null)return;
    controller.next=step+settings.every;
    if(controller.trial){
      const {proposal,baseline,trainer,checkpoint}=controller.trial;
      if(!isCurrent(read(),proposal))return;
      if(quality.score>baseline+Math.max(1e-10,baseline*.001)||!Number.isFinite(quality.score)){
        const rejected=this.trainer;
        this.trainer=trainer;this.architecture=checkpoint.architecture;this.config=checkpoint.config;
        this.best=checkpoint.best;this.stale=checkpoint.stale;
        controller.trial=null;controller.last=baseline;rejected.dispose();
        notify('rollback',proposal,{baseline,quality:quality.score,weights:checkpoint.weights});
        return {quality:baseline,changed:true,recovered:failed};
      }
      this.finishTrial();controller.last=quality.score;
      notify('keep',proposal,{baseline,quality:quality.score});
      return {quality:quality.score};
    }
    if(!Number.isFinite(quality.score)||final||!this.active)return;
    const proposal=controller.proposal(quality,this.architecture,this.config,{...settings,glyphs:this.metadata.glyphs.length});
    if(!proposal)return {quality:quality.score};
    const {key,value,structural}=proposal;
    const architecture=structural?{...this.architecture,[key]:value}:this.architecture;
    const config=structural?this.config:{...this.config,[key]:value};
    if(samplingKeys.includes(key))config.mix=samplingKeys.map((id,i)=>config[id]??config.mix[i]);
    let candidate,weights,initial=quality.score,checkpoint;
    try{
      checkpoint={architecture:this.architecture,config:this.config,best:this.best,stale:this.stale,step,
        weights:await this.trainer.snapshot(),optimizer:await this.trainer.checkpoint()};
      candidate=await makeTrainer(this.backend,[architecture,this.metadata,config,structural?undefined:checkpoint.weights]);
      if(structural){
        await candidate.transplant(this.architecture,checkpoint.weights);
        initial=(await candidate.quality(batch)).score;
      }else await candidate.restore(checkpoint.optimizer);
      if(!this.active||!isCurrent(read(),proposal)){candidate.dispose();return {quality:quality.score};}
      if(!Number.isFinite(initial)||initial>quality.score*1.05+1e-10){
        candidate.dispose();notify('reject',proposal,{baseline:quality.score,quality:initial});return {quality:quality.score};
      }
      weights=structural?await candidate.snapshot():checkpoint.weights;
    }catch(error){
      candidate?.dispose();notify('reject',proposal,{error:error.message});return {quality:quality.score};
    }
    if(!this.active||!isCurrent(read(),proposal)){candidate.dispose();return {quality:quality.score};}
    // Keep the original trainer available for exact rollback, including its Adam state.
    controller.trial={proposal,checkpoint,trainer:this.trainer,baseline:quality.score,revision:settings.revision};
    this.trainer=candidate;this.architecture=architecture;this.config=config;
    notify('apply',proposal,{baseline:quality.score,quality:initial,weights});
    return {quality:initial,changed:true};
  }
  async run({limit,learningRate,onUpdate,onStep,correction,onCorrection,goal,deadline=Infinity}){
    this.active=true;
    let update=performance.now(), validationUpdate=update,count=this.step;
    try{
      if(correction){
        const settings=correction();
        this.controller.reset();this.controller.revision=settings.revision;
        if(settings.enabled)this.controller.next=this.step+settings.every;
      }
      while(this.active&&this.step<limit&&performance.now()<deadline){
        const started=performance.now();
        const batch=await this.worker.send({step:this.step,size:this.config.batch,sampling:this.sampling(this.config)});
        if(!this.active||performance.now()>=deadline)break;
        const lr=learningRate()*this.config.decay**Math.floor(this.step/100);
        const loss=await this.trainer.train(batch,lr), failed=!Number.isFinite(loss);
        this.step++;this.seconds+=(performance.now()-started)/1000;onStep?.(this.step);
        let result=correction?await this.checkCorrection(correction,onCorrection,{final:!this.active||this.step===limit||performance.now()>=deadline,failed}):null;
        if(failed&&!result?.recovered)throw Error('Loss стал нечисловым — уменьшите learning rate');
        const validationTick=this.step===1||this.step%this.config.every===0||this.step===limit;
        let weights,accuracy;
        const reachedGoal=()=>goal&&this.active&&Number.isFinite(accuracy)&&accuracy>=goal.threshold;
        if(goal&&validationTick&&this.active){
          weights=await this.trainer.snapshot();
          if(this.active)accuracy=await goal.measure(weights);
          if(reachedGoal()&&this.controller.trial){
            const review=await this.checkCorrection(correction,onCorrection,{final:true});
            result=review??result;
            if(review?.changed){
              weights=await this.trainer.snapshot();
              accuracy=this.active?await goal.measure(weights):null;
            }
          }
        }
        const logValidation=result?.quality!==undefined||validationTick&&(this.step===1||this.step===limit||performance.now()-validationUpdate>180);
        if(Number.isFinite(accuracy)||logValidation){
          const validation=logValidation&&this.config.geometry!=='curve'?await this.trainer.validate(await this.validationBatch(),this.validationConfig):null;
          const now=performance.now(), point={step:this.step,loss:failed?null:loss,validation,quality:result?.quality,accuracy,speed:(this.step-count)*1000/Math.max(1,now-update),lr};
          count=this.step;update=now;
          if(logValidation)validationUpdate=now;
          if(validation!==null){if(validation<this.best-1e-6){this.best=validation;this.stale=0;}else this.stale++;}
          if(Number.isFinite(accuracy))this.lastAccuracy=point;
          this.history.push(point);
          if(onUpdate)await onUpdate(point,weights??await this.trainer.snapshot(),await this.trainer.memory());
          if(reachedGoal())return 'Цель по точности достигнута';
          if(logValidation&&!this.controller.trial&&this.config.patience&&this.stale>=this.config.patience)return 'Early stopping';
        }
        await yieldUI();
      }
      return this.active?(this.step>=limit?'Цель по шагам достигнута':'Лимит времени'):'Пауза';
    }finally{
      this.active=false;
      try{if(correction&&this.controller.trial)await this.checkCorrection(correction,onCorrection,{final:true});}
      finally{this.finishTrial();}
    }
  }
  async checkpoint(){return {step:this.step,seconds:this.seconds,history:this.history,best:this.best,stale:this.stale,validationConfig:this.validationConfig,weights:await this.trainer.snapshot(),optimizer:await this.trainer.checkpoint()};}
  dispose(){this.finishTrial();this.trainer.dispose();this.worker.close();}
}
