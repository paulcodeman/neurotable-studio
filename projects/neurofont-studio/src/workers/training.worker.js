import {Trainer,chooseBackend} from '../core/Trainer.js';
let trainer;
self.onmessage=async ({data:{id,method,args}})=>{
  try{
    let result;
    if(method==='init'){await chooseBackend('cpu');trainer=new Trainer(...args);}
    else result=await trainer[method](...args);
    self.postMessage({id,result});
  }catch(error){self.postMessage({id,error:error.message});}
};
