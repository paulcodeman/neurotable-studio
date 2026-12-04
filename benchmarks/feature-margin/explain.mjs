import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { features, norm, pack, predict, train, unpack } from '../../dist/model.mjs';

const corpus = JSON.parse(await readFile(new URL('./demo.json', import.meta.url), 'utf8'));
const corpusRows = corpus.flatMap(([label, titles]) => titles.map(title => [title, label]));
const opts = { epochs: 20, d: 2048, holdout: 0.25 };
const trained = train(corpusRows, opts);
const model = unpack(pack(trained.model));

// Mirror the bucket assignments, keeping the strings that hit each bucket.
// The verification below guards against divergence from the shipped extractor.
function trace(text, d) {
  const tokens = (norm(text).match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 100);
  const buckets = new Map();
  function add(key, weight) {
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    const index = (h >>> 0) % d;
    const slot = buckets.get(index) ?? { weight: 0, inputs: new Set() };
    slot.weight += weight;
    slot.inputs.add(key);
    buckets.set(index, slot);
  }
  for (const [i, token] of tokens.entries()) {
    const t = token.slice(0, 80);
    add('w' + t, 1.8);
    if (i) add('b' + tokens[i - 1].slice(0, 80) + ' ' + t, 1.4);
    const chars = Array.from('^' + t + '$');
    for (let n = 2; n <= 4; n++)
      for (let j = 0; j + n <= chars.length; j++)
        add('c' + chars.slice(j, j + n).join(''), 0.45);
  }
  const mag = Math.hypot(...Array.from(buckets.values(), slot => slot.weight)) || 1;
  for (const slot of buckets.values()) slot.normalized = slot.weight / mag;
  assert.deepEqual(Array.from(buckets, ([i, s]) => [i, s.normalized]), features(text, d));
  return buckets;
}

function explain(text) {
  const [first, second] = predict(model, text);
  if (!first) return null;
  const a = model.labels.indexOf(first.label);
  const b = model.labels.indexOf(second.label);
  const weight = (label, i) => model.w[label * model.d + i] * model.scale[label];
  const bias = model.bias[a] - model.bias[b];
  const buckets = Array.from(trace(text, model.d), ([index, slot]) => ({
    index, inputs: [...slot.inputs], delta: slot.normalized * (weight(a, index) - weight(b, index)),
  })).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  const margin = bias + buckets.reduce((sum, { delta }) => sum + delta, 0);
  const residual = Math.abs(margin - Math.log(first.score / second.score));
  assert.ok(residual < 1e-12, `Decomposition did not reconstruct margin: ${text}`);
  return { first, second, bias, margin, residual, buckets };
}

const probes = [
  'Чехол для iPhone 15',
  'Ноутбук Apple MacBook Air 13 256 ГБ',
  'Ноутбук MacBook Air 13',
  'Пылесос', 'Мышь USB-C', 'Ёлка Σ dotted İ', 'A'.repeat(96),
];
const all = [...corpusRows.map(([name]) => name), ...probes].map(explain);
assert.ok(all.every(Boolean));
assert.equal(explain(' !... '), null);
const [caseResult, laptop, shorter] = probes.slice(0, 3).map(explain);
assert.equal(caseResult.first.label, 'аксессуары');
assert.equal(laptop.first.label, 'смартфоны');
assert.ok(laptop.first.score > .80 && shorter.first.score < .65);
const laptopBucket = laptop.buckets.find(({ inputs }) => inputs.includes('wноутбук'));
assert.ok(laptopBucket);
assert.ok(trace('провод для', model.d).get(laptopBucket.index)?.inputs.has('bпровод для'));
assert.ok(corpusRows.every(([name]) => !norm(name).includes('ноутбук')));
const validationInputs = new Set(trained.metrics.results.map(({ text }) => text));
const activeRows = corpusRows.filter(([name]) => !validationInputs.has(name));
const seenBucketInputs = [...new Set(activeRows.flatMap(([name]) =>
  [...(trace(name, model.d).get(laptopBucket.index)?.inputs ?? [])]))];
assert.deepEqual(seenBucketInputs, ['bпровод для']);
console.log(JSON.stringify({
  checked: all.length,
  maxResidual: Math.max(...all.map(x => x.residual)),
  trainingRows: activeRows.length,
  laptopCollision: { bucket: laptopBucket.index, query: laptopBucket.inputs, training: seenBucketInputs },
  examples: probes.slice(0, 3).map(text => {
    const { first, second, bias, margin, buckets } = explain(text);
    return { text, first, second, bias, margin, largest: buckets.slice(0, 6) };
  }),
}, null, 2));
