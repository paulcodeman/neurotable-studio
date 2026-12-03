export class WorkerClient {
  constructor(worker){this.worker=worker;this.id=0;this.pending=new Map();worker.onmessage=({data:m})=>{const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);if(m.error)p.reject(Error(m.error));else p.resolve(m.batch??m.result);};worker.onerror=e=>this.close(Error(e.message||'Ошибка Web Worker'));}
  send(message){if(this.closed)return Promise.reject(this.closed);const id=++this.id;return new Promise((resolve,reject)=>{this.pending.set(id,{resolve,reject});this.worker.postMessage({...message,id});});}
  close(error=Error('Web Worker остановлен')){this.closed=error;this.worker.terminate();for(const p of this.pending.values())p.reject(error);this.pending.clear();}
}
