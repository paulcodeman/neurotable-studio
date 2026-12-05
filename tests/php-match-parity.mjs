import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fit,describe,decision,matchCatalogs} from '../dist/match/model.mjs';
import {fileURLToPath} from 'node:url';
import {rows} from './match-fixtures.mjs';
const m=fit(rows).model;
const pairs=[
 ['Телефон Acme X20 128 ГБ','Acme X20 128 ГБ телефон'],
 ['Acme X20 128 ГБ','Acme X20 256 ГБ'],
 ['Ёлка ２ м','елка 2 м','Ё‑7800','Е7800'],
 ['ТЕЛЕВИЗОР 55','ＴＶ ５５','т-88','Т88'],
 ['商品 保護套 １２','保護套 商品 12'],
 ['ΟΔΥΣΣΕΎΣ','οδυσσεύς'],
 ['İstanbul','istanbul'],
 ['𐐀𐐁 Cable 3','𐐨𐐩 cable 3'],
 ['',''],
 ['USB‑C 💡','usb c'],
 ['A'.repeat(999)+'𐐀xyz','a'.repeat(999)],
];
const r=spawnSync(process.env.PHP_BIN||'php',[fileURLToPath(new URL('./php_match.php',import.meta.url))],{
 input:JSON.stringify({model:JSON.stringify(m),pairs}),encoding:'utf8'
});
assert.equal(r.status,0,r.error?.message??r.stderr);
const php=JSON.parse(r.stdout);
for(const [i,[a,b,as,bs]] of pairs.entries()){
 const js=decision(m,describe(a,as),describe(b,bs)), got=php[i];
 assert.equal(got.status,js.status,a);
 got.evidence.forEach((v,j)=>assert.ok(Math.abs(v-js.evidence[j])<1e-12,a));
 if(js.score!==null)assert.ok(Math.abs(got.score-js.score)<1e-12,a);else assert.equal(got.score,null);
}
console.log('NeuroMatch PHP / JavaScript parity verified for '+pairs.length+' pairs.');

const el = new Map();
globalThis.document = {getElementById(id) {
  if (!el.has(id)) el.set(id, {});
  return el.get(id);
}};
try {
  await import('../dist/match/app.mjs');
} finally {
  delete globalThis.document;
}
const {parseCSV} = await import('../dist/model.mjs');
const demo = fit(parseCSV(el.get('pairs').value).rows.map(([left,right,same,leftSku,rightSku,group]) =>
  ({left,right,same:Number(same),leftSku,rightSku,group}))).model;
const title = 'Смартфон Acme X20 128 ГБ';
const left = [{id:'0001',title,sku:'AB-12'}, {id:'blank-left',title:'...'}];
const phone = {id:'0002',title,sku:'AB-12'};
const phoneCase = {id:'0003',title:'Чехол Acme X20 128 ГБ',sku:'A-B12'};
const blank = {id:'blank-right',title:''};
const mixed = [
  [left,[phone,phoneCase]],
  [left,[phoneCase,phone]],
  [left,[phone]],
  [left,[phoneCase]],
  [left,[{...phone,id:'first-tie'},phone,blank]],
  [left,[blank]],
  [[{id:'0001',title:'Ёлка ２ м'},{id:'1',title:'ΟΔΥΣΣΕΎΣ'}],
   [{id:'k',title:'елка 2 м'},{id:'g',title:'οδυσσεύς'}],.7],
];
const invalid = [[[],[phone]], [left,[]], [left,[phone,phone]],
 [left,[{id:'missing-title'}]], [left,[phone],.4],
 [left,Array.from({length:251},(_,i) => ({...phone,id:String(i)}))]];
const run = spawnSync(process.env.PHP_BIN||'php',[fileURLToPath(new URL('./php_match.php',import.meta.url))],{
 input:JSON.stringify({model:JSON.stringify(demo),catalogs:[...mixed,...invalid]}),encoding:'utf8',
});
assert.equal(run.status,0,run.error?.message??run.stderr);
const catalogs = JSON.parse(run.stdout);
for (const [i,[a,b,t]] of mixed.entries()) {
  const js = await matchCatalogs(demo,a,b,t);
  assert.equal(catalogs[i].length,js.length);
  for (const [j,r] of js.entries()) {
    const row = catalogs[i][j];
    assert.equal(row.left_id,r.a.id);
    assert.equal(row.right_id,r.b?.id??null);
    assert.equal(row.status,r.status);
    if (r.score===null) assert.equal(row.score,null);
    else assert.ok(Math.abs(row.score-r.score)<1e-12);
  }
}
assert.equal(catalogs[0][0].status,'review');
assert.equal(catalogs[2][0].status,'match');
assert.equal(catalogs[3][0].status,'match');
assert.equal(catalogs[4][0].right_id,'first-tie');
assert.equal(catalogs[4][0].status,'review');
assert.ok(catalogs.slice(mixed.length).every(x=>typeof x.invalid==='string'));
console.log('NeuroMatch PHP / JavaScript catalog parity verified for '+mixed.length+' pools and '+invalid.length+' invalid inputs.');
