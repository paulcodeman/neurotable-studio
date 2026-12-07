import test from 'node:test';
import assert from 'node:assert/strict';
import { pack, parseCSV } from '../dist/model.mjs';

test('batch export keeps the model, text column and threshold from file selection', async t=>{
  const originalDocument=globalThis.document, originalOption=globalThis.Option;
  const nodes=new Map();
  const element=()=>({value:'',classList:{toggle(){},remove(){}},
    replaceChildren(){}, append(){}, addEventListener(){}, setAttribute(){}});
  const get=id=>{
    if(!nodes.has(id))nodes.set(id,element());
    return nodes.get(id);
  };
  globalThis.document={getElementById:get,createElement:()=>({...element(),click(){}})};
  globalThis.Option=function(){};
  t.after(()=>{globalThis.document=originalDocument;globalThis.Option=originalOption;});
  let blob;
  const create=t.mock.method(URL,'createObjectURL',value=>{blob=value;return 'blob:batch-test';});
  t.mock.method(URL,'revokeObjectURL',()=>{});
  const timer=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...a)=>timer(fn,ms===1000?0:ms,...a));
  await import('../dist/app.mjs');

  const load=(label)=>get('import').onchange({target:{files:[{size:100,text:async()=>pack({
    d:1,labels:[label,label+'-other'],scale:[1,1],bias:[1,0],w:new Int8Array(2)
  })}]}});
  await load('original');
  get('textCol').value='title';
  get('threshold').value='90';
  let finishRead;
  const mockFile={size:5000,text:()=>new Promise(resolve=>{finishRead=resolve;})};
  const run=get('batch').onchange({target:{files:[mockFile]}});
  await load('later');
  get('textCol').value='missing';
  get('threshold').value='55';
  finishRead('id,title\n'+Array.from({length:300},(_,i)=>'order-'+i+',product '+i).join('\n'));
  await run;
  assert.equal(create.mock.callCount(),1);
  const {header,rows}=parseCSV(await blob.text());
  assert.deepEqual(header,['id','title','nt_category','nt_score','nt_review']);
  assert.equal(rows.length,300);
  for(const row of rows)assert.deepEqual(row.slice(-3),['original','0.7311','yes']);
});
