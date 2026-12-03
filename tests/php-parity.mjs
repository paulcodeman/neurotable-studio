import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {pack,predict,train} from '../dist/model.mjs';

const rows = [
 ['Чехол для iPhone 15','аксессуары'],['ЗАЩИТНЫЙ ЧЕХОЛ Galaxy','аксессуары'],
 ['Кабель USB‑C 2 м','кабели'],['USB-C кабель для зарядки','кабели'],
 ['Смартфон Google Pixel','смартфоны'],['Смартфон Apple iPhone','смартфоны'],
 ['Ёлка искусственная','декор'],['Елка зелёная на новый год','декор'],
 ['Τηλέφωνος Samsung','смартфоны'],['ΟΔΥΣΣΕΎΣ','декор'],['İSTANBUL İzmir','декор'],
 ['商品 保護套','аксессуары'],['スマートフォン １２８','смартфоны'],
 ['𐐀𐐁𐐂 Cable','кабели'],['a'.repeat(79)+'𐐀xyz','кабели']
];
const samples = [
 'Чехол для iPhone 15','чехол для Samsung','Кабель USB-C','Смартфон Pixel 9',
 'ЁЛКА', 'Елка', 'İSTANBUL İzmir', 'ΟΔΥΣΣΕΎΣ','Τηλέφωνος Samsung','ΟΣ ΟΣΑ',
 '商品 保護套 １２','スマートフォン １２８','𐐀𐐁𐐂 Cable','a'.repeat(79)+'𐐀zzz',
 'Ａｐｐｌｅ iPhone １５','BÉZIER Be\u0301zier','\uFEFFUSB‑C 💡','!? 💡','','\n',
 'iPhone galaxy '.repeat(105), 'σ Σ ς'
];
const {model}=train(rows,{holdout:0,epochs:27});
const threshold=.65, raw=pack(model);
function run(model){
 return spawnSync(process.env.PHP_BIN||'php',[fileURLToPath(new URL('./php_predict.php',import.meta.url))],{
  input:JSON.stringify({model,texts:samples,threshold}),encoding:'utf8'
 });
}
const r=run(raw);
assert.equal(r.status,0,r.error?.message??r.stderr);
const php=JSON.parse(r.stdout);
for(const [i,s] of samples.entries()){
 const js=predict(model,s).slice(0,3), actual=php[i];
 assert.deepEqual(actual.top.map(v=>v.label),js.map(v=>v.label),s);
 assert.equal(actual.category,js[0]?.label??null,s);
 assert.equal(actual.needs_review,!js.length||js[0].score<threshold,s);
 for(const [j,v] of js.entries())assert.ok(Math.abs(actual.top[j].score-v.score)<1e-10,s);
}
assert.notEqual(run('{}').status,0);
const bad=JSON.parse(raw); bad.weights='AA=='; assert.notEqual(run(JSON.stringify(bad)).status,0);
console.log('PHP / JavaScript parity verified for '+samples.length+' cases and invalid-model rejection.');
