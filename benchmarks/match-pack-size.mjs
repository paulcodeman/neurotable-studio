import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseCSV } from '../dist/model.mjs';
import { decision, describe, fit, matchCatalogs } from '../dist/match/model.mjs';

// Read the demo's actual training CSV. Product IDs below label the test only.
const fields = new Map();
globalThis.document = { getElementById(id) {
  if (!fields.has(id)) fields.set(id, {});
  return fields.get(id);
}};
try { await import('../dist/match/app.mjs'); } finally { delete globalThis.document; }
const { rows } = parseCSV(fields.get('pairs').value);
const { model } = fit(rows.map(([left,right,same,leftSku,rightSku,group]) =>
  ({left,right,same:+same,leftSku,rightSku,group})));
const product = (grams, id) => ({ id, grams, title: 'Томатный кетчуп Heinz' });
const query = product(350, '4601674008642');
const other = product(1000, '4601674008864');
const titles = {
  omitted: p => p.title,
  grams: p => p.title + ' ' + p.grams + ' г',
  mixedUnit: p => p.title + (p.grams === 1000 ? ' 1 кг' : ' 350 г'),
};
const cases = {
  correctFirst: [query,other],
  wrongFirst: [other,query],
  wrongOnly: [other],
  correctOnly: [query],
};
const phpPairs = [], jsPairs = [], report = {};
for (const [mode,title] of Object.entries(titles)) {
  const { id } = query;
  const input = { id: 'query', title: titles[mode === 'omitted' ? 'omitted' : 'grams'](query) };
  const candidates = pool => pool.map(p => ({id:p.id,title:title(p)}));
  for (const b of candidates([query,other])) {
    phpPairs.push([input.title,b.title]);
    jsPairs.push(decision(model,describe(input.title),describe(b.title)));
  }
  report[mode] = {};
  for (const [name,pool] of Object.entries(cases)) {
    const [r] = await matchCatalogs(model,[input],candidates(pool));
    report[mode][name] = { correct: r.b.id === id, score:r.score, status:r.status };
  }
}
for (const mode of Object.values(report)) assert.ok(mode.correctOnly.correct);
assert.equal(report.omitted.correctFirst.score,report.omitted.wrongFirst.score);
assert.equal(report.omitted.correctFirst.status,'review');
assert.equal(report.omitted.wrongFirst.status,'review');
assert.equal(report.omitted.wrongFirst.correct,false);
assert.equal(report.omitted.wrongOnly.correct,false);
assert.equal(report.omitted.wrongOnly.status,'review');
assert.deepEqual(report.omitted.wrongOnly.score,report.omitted.correctOnly.score);
for (const mode of [report.grams,report.mixedUnit]) {
  assert.ok(mode.correctFirst.correct && mode.wrongFirst.correct);
  assert.notEqual(mode.wrongOnly.status,'match');
}

// For a single known equivalent product, vary only the unit representation.
const equivalent = Object.fromEntries(['grams','mixedUnit'].map(mode => {
  const b = titles[mode](other), a = titles.grams(other);
  const score = decision(model,describe(a),describe(b));
  phpPairs.push([a,b]);
  jsPairs.push(score);
  return [mode, { score:score.score,status:score.status }];
}));
assert.ok(equivalent.mixedUnit.score < equivalent.grams.score);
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
console.log(JSON.stringify({reports:report,equivalent,phpPairParity},null,2));
