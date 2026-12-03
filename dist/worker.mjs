import {train} from './model.mjs';
onmessage=({data})=>{
  try{const res=train(data.rows,{...data.options,onProgress:value=>postMessage({value})});postMessage({res},[res.model.w.buffer]);}
  catch(e){postMessage({error:e.message});}
};
