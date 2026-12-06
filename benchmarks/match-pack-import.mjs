import assert from 'node:assert/strict';
import { parseCSV } from '../dist/model.mjs';
import { describe, decision } from '../dist/match/model.mjs';

// Synthetic column layouts, not vendor exports or a YML parser.
const left = 'Номер;Название;Артикул;Упаковка;Упаковок за продажу;Штук в упаковке;Единица;Штрихкод товара;Штрихкод упаковки\n'
  + '001;Вода Святой Источник 0.5 литра, без газа, пэт, 12 шт. в уп.;00123;спайка;12;1;шт;4603934000786;\n'
  + '002;Капсулы 120 шт;00022;банка;2;60;шт;;';
const right = 'offer_id;title;shop-sku;package;packages;units_per_package;unit;item_barcode;pack_barcode;count;box-count\n'
  + '0001;Вода негазированная питьевая СВЯТОЙ ИСТОЧНИК 0,5 л;00123;бутылка;1;1;шт;4603934000786;;12;1\n'
  + '0002;Вода питьевая негазированная минеральная 500мл пл/бут х12шт/кор Святой источник (КОР)(КОД 76420) (+18°С);00002;спайка;12;1;шт;;4603934001189;5;1\n'
  + '0003;Вода Святой Источник 0.5 л;00003;;;;;4603934000786;;12;1\n'
  + '0004;Капсулы 120 шт;00004;банка;1;120;шт;;;;1';
const keys = ['id','title','supplierSku','packageName','packages','units','unit','itemBarcode','packBarcode'];
const keysA = ['Номер','Название','Артикул','Упаковка','Упаковок за продажу','Штук в упаковке','Единица','Штрихкод товара','Штрихкод упаковки'];
const keysB = ['offer_id','title','shop-sku','package','packages','units_per_package','unit','item_barcode','pack_barcode'];
const csvCell = value => {
  const s = String(value ?? '');
  return '"' + (/^[\t\r\n]|^\s*[=+\-@]/.test(s) ? "'" + s : s).replaceAll('"','""') + '"';
};
const csv = rows => rows.map(row=>row.map(csvCell).join(',')).join('\r\n');
function readMapped(raw,columns) {
  const {header,rows} = parseCSV(raw);
  assert.equal(new Set(header).size,header.length);
  const index = columns.map(col=>header.indexOf(col));
  assert.ok(index.every(n=>n>=0),'Explicit mapping requires every mapped column');
  return rows.map(row=>Object.fromEntries(keys.map((name,i)=>[name,row[index[i]]])));
}
const a = readMapped(left,keysA), b = readMapped(right,keysB);
assert.equal(a[0].id,'001');
assert.equal(b[0].id,'0001');
assert.equal(a[0].supplierSku,b[0].supplierSku);
assert.equal(b[0].supplierSku,'00123');
assert.equal(b[0].itemBarcode,'4603934000786');
assert.equal(b[1].packBarcode,'4603934001189');
assert.equal(b[2].packages,'');
assert.equal(b[2].units,'');
assert.deepEqual(readMapped(right.replace(';12;1\n',';99;5\n'),keysB),b);

// Invoke the real app handlers; stub only DOM, file selection and download capture.
const elements=new Map(), stub=()=>({value:'',classList:{toggle(){}},append(){},replaceChildren(){}});
globalThis.document={
  getElementById(id){if(!elements.has(id))elements.set(id,stub());return elements.get(id);},
  createElement(){return {...stub(),click(){}};},
};
let download;
const savedURL=URL.createObjectURL, savedRevoke=URL.revokeObjectURL;
URL.createObjectURL=blob=>{download=blob;return 'blob:benchmark';};
URL.revokeObjectURL=()=>{};
const upload=(id,input)=>elements.get(id).onchange({target:{files:[{size:Buffer.byteLength(input),text:async()=>input}]}});
async function baseline(withSku) {
  const head=['id','title','sku','item_barcode','pack_barcode','packages','units_per_package'];
  const row=(r,sku)=>[r.id,r.title,withSku?sku:'',r.itemBarcode,r.packBarcode,r.packages,r.units];
  await upload('catalogA',csv([head,row(a[0],a[0].itemBarcode)]));
  await upload('catalogB',csv([head,row(b[0],b[0].itemBarcode),row(b[1],b[1].packBarcode)]));
  download=undefined;
  await elements.get('batch').onclick();
  elements.get('exportCsv').onclick();
  const {header,rows}=parseCSV(await download.text());
  return Object.fromEntries(header.map((h,i)=>[h,rows[0][i]]));
}
let model,oldWithSku,oldWithoutSku;
try {
  await import('../dist/match/app.mjs');
  elements.get('threshold').value='80';
  await elements.get('train').onclick();
  elements.get('export').onclick();
  model=JSON.parse(await download.text());
  oldWithSku=await baseline(true);
  oldWithoutSku=await baseline(false);
} finally {
  delete globalThis.document;
  URL.createObjectURL=savedURL;
  URL.revokeObjectURL=savedRevoke;
}
assert.equal(oldWithSku.right_id,'0001');
assert.equal(oldWithSku.status,'match');
assert.ok(Math.abs(+oldWithSku.score-.90195)<1e-8);
assert.equal(oldWithoutSku.right_id,'0001');
assert.equal(oldWithoutSku.status,'review');
assert.ok(Math.abs(+oldWithoutSku.score-.45974)<1e-8);
assert.ok(!('packages' in oldWithSku) && !('item_barcode' in oldWithSku));

// Pair review sketch, not a production adapter or replacement for catalog ranking.
// Keep level-specific codes and local SKU in the export, not the score.
function shape(row) {
  const ns=[row.packages,row.units].map(s=>/^[1-9]\d*$/.test(s)?Number(s):NaN);
  return row.unit && ns.every(Number.isSafeInteger) ? [...ns,row.unit] : null;
}
function comparePair(l,r) {
  const x=shape(l),y=shape(r);
  const packaging=!x || !y || x[2]!==y[2] ? 'unknown'
    : x[0]===y[0] && x[1]===y[1] ? 'equal-counts' : 'different-counts';
  const base=decision(model,describe(l.title),describe(r.title),.8);
  const status=packaging==='different-counts'?'different':packaging==='unknown'?'review':base.status;
  return {packaging,score:base.score,status};
}
const pairs=[[a[0],b[0]],[a[0],b[1]],[a[0],b[2]],[a[1],b[3]]];
const checks=pairs.map(([l,r])=>comparePair(l,r));
assert.deepEqual(checks.map(c=>c.packaging),['different-counts','equal-counts','unknown','different-counts']);
assert.deepEqual(shape(b[0]),[1,1,'шт']);
assert.deepEqual(shape(b[1]),[12,1,'шт']);
assert.equal(shape(b[2]),null);
assert.equal(checks[2].status,'review');
assert.equal(checks[3].status,'different');
assert.notEqual(checks[1].status,'match'); // Equal shape is not proof of identity.
assert.equal(shape({...b[1],packages:'0'}),null);
assert.equal(shape({...b[1],packages:'1.2'}),null);
assert.equal(comparePair(a[0],{...b[1],unit:'кг'}).packaging,'unknown');
const unrelated=['Кабель USB-C 2 м','Тарелка фарфоровая 24 см'];
const titleOnly=decision(model,...unrelated.map(t=>describe(t)));
const sharedLocalSku=decision(model,...unrelated.map(t=>describe(t,'00123')));
assert.equal(titleOnly.status,'different');
assert.equal(sharedLocalSku.status,'review');


const headers=[...keys.map(k=>'left_'+k),...keys.map(k=>'right_'+k),'packaging','score','status'];
const report=parseCSV(csv([headers,...pairs.map(([l,r],i)=>[
  ...keys.map(k=>l[k]),...keys.map(k=>r[k]),...Object.values(checks[i]),
])]));
assert.deepEqual(report.header,headers);
for (const [i,[l,r]] of pairs.entries()) {
  assert.deepEqual(report.rows[i].slice(0,keys.length*2),[...keys.map(k=>l[k]),...keys.map(k=>r[k])]);
}
console.log(JSON.stringify({oldWithSku,oldWithoutSku,checks,sharedLocalSku:{titleOnly,withSku:sharedLocalSku},reviewRows:report.rows.length},null,2));
