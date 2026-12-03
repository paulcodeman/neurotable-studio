import test from 'node:test';
import assert from 'node:assert/strict';
import {fit,describe,decision,unpack,matchCatalogs} from '../dist/match/model.mjs';
import {rows} from './match-fixtures.mjs';

test('fits on independent groups, round-trips the model and learns better than exact SKU baseline on fixture',()=>{
 const r=fit(rows), saved=unpack(JSON.stringify(r.model));
 assert.equal(r.holdout,8);
 assert.ok(r.metrics.accuracy>r.metrics.skuAccuracy);
 const q=(a,b)=>decision(saved,describe(a),describe(b));
 assert.ok(q('Телефон Z30 128 ГБ','Z30 128 ГБ смартфон').score>q('Телефон Z30 128 ГБ','Z30 256 ГБ смартфон').score);
 assert.equal(q('','phone').status,'review');
 assert.equal(fit([...rows,{...rows[0],left:'Новая строка',group:'leak'}]).holdout,0);
 assert.throws(()=>fit([...rows,{...rows[0],same:0}]),/метки/);
 assert.throws(()=>unpack('{"format":"wrong"}'));
});
test('catalog ranks best and routes close ties to review',async()=>{
 const {model}=fit(rows),a=[{id:'a',title:'Телефон Z30 128 ГБ'}],b=[{id:'wrong',title:'Z30 256 ГБ смартфон'},{id:'correct',title:'Z30 128 ГБ смартфон'}];
 const [one]=await matchCatalogs(model,a,b,.55);assert.equal(one.b.id,'correct');
 const [tie]=await matchCatalogs(model,a,[b[1],{...b[1],id:'copy'}],.55);
 assert.equal(tie.status,'review');
});
