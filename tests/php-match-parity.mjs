import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fit,describe,decision} from '../dist/match/model.mjs';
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
