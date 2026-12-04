import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCSV} from '../dist/model.mjs';
import {reviewCSV} from '../dist/match/report.mjs';

test('review CSV retains raw SKUs, positions, leading zeros and empty candidate cells',()=>{
  const text=reviewCSV([
    {a:{id:'00017',title:'Кружка, «белая»',sku:'00-AB12'},
     b:{id:'00123',title:'Кружка "Классик"\nбелая',sku:'00004'},score:.875,status:'match'},
    {a:{id:'2',title:'Другой товар',sku:'00002'},b:null,score:null,status:'review'},
  ]);
  assert.equal(text.charCodeAt(0),0xfeff);
  assert.deepEqual(parseCSV(text),{
    header:['left_id','left_title','right_id','right_title','score','status','left_sku','right_sku'],
    rows:[['00017','Кружка, «белая»','00123','Кружка "Классик"\nбелая','0.87500','match','00-AB12','00004'],
      ['2','Другой товар','','','','review','00002','']],
  });
});

test('spreadsheet formula escaping covers both new SKU columns',()=>{
  const {rows}=parseCSV(reviewCSV([{a:{id:'  +3',title:'чай',sku:'=1+1'},
    b:{id:'B2',title:'  @x',sku:'\t-5'},score:0,status:'different'}]));
  assert.deepEqual(rows,[["'  +3",'чай','B2',"'  @x",'0.00000','different',"'=1+1","'\t-5"]]);
});
