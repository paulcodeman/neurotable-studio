import assert from 'node:assert/strict';
import { parseCSV } from '../dist/model.mjs';
import { decision, describe, fit, matchCatalogs, vector } from '../dist/match/model.mjs';

const elements = new Map();
globalThis.document = { getElementById(id) {
  if (!elements.has(id)) elements.set(id, {});
  return elements.get(id);
}};
try {
  // The actual demo's init fills the training textarea. No DOM actions are run.
  await import('../dist/match/app.mjs');
} finally {
  delete globalThis.document;
}
const { rows } = parseCSV(elements.get('pairs').value);
const shippedRows = rows.map(([left,right,same,leftSku,rightSku,group]) =>
  ({left,right,same:+same,leftSku,rightSku,group}));
const features = (a,b) => vector(describe(a),describe(b));
const codeAgreement = 2, codeDisagreement = 3, totalNumberDisagreement = 5;

assert.equal(shippedRows.length,32);
assert.equal(shippedRows.filter(r => r.same === 0).length,16);
assert.ok(shippedRows.every(r => {
  const x = features(r.left,r.right);
  return x[codeAgreement] > 0 && x[codeDisagreement] === 0;
}));

const shipped = fit(shippedRows);
assert.equal(shipped.training,24);
assert.equal(shipped.holdout,8);
assert.equal(shipped.model.weights[codeDisagreement],0);
const core = shippedRows.filter(r => !['family-1','family-2'].includes(r.group))
  .map(({group,...r}) => r);
assert.deepEqual(fit(core).model,shipped.model,'training split must reproduce the published weights');

const additions = [
  ['Утюг Cedar A14','Утюг Cedar A15','Cedar утюг A14'],
  ['Миксер Spruce D51','Миксер Spruce D52','Spruce D51 кухонный миксер'],
  ['Коврик Рысь E21 60 см','Коврик Рысь E22 60 см','Рысь E21 коврик 60 см'],
  ['Фонарь Тайга B31 300 лм','Фонарь Тайга B31 500 лм','Тайга B31 фонарик 300 лм'],
  ['Гайка Spire H11 10 мм 1 шт','Гайка Spire H11 12 мм 1 шт','Spire H11 гайка 10 мм 1 шт'],
  ['Плед Amber F44 100x120 см синий','Плед Amber F44 100x120 см зелёный','Amber F44 плед синий 100x120 см'],
  ['Мышь Wren X12 левая','Мышь Wren X12 правая','Wren X12 мышь левая'],
  ['Папки Sea 10 шт набор 3 уп','Папки Sea 10 шт набор 4 уп','Sea папки 10 шт 3 упаковки'],
].flatMap(([left,different,same]) => [{left,right:different,same:0},{left,right:same,same:1}]);
const augmented = fit(core.concat(additions));
assert.equal(augmented.training,40);
assert.ok(augmented.model.weights[codeDisagreement] < 0);
const pavo = ['Принтер Pavo X57 Wi-Fi','Принтер Pavo X58 Wi-Fi','Pavo X57 принтер с Wi-Fi'];
const vectorSupply = ['Блок питания Vector X52 12 В 2 А','Блок питания Vector X52 24 В 2 А','Vector X52 адаптер 12 V 2 A'];
assert.equal(features(vectorSupply[0],vectorSupply[1])[totalNumberDisagreement],0,
  'shared current value masks overall number disagreement');

async function ranked(m,[title,different,same]) {
  const [picked] = await matchCatalogs(m,[{id:'query',title}],[
    {id:'different',title:different},{id:'same',title:same},
  ]);
  const score = candidate => decision(m,describe(title),describe(candidate)).score;
  return {top:picked.b.id,status:picked.status,same:score(same),different:score(different)};
}
const result = {};
for (const [name,fixture] of [['printer',pavo],['voltage',vectorSupply]]) {
  const trainingNames = new Set(core.concat(additions).flatMap(r => [r.left,r.right]).map(n => describe(n).name));
  assert.ok(fixture.every(n => !trainingNames.has(describe(n).name)));
  result[name] = {shipped: await ranked(shipped.model,fixture),augmented: await ranked(augmented.model,fixture)};
  assert.equal(result[name].shipped.status,'review');
  assert.equal(result[name].augmented.status,'review');
}
assert.equal(result.printer.shipped.top,'different');
assert.equal(result.printer.augmented.top,'same');
assert.equal(result.voltage.shipped.top,'same');
assert.equal(result.voltage.augmented.top,'different');
console.log(JSON.stringify({codeWeight:{shipped:0,augmented:augmented.model.weights[codeDisagreement]},...result},null,2));
