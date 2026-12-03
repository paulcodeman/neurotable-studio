import assert from 'node:assert/strict';
import test from 'node:test';
import {parseCSV,train,predict,pack,unpack} from './dist/model.mjs';
const examples=['смартфон Redmi','смартфон Samsung','смартфон Pixel','смартфон iPhone'].map(x=>[x,'смартфоны']).concat(['чехол Redmi','чехол Samsung','чехол Pixel','чехол iPhone'].map(x=>[x,'чехлы']));
test('CSV separators, quotes, BOM, newlines and invalid row',()=>{
 assert.deepEqual(parseCSV('\uFEFFtitle;label\r\n"Phone; mini";x\n"two\nlines";y').rows,[['Phone; mini','x'],['two\nlines','y']]);
 assert.equal(parseCSV('x,y\n"a""b",v').rows[0][0],'a"b');
 assert.throws(()=>parseCSV('x,y\nx'),/колонок/);
});
test('learns held out pattern, deduplicates, validates and reopens quantized weights',()=>{
 const {model,metrics}=train([...examples,examples[0]],{epochs:30});
 assert.equal(metrics.skipped,1);assert.equal(metrics.validation,2);
 assert.equal(predict(model,'чехол OnePlus')[0].label,'чехлы');
 assert.equal(predict(model,'Смартфон OnePlus')[0].label,'смартфоны');
 assert.deepEqual(predict(model,'Смартфон OnePlus'),predict(unpack(pack(model)),'Смартфон OnePlus'));
 assert.throws(()=>unpack('{}'));assert.throws(()=>train([...examples,[examples[0][0],'другое']]),/разные категории/);
});
