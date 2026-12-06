import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseCSV } from '../dist/model.mjs';
import { decision, describe, fit, matchCatalogs } from '../dist/match/model.mjs';

const fields=new Map();
globalThis.document={getElementById(id){
  if(!fields.has(id))fields.set(id,{});
  return fields.get(id);
}};
try{await import('../dist/match/app.mjs');}finally{delete globalThis.document;}
const {model}=fit(parseCSV(fields.get('pairs').value).rows.map(
  ([left,right,same,leftSku,rightSku,group])=>({left,right,same:+same,leftSku,rightSku,group})));

const item='4603934000786', padded='0'+item, alias='5901234123457';
const carton='14603934000783', restricted='2001234567893';
const bad='4603934000785', eight='96385074';
const A='Вода Святой Источник негазированная 500 мл';
const B='Святой Источник питьевая вода негазированная 0,5 л';
const wrong='Вода Святой Источник негазированная 1500 мл';

const quote=s=>'"'+String(s).replaceAll('"','""')+'"';
const csv=rows=>rows.map(row=>row.map(quote).join(',')).join('\r\n');
const columns=['id','title','sellable_level','source','manufacturer_codes','supplier_codes','format'];
const raw=csv([columns,
  ['0001',A,'item','supplier-a',item+', '+alias,restricted,''],
  ['0002',B,'item','supplier-b',padded,restricted,''],
  ['0003',B,'carton','supplier-b',carton,'',''],
  ['0004',wrong,'item','supplier-b','',restricted,''],
  ['0005',B,'item','supplier-b',bad,'',''],
  ['0006',B,'item','supplier-b',eight,'',''],
]);
const parsed=parseCSV(raw);
assert.deepEqual(parsed.header,columns);
const [a,b,pack,w,invalid,unknownFormat]=parsed.rows.map(row=>
  Object.fromEntries(columns.map((name,i)=>[name,row[i]])));
assert.equal(a.id,'0001');
assert.equal(a.manufacturer_codes,item+', '+alias);
assert.equal(b.manufacturer_codes,padded);

// Diagnostic only: a field must be confirmed as manufacturer-assigned for
// the listed sellable level before comparison; merely passing checksum is not enough.
function validCheckDigit(code){
  if(!/^(?:\d{8}|\d{12,14})$/.test(code))return false;
  const sum=[...code.slice(0,-1)].reverse().reduce((n,d,i)=>n+Number(d)*(i%2?1:3),0);
  return (10-sum%10)%10===Number(code.at(-1));
}
function manufacturer(row){
  const accepted=new Set(), rejected=[];
  for(const entry of row.manufacturer_codes.split(',')){
    const code=entry.trim();
    if(!code)continue;
    const canonical=code.padStart(14,'0');
    // Conservative rule for this fixture, not an exhaustive GS1 prefix registry.
    if(!validCheckDigit(code)||/^02\d{12}$/.test(canonical)||
      (code.length===8 && row.format!=='GTIN-8')){
      rejected.push(code);
      continue;
    }
    accepted.add(canonical);
  }
  return {accepted,rejected};
}
function evidence(left,right){
  if(!left.sellable_level||!right.sellable_level)return {state:'unknown level',overlap:[]};
  if(left.sellable_level!==right.sellable_level)return {state:'different levels',overlap:[]};
  const lhs=manufacturer(left).accepted, rhs=manufacturer(right).accepted;
  const overlap=[...lhs].filter(code=>rhs.has(code)).sort();
  return {state:overlap.length?'shared candidate evidence':'no shared confirmed code',overlap};
}
assert.equal(validCheckDigit(restricted),true);
assert.equal(validCheckDigit(eight),true);
assert.deepEqual(manufacturer({...b,manufacturer_codes:restricted}).rejected,[restricted]);
assert.deepEqual(manufacturer(invalid).rejected,[bad]);
assert.deepEqual(manufacturer(unknownFormat).rejected,[eight]);
assert.deepEqual([...manufacturer({...unknownFormat,format:'GTIN-8'}).accepted],[eight.padStart(14,'0')]);
assert.deepEqual(manufacturer({...unknownFormat,format:'UPC-E'}).rejected,[eight]);
assert.deepEqual(evidence(a,b).overlap,[padded]);
assert.deepEqual(evidence(a,{...b,manufacturer_codes:alias+','+padded}).overlap,[padded,alias.padStart(14,'0')]);
assert.deepEqual(evidence({...a,manufacturer_codes:alias+','+item+','+item},b).overlap,[padded]);
assert.deepEqual(evidence(a,pack),{state:'different levels',overlap:[]});
assert.equal(validCheckDigit(carton),true);
assert.deepEqual(evidence(a,{...pack,sellable_level:'item'}).overlap,[]);
assert.deepEqual(evidence(a,{...pack,sellable_level:'',manufacturer_codes:item}).overlap,[]);
assert.deepEqual(evidence(a,w).overlap,[]); // Shared supplier-local value is not a shared manufacturer code.
assert.deepEqual(evidence(a,invalid).overlap,[]);

const pairs={
  literal:[A,B,item,item],
  listVsSingle:[A,B,a.manufacturer_codes,item],
  reversedList:[A,B,a.manufacturer_codes,alias+','+item],
  paddedVsSingle:[A,B,padded,item],
  noCode:[A,B,'',''],
  wrongWithLocal:[A,wrong,restricted,restricted],
  wrongWithoutLocal:[A,wrong,'',''],
};
const scores=Object.fromEntries(Object.entries(pairs).map(([name,[lt,rt,ls,rs]])=>
  [name,decision(model,describe(lt,ls),describe(rt,rs))]));
for(const name of ['listVsSingle','reversedList','paddedVsSingle']){
  assert.deepEqual(scores[name],scores.noCode);
  assert.equal(scores[name].status,'different');
}
assert.equal(scores.literal.status,'review');
assert.equal(scores.literal.evidence[7],1);
assert.equal(scores.wrongWithLocal.status,'review');
assert.equal(scores.wrongWithoutLocal.status,'different');
const [titleOnly]=await matchCatalogs(model,[a],[b,w]);
assert.equal(titleOnly.b.id,w.id);
assert.equal(titleOnly.status,'different'); // Dropping local codes does not fix ranking by itself.

const reviewPairs=[[a,b],[a,pack],[a,w],[a,invalid],[a,unknownFormat]];
const reviewColumns=[...columns.map(k=>'left_'+k),...columns.map(k=>'right_'+k),'code_evidence','code_overlap'];
const records=reviewPairs.map(([l,r])=>{
  const e=evidence(l,r);
  return [...columns.map(k=>l[k]),...columns.map(k=>r[k]),e.state,e.overlap.join(',')];
});
const review=parseCSV(csv([reviewColumns,...records]));
assert.deepEqual(review.header,reviewColumns);
assert.deepEqual(review.rows,records); // Commas, raw levels, IDs, leading zeros and provenance survive parsing.

if(process.argv.includes('--php')){
  const result=spawnSync(process.env.PHP_BIN||'php',
    [fileURLToPath(new URL('../tests/php_match.php',import.meta.url))],
    {input:JSON.stringify({model:JSON.stringify(model),pairs:Object.values(pairs)}),encoding:'utf8'});
  assert.equal(result.status,0,result.stderr||String(result.error||''));
  const php=JSON.parse(result.stdout);
  assert.equal(php.length,Object.keys(scores).length);
  Object.values(scores).forEach((js,i)=>{
    assert.deepEqual(php[i].evidence,js.evidence);
    assert.equal(php[i].status,js.status);
    assert.ok(Math.abs(php[i].score-js.score)<1e-10);
  });
}
console.log(JSON.stringify({scores,sharedManufacturerCode:evidence(a,b).overlap,
  titleOnlyTop:titleOnly.b.id,reviewRows:review.rows.length,phpParity:process.argv.includes('--php')},null,2));
