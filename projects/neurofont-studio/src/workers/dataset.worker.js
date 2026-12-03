import {dataset} from '../core/DatasetBuilder.js';
import {curveDataset} from '../core/CurveDataset.js';
let data;
self.onmessage=({data:m})=>{
  try{
    if(m.init){data=(m.init[2].geometry==='curve'?curveDataset:dataset)(...m.init);return;}
    const batch=data.batch(m.step,m.size,m.validation,m.sampling);
    self.postMessage({id:m.id,batch},Object.values(batch).map(a=>a.buffer));
  } catch(error){self.postMessage({id:m.id,error:error.message});}
};
