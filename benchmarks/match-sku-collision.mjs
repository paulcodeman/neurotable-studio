import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseCSV} from '../dist/model.mjs';
import {describe,decision,fit,matchCatalogs} from '../dist/match/model.mjs';

// Read the actual browser demo CSV without duplicating its training examples.
const fields=new Map();
globalThis.document={getElementById(id){
  if(!fields.has(id))fields.set(id,{});
  return fields.get(id);
}};
try{await import('../dist/match/app.mjs');}finally{delete globalThis.document;}
const {rows}=parseCSV(fields.get('pairs').value);
const {model}=fit(rows.map(([left,right,same,leftSku,rightSku,group])=>({left,right,same:+same,leftSku,rightSku,group})));
const query={title:'Смартфон Nova R20 128 ГБ',sku:'AB-12'};
const phone={title:'Nova R20 128 ГБ телефон',sku:'AB-12'};
const caseCollision={title:'Чехол для Nova R20 128 ГБ',sku:'A-B12'};
const caseDistinct={...caseCollision,sku:'AB-13'};
const compare=(a,b)=>decision(model,describe(a.title,a.sku),describe(b.title,b.sku));
const either=await matchCatalogs(model,[query],[phone,caseCollision]);
const justCase=await matchCatalogs(model,[query],[caseCollision]);
const noCollision=await matchCatalogs(model,[query],[caseDistinct]);
const pairs=[phone,caseCollision,caseDistinct].map(b=>[query.title,b.title,query.sku,b.sku]);
const scores=[phone,caseCollision,caseDistinct].map(b=>compare(query,b));
let phpParity=null;
if(process.env.PHP_BIN){
  const job=spawnSync(process.env.PHP_BIN,[fileURLToPath(new URL('../tests/php_match.php',import.meta.url))],{
    input:JSON.stringify({model:JSON.stringify(model),pairs}),encoding:'utf8'
  });
  assert.equal(job.status,0,job.error?.message??job.stderr);
  for(const [i,p] of JSON.parse(job.stdout).entries()){
    assert.equal(p.status,scores[i].status);
    assert.ok(Math.abs(p.score-scores[i].score)<1e-12);
  }
  phpParity=true;
}
const summarize=([r])=>({candidate:r.b.title,status:r.status,score:r.score});
console.log(JSON.stringify({pairs:scores.map(({score,status,evidence})=>({score,status,skuMatch:evidence[7]})),
  both:summarize(either),absent:summarize(justCase),absentDistinctSku:summarize(noCollision),phpParity},null,2));
