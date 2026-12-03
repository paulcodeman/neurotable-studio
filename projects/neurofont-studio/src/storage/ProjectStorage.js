function open(){return new Promise((resolve,reject)=>{const r=indexedDB.open('neurofont-studio',1);r.onupgradeneeded=()=>r.result.createObjectStore('projects',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function execute(mode,action){const db=await open();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('projects',mode), request=action(tx.objectStore('projects'));tx.oncomplete=()=>resolve(request.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}finally{db.close();}}
export const saveProject=project=>execute('readwrite',store=>store.put(project));
export const listProjects=()=>execute('readonly',store=>store.getAllKeys());
export const loadProject=id=>execute('readonly',store=>store.get(id));
export const deleteProject=id=>execute('readwrite',store=>store.delete(id));
