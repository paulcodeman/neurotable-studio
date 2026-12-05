import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseCSV } from '../dist/model.mjs';
import { decision, describe, fit, matchCatalogs } from '../dist/match/model.mjs';

const fields = new Map();
globalThis.document = { getElementById(id) {
  if (!fields.has(id)) fields.set(id, {});
  return fields.get(id);
}};
try { await import('../dist/match/app.mjs'); } finally { delete globalThis.document; }
const { rows } = parseCSV(fields.get('pairs').value);
const { model } = fit(rows.map(([left,right,same,leftSku,rightSku,group]) =>
  ({left,right,same:+same,leftSku,rightSku,group})));
const query = { id:'vodovoz', title:'Вода Святой Источник 0.5 литра, без газа, пэт, 12 шт. в уп.',
  sku:'4603934000786', count:12 };
const bottle = { id:'samson', title:'Вода негазированная питьевая СВЯТОЙ ИСТОЧНИК 0,5 л',
  sku:'4603934000786', count:1 };
const correctCase = { id:'globalfoods',
  title:'Вода питьевая негазированная минеральная 500мл пл/бут х12шт/кор Святой источник (КОР)(КОД 76420) (+18°С)',
  sku:'4603934001189', count:12 };
const withCode = (row,sku) => ({...row,sku});
const caseCode = withCode(query,correctCase.sku);
// Synthetic controls keep all scoring signals fixed except where noted.
// 6 × 1 L and 12 × 0.5 L both contain 6 L but are not the same retail unit.
const sameTotal = {...query,id:'synthetic-six',title:'Вода Святой Источник 1 л, без газа, пэт, 6 шт. в уп.',count:6};
const confirmedPeer = {...caseCode,id:'synthetic-peer'};
const unknown = {...query,id:'unknown-count',count:null};
const withoutCodes = ([q,pool]) => [withCode(q,''),pool.map(r=>withCode(r,''))];
const mixed = [query,[bottle,correctCase]];
const tests = {
  observed:mixed,
  reversed:[query,[correctCase,bottle]],
  wrongOnly:[query,[bottle]],
  correctOnly:[query,[correctCase]],
  noCodes:withoutCodes(mixed),
  noCodesWrongOnly:withoutCodes([query,[bottle]]),
  verifiedCaseCode:[caseCode,[bottle,correctCase]],
  sameCountAndCode:[caseCode,[confirmedPeer]],
  sameTotalDifferentCount:[query,[sameTotal]],
  unknownCount:[query,[unknown]],
  unknownQueryCount:[{...query,count:null},[bottle]],
  truePeerWithConflict:[caseCode,[{...bottle,sku:caseCode.sku},confirmedPeer]],
  truePeerWithUnknown:[caseCode,[{...confirmedPeer,id:'unknown-peer',count:null},confirmedPeer]],
};

// Benchmark-only guard. Verified counts come from fixture metadata, not title parsing.
// Do not discard unknown rows: they remain competitors in the existing gap calculation.
// No counterpart is assumed when every candidate is incompatible.
async function withPackGuard(left,right) {
  const known = row => Number.isSafeInteger(row.count) && row.count>0;
  const eligible = right.filter(row => !known(left) || !known(row) || left.count===row.count);
  if (!eligible.length) return {b:null,score:null,status:'review'};
  const [best] = await matchCatalogs(model,[left],eligible);
  return best.b && (!known(left) || !known(best.b)) ? {...best,status:'review'} : best;
}
const compact = ({b,score,status}) => ({id:b?.id??null,score,status});
const phpPairs=[],jsPairs=[],results={};
for (const [name,[left,right]] of Object.entries(tests)) {
  const [current] = await matchCatalogs(model,[left],right);
  results[name] = {shipped:compact(current),guarded:compact(await withPackGuard(left,right))};
  for (const candidate of right) {
    phpPairs.push([left.title,candidate.title,left.sku,candidate.sku]);
    jsPairs.push(decision(model,describe(left.title,left.sku),describe(candidate.title,candidate.sku)));
  }
}
for (const name of ['observed','reversed','wrongOnly']) {
  assert.equal(results[name].shipped.id,bottle.id);
  assert.equal(results[name].shipped.status,'match');
  assert.notEqual(results[name].guarded.id,bottle.id);
}
assert.equal(results.correctOnly.shipped.status,'different');
assert.deepEqual(results.correctOnly.guarded,results.correctOnly.shipped);
assert.equal(results.noCodesWrongOnly.shipped.status,'review');
assert.equal(results.noCodesWrongOnly.guarded.id,null);
assert.equal(results.observed.guarded.id,correctCase.id);
assert.equal(results.observed.guarded.status,'different');
assert.equal(results.verifiedCaseCode.guarded.id,correctCase.id);
assert.equal(results.sameCountAndCode.guarded.status,'match');
assert.deepEqual(results.sameCountAndCode.guarded,results.sameCountAndCode.shipped);
assert.equal(results.sameTotalDifferentCount.guarded.id,null);
assert.equal(results.sameTotalDifferentCount.guarded.status,'review');
for (const name of ['unknownCount','unknownQueryCount']) {
  assert.equal(results[name].shipped.status,'match');
  assert.equal(results[name].guarded.id,results[name].shipped.id);
  assert.equal(results[name].guarded.status,'review');
}
assert.equal(results.truePeerWithConflict.guarded.id,confirmedPeer.id);
assert.equal(results.truePeerWithConflict.guarded.status,'match');
assert.equal(results.truePeerWithUnknown.guarded.status,'review');

let phpPairParity = null;
if (process.env.PHP_BIN) {
  const result = spawnSync(process.env.PHP_BIN,[fileURLToPath(new URL('../tests/php_match.php',import.meta.url))], {
    input:JSON.stringify({model:JSON.stringify(model),pairs:phpPairs}),encoding:'utf8',
  });
  assert.equal(result.status,0,result.error?.message ?? result.stderr);
  const actual = JSON.parse(result.stdout);
  assert.equal(actual.length,jsPairs.length);
  for (const [i,pair] of actual.entries()) {
    assert.equal(pair.status,jsPairs[i].status);
    assert.ok(Math.abs(pair.score-jsPairs[i].score)<1e-12);
    assert.deepEqual(pair.evidence,jsPairs[i].evidence);
  }
  phpPairParity = actual.length;
}
console.log(JSON.stringify({results,phpPairParity},null,2));
