// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {blocks, chooseBlockSize, digest, hex, xor} from '../src/core/bytes.js';
import {activations, encodings, features, layout, Q} from '../src/core/architecture.js';
import {hardExamples, rng, trainingBatch} from '../src/core/dataset.js';
import {groupOrder, learningRate, modelBudget, updatePlateau} from '../src/core/searchPolicy.js';
import {configOf} from '../src/core/config.js';
import {wrapCascade} from '../src/codecs/cascade.js';
import {fromHalf, packTensor, precisions, toHalf, unpackTensor} from '../src/core/quantizer.js';
import {parseModel, predict, serializeModel} from '../src/core/model.js';
import {compress, decompress} from '../src/codecs/classical.js';
import {applyCorrection, chooseCorrection} from '../src/codecs/residual.js';
import {correct, decodeECC, encodeECC, decodeECCSoft, encodeECCSoft, syndromes} from '../src/codecs/reedSolomon.js';
import {encodeArchive, IncompleteArchive, verifiedPrefix} from '../src/core/archiveEncoder.js';
import {searchBlock} from '../src/core/autoTune.js';
import {chooseBackend, Trainer} from '../src/core/trainer.js';
import {NeuroPack} from '../src/runtime/NeuroPack.js';
import {CASCADE, HEADER, makeArchive, NEURAL, NO_REF, RECORD} from '../src/core/format.js';

const spec = {hidden: [8], activation: 'relu', encoding: 'binary', output: 'bits', group: 1};
const config = {backend: 'cpu', block: 1024, steps: 24, candidates: 2, blockSeconds: 10, seconds: 30};
const zeros = shape => shape.tensors.map(s => new Float32Array(s.reduce((a, b) => a * b, 1)));
const bytes = async blob => new Uint8Array(await blob.arrayBuffer());
const pseudo = (length, seed) => { const next = rng(seed); return Uint8Array.from({length}, () => Math.floor(next() * 256)); };

test('hard-byte sampling prioritizes mismatched rows and plateau LR is bounded', () => {
  const original = new Uint8Array(128), prediction = original.slice(); prediction[25] = 1; prediction[38] = 1;
  const a = {...spec, group: 4, output: 'group'}, s = layout(a, original.length), hard = hardExamples(original, prediction, 4);
  assert.deepEqual([...hard], [6, 9]);
  const batch = trainingBatch(original, a, s, 42, 0, 10, hard, 80);
  for (let i = 0; i < 8; i++) {
    const index = batch.input.subarray(i * s.widths[0], (i + 1) * s.widths[0]).reduce((r, v, bit) => r + (v > 0 ? 2 ** bit : 0), 0);
    assert.ok([6, 9].includes(index));
  }
  const c = configOf({modelPercent: 25, modelKB: 1, minLR: .001, decay: 1});
  assert.equal(modelBudget(c, 1000), 250); assert.equal(modelBudget(c, 8192), 1024);
  const job = {step: 0, lr: .01}; assert.equal(updatePlateau(job, .6), false);
  for (let i = 0; i < 8; i++) assert.equal(updatePlateau(job, .6), false);
  assert.equal(updatePlateau(job, .6), true); assert.equal(learningRate(job, c), .00125);
  job.drops = 10; assert.equal(learningRate(job, c), .001);
  const periodic = Uint8Array.from({length: 1024}, (_, i) => i % 8 * 17);
  assert.equal(groupOrder(c, periodic)[0], 8);
});

test('AutoTune preserves the minimum verified checkpoint and distinguishes exact but oversized Pure archives', async () => {
  const original = new Uint8Array(96).fill(165), file = new File([original], 'small.bin'), events = [];
  const r = await encodeArchive(file, {...config, strategy: 'pure', steps: 48}, {emit: e => events.push(e)});
  assert.equal(r.stats.verified, true); assert.equal(r.stats.compressed, false);
  assert.deepEqual(await bytes(await (await NeuroPack.open(r.archive)).decode()), original);
  const reports = events.filter(e => e.type === 'candidate' && e.valid);
  assert.ok(reports.some(r => r.step < 48 && r.before?.byteAccuracy != null && r.byteAccuracy === 1 && r.serializedModel > 0));
  assert.equal(r.blocks[0].size, Math.min(...reports.map(r => r.size)));
  assert.ok(events.some(e => e.type === 'candidateEnd' && e.reason));
  await assert.rejects(encodeArchive(file, {...config, strategy: 'pure', modelPercent: 1}), /Pure Neural/);
});

test('automatic partition tries multiple original block sizes using measured framing costs', async () => {
  const file = new File([new Uint8Array(10 * 1024).fill(165)], 'partitions.bin'), sizes = [];
  const r = await encodeArchive(file, {...config, block: 'auto', strategy: 'classical'}, {emit: e => { if (e.type === 'blockTrial') sizes.push(e); }});
  assert.ok(sizes.length >= 2 && sizes.every(s => s.sample && Number.isFinite(s.score)));
  assert.equal(r.stats.blockSize, sizes.reduce((a, b) => a.score <= b.score ? a : b).blockSize);
});

test('cascade archive XORs the model heads, applies leftovers and validates the model boundary', async () => {
  const a = {...spec, encoding: 'normalized'}, source = new Uint8Array(32).fill(0x5a); source[4] ^= 7;
  const modelFor = byte => {
    const w = zeros(layout(a, source.length));
    for (let i = 0; i < 8; i++) w[3][i] = byte >> i & 1 ? 1 : -1;
    return serializeModel(a, source.length, 'INT4', w);
  };
  const b = wrapCascade(modelFor(0x50), modelFor(0x0a)), correction = Uint8Array.of(5, 7), hash = await digest(source);
  const record = {codec: CASCADE, modelLength: b.length, fullModelLength: b.length, dataLength: correction.length, correction: 2, length: source.length, hash};
  const envelope = {name: 'cascade.bin', size: source.length, hash, strategy: 'xor', records: [record]};
  const a1 = await NeuroPack.open(makeArchive({...envelope, parts: [new Blob([b, correction])]}));
  assert.deepEqual(await a1.decodeBlock(0), source);
  await assert.rejects(NeuroPack.open(makeArchive({...envelope, strategy: 'pure', parts: [new Blob([b, correction])]})), /заголовок/);
  b.fill(255, 0, 4);
  const broken = await NeuroPack.open(makeArchive({...envelope, parts: [new Blob([b, correction])]}));
  await assert.rejects(broken.decodeBlock(0), /границы моделей/);
});

test('experimental cascade trains a second network on the residual and keeps the smallest verified representation', async () => {
  const source = pseudo(512, 103), file = new File([source], 'train-cascade.bin'), events = [];
  const result = await encodeArchive(file, {...config, strategy: 'xor', cascade: true, steps: 8, auto: false}, {emit: e => events.push(e)});
  assert.ok(events.some(e => e.type === 'candidateEnd' && e.stage === 'residual' && e.step > 0));
  const tried = events.filter(e => e.type === 'candidate' && e.valid);
  assert.ok(tried.some(e => e.stage === 'cascade'));
  assert.equal(result.blocks[0].size, Math.min(...tried.map(e => e.size)));
  assert.deepEqual(await bytes(await (await NeuroPack.open(result.archive)).decode()), source);
});

test('Blob slices partition arbitrary bytes without losing a partial final block; SHA-256 standard vector', async () => {
  const file = new Blob([Uint8Array.of(0, 255, 128, 3, 4)]), pieces = [];
  for await (const b of blocks(file, 2)) pieces.push([b.offset, [...b.bytes]]);
  assert.deepEqual(pieces, [[0, [0, 255]], [2, [128, 3]], [4, [4]]]);
  assert.throws(() => chooseBlockSize(131073, 1), /размер/);
  assert.equal(hex(await digest(new TextEncoder().encode('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('position features distinguish full-range neighboring indices; grouped labels use LSB and mask padding', () => {
  for (const encoding of encodings) {
    const a = {...spec, encoding}, shape = layout(a, 4194304);
    const out = i => [...features(a, shape, i, new Float64Array(shape.widths[0]))];
    for (const i of [0, 65535, 65536, 4194302]) assert.notDeepEqual(out(i), out(i + 1), encoding);
  }
  const a = {...spec, output: 'group', group: 4};
  const b = trainingBatch(Uint8Array.of(0xa5, 2, 3, 4, 255), a, layout(a, 5), 42, 0, 2);
  assert.deepEqual([...b.labels.subarray(0, 8)], [1, 0, 1, 0, 0, 1, 0, 1]);
  assert.equal(b.count, 40); assert.ok(b.mask.subarray(40).every(x => !x));
});

test('binary16 ties and subnormals, signed INT4/INT2 packing and exact Q16 unpacking', () => {
  assert.equal(toHalf(1 + 2 ** -11), 0x3c00);
  assert.equal(toHalf(1 + 3 * 2 ** -11), 0x3c02);
  assert.equal(fromHalf(1), 2 ** -24);
  assert.ok(Object.is(fromHalf(toHalf(-0)), -0));
  const nibbles = packTensor([-7, 7, -1, 1, 2], 4);
  assert.deepEqual([...nibbles.subarray(4)], [0x79, 0x1f, 0x02]);
  assert.deepEqual([...unpackTensor(nibbles, 5, 4)], [-7, 7, -1, 1, 2].map(x => x * Q));
  const pairs = packTensor([-1, 1, 0, -1, 1], 5);
  assert.deepEqual([...pairs.subarray(4)], [0xc7, 1]);
  assert.deepEqual([...unpackTensor(pairs, 5, 5)], [-Q, Q, 0, -Q, Q]);
  pairs[5] |= 4;
  assert.throws(() => unpackTensor(pairs, 5, 5), /padding/);
});

test('canonical fixed-point logits and threshold reproduce a golden byte sequence for all weight forms', () => {
  const a = {...spec, encoding: 'binary'}, w = zeros(layout(a, 4));
  // Hidden units 0 and 1 detect the two distinct bits of position.
  w[0][0] = 1; w[0][9] = 1;
  w[2][0] = 2; w[2][9] = 2; w[3].fill(-1);
  for (const p of precisions) {
    const b = serializeModel(a, 4, p, w), model = parseModel(b, 4);
    assert.deepEqual([...predict(model, 4)], [0, 1, 2, 3], p);
    assert.deepEqual([...predict(model, 4, 1, 3)], [1, 2]);
    assert.throws(() => parseModel(b.subarray(0, b.length - 1), 4), /размер/);
  }
  for (const activation of activations) {
    const a = {...spec, activation, output: 'class'}, w = zeros(layout(a, 2));
    w[3][73] = w[3][155] = 5;
    assert.deepEqual([...predict(parseModel(serializeModel(a, 2, 'FP32', w), 2), 2)], [73, 73]);
  }
});

test('gzip, Brotli and Zstandard really compress and reject expansion past the bound', async () => {
  const original = new Uint8Array(8192).map((_, i) => i % 11);
  for (let id = 1; id <= 3; id++) {
    const compact = await compress(original, id);
    assert.ok(compact.length < original.length / 8);
    assert.deepEqual(await decompress(compact, id, original.length), original);
    await assert.rejects(decompress(compact, id, 128), /размер|Brotli|Zstandard/);
  }
});

test('XOR, sparse VarInt, RLE and mask recover exactly and reject malformed suffixes', async () => {
  const predicted = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9), original = predicted.slice();
  original[0] ^= 3; original[8] ^= 10;
  const payloads = [xor(original, predicted), Uint8Array.of(1, 3, 8, 10), Uint8Array.of(1, 3, 7, 0, 1, 10), Uint8Array.of(1, 1, 3, 10)];
  for (const [i, payload] of payloads.entries()) assert.deepEqual(await applyCorrection(predicted, payload, i + 1, 0), original);
  await assert.rejects(applyCorrection(predicted, Uint8Array.of(0x81, 0, 3), 2, 0), /VarInt/);
  await assert.rejects(applyCorrection(predicted, Uint8Array.of(1, 3), 3, 0), /XOR/);
  await assert.rejects(applyCorrection(predicted, Uint8Array.of(1, 2, 3), 4, 0), /XOR/);
  const picked = await chooseCorrection(original, predicted, 2, 'xor', 32, [0]);
  assert.equal(picked.data.length, 4);
  assert.equal(await chooseCorrection(original, predicted, 2, 'pure', 32, [0]), null);
});

test('Reed–Solomon known vector, correction up to 16 unknown errors, and mixed erasures', () => {
  assert.deepEqual(syndromes(Uint8Array.of(1, 2), 4), Uint8Array.of(3, 5, 9, 17));
  for (const n of [1, 2, 11, 223]) for (const seed of [1, 17, 319, 6001]) {
    const original = pseudo(n, seed), damaged = original.slice();
    const errors = Math.min(n, 16), seen = new Set();
    const next = rng(seed);
    while (seen.size < errors) { const i = Math.floor(next() * n); if (!seen.has(i)) damaged[i] ^= 1 + Math.floor(next() * 255); seen.add(i); }
    assert.deepEqual(correct(damaged, syndromes(original, 2 * errors)), original);
    const erasures = [...seen].slice(0, Math.ceil(errors / 2));
    assert.deepEqual(correct(damaged, syndromes(original, 2 * errors - erasures.length), erasures), original);
  }
  const original = pseudo(451, 49), predicted = original.slice();
  for (const pos of [7, 11, 112, 225, 448]) predicted[pos] ^= 0xcd;
  assert.deepEqual(decodeECC(predicted, encodeECC(original, predicted)), original);
  assert.equal(encodeECC(original, predicted, 4), null);
  const outOfRange = Uint8Array.of(0, 1, 1, 1, 1, 0, 0, 0);
  assert.throws(() => correct(outOfRange, new Uint8Array(2)), /корректирующая/);
});

test('soft-decision uses reproducible erasures, without assuming all low margins are wrong', () => {
  const original = pseudo(223, 12), predicted = original.slice(), margins = new Float64Array(223).fill(100);
  for (let i = 1; i < 21; i++) { predicted[i] ^= 147; margins[i] = i; }
  margins[0] = 0; // This deliberately selected erasure was a correct prediction.
  assert.equal(encodeECC(original, predicted), null);
  const soft = encodeECCSoft(original, predicted, margins);
  assert.deepEqual([...soft.subarray(0, 2)], [21, 21]);
  assert.deepEqual(decodeECCSoft(predicted, soft, margins), original);
  assert.equal(encodeECCSoft(original, predicted, new Float64Array(223).map((_, i) => i < 40 ? 100 : i - 40)), null);
});

test('CPU learning with QAT and Adam checkpoint resumes with identical weights; categorical head trains', async () => {
  await chooseBackend('cpu');
  const file = new Uint8Array(32).fill(165), options = {batch: 16, seed: 42, lr: .02, clip: 1, qat: 'INT4'};
  const trainer = new Trainer(spec, file, options);
  let restored, categorical;
  try {
    const initial = await trainer.train(0, .02);
    for (let i = 1; i < 15; i++) await trainer.train(i, .02);
    restored = new Trainer(spec, file, options, await trainer.weights()); await restored.restore(await trainer.checkpoint());
    const [a, b] = [await trainer.train(15, .02), await restored.train(15, .02)];
    assert.ok(a < initial); assert.equal(a, b); assert.deepEqual(await trainer.weights(), await restored.weights());
    const ca = {...spec, output: 'class'};
    categorical = new Trainer(ca, file, options);
    for (let i = 0; i < 16; i++) assert.ok(Number.isFinite(await categorical.train(i, .02)));
    const model = parseModel(serializeModel(ca, file.length, 'FP32', await categorical.weights()), file.length);
    assert.deepEqual(predict(model, file.length), file);
  } finally { trainer.dispose(); restored?.dispose(); categorical?.dispose(); }
});

test('Pure Neural learns actual bytes with no correction or fallback and AutoTune evaluates multiple architectures', async t => {
  const source = Uint8Array.from({length: 1201}, (_, i) => i < 1024 ? 165 : 90);
  const file = new File([source], 'constant.bin'), history = [], saved = [];
  let checkpoint;
  const result = await encodeArchive(file, {...config, strategy: 'pure'}, {emit: e => history.push(e),
    block: (block, meta) => { saved.push(block); if (block.index === 0) checkpoint = {meta, blocks: saved.slice()}; }});
  assert.ok(new Set(history.filter(e => e.type === 'candidate').map(e => e.i)).size > 1);
  const archive = await NeuroPack.open(result.archive);
  assert.equal(archive.getInfo().sha256, hex(await digest(source)));
  assert.equal(archive.getInfo().count, 2);
  for (const index of [0, 1]) {
    const b = archive.blockInfo(index); assert.equal(b.codec, NEURAL); assert.equal(b.dataLength, 0); assert.equal(b.ref, NO_REF);
  }
  assert.deepEqual(await bytes(await archive.decode()), source);
  const prefix = await NeuroPack.open(await verifiedPrefix(file, checkpoint));
  assert.deepEqual(await prefix.decodeBlock(0), source.slice(0, 1024));
  const resumed = await encodeArchive(file, {...config, strategy: 'pure'}, {resume: checkpoint});
  assert.deepEqual(await bytes(await (await NeuroPack.open(resumed.archive)).decode()), source);
  await assert.rejects(encodeArchive(new File([source.map(x => x ^ 1)], 'constant.bin'), {...config, strategy: 'pure'}, {resume: checkpoint}), /контрольной точке/);
  t.diagnostic(JSON.stringify(result.stats));
});

test('strict Pure rejects unsolved bytes while Neural+XOR, Hybrid or Classical restore arbitrary data', async () => {
  const source = pseudo(2081, 156), file = new File([source], 'random.bin');
  const fast = {...config, auto: false, steps: 1};
  await assert.rejects(encodeArchive(file, {...fast, strategy: 'pure'}), /Pure Neural/);
  for (const strategy of ['xor', 'hybrid', 'classical']) {
    const r = await encodeArchive(file, {...fast, strategy}), archive = await NeuroPack.open(r.archive);
    assert.deepEqual(await archive.decodeBlock(2), source.slice(2048));
    const b = archive.blockInfo(0);
    if (strategy === 'xor') { assert.equal(b.codec, NEURAL); assert.ok(b.correction > 0); }
    else assert.equal(b.codec, 0);
    assert.deepEqual(await bytes(await archive.decode()), source);
  }
});

test('Auto starts at Fast, escalates only the unsolved block, and still verifies later blocks', async () => {
  const source = new Uint8Array(3 * 1024).fill(0xa5);
  source.set(pseudo(1024, 731), 1024);
  const file = new File([source], 'auto.bin'), events = [];
  await assert.rejects(encodeArchive(file, {...config, profile: 'Auto', strategy: 'pure', candidates: 1, steps: 24}, {emit: e => events.push(e)}),
    e => e instanceof IncompleteArchive && e.failures.length === 1 && e.failures[0].index === 1);
  const levels = index => events.filter(e => e.type === 'profileLevel' && e.index === index).map(e => e.profile);
  assert.deepEqual(levels(0), ['Fast']);
  assert.deepEqual(levels(1), ['Fast', 'Balanced', 'Ultra', 'Extreme']);
  assert.deepEqual(levels(2), ['Fast']);
  assert.deepEqual(events.filter(e => e.type === 'verifiedBlock').map(e => e.index), [0, 2]);
});

test('checkpoint after a failed block retains later blocks; retry uses original index and exports only a contiguous prefix', async () => {
  const source = pseudo(4 * 1024 + 17, 123), file = new File([source], 'holes.bin');
  const inputConfig = {...config, strategy: 'classical', parallel: 2}, saved = [], failures = [], started = [];
  let meta;
  await assert.rejects(encodeArchive(file, inputConfig, {
    parallel: (b, hash, c, ctx) => ctx.index === 1 || ctx.index === 3 ? Promise.reject(Error('Ошибка тестового worker')) : searchBlock(b, hash, c, ctx),
    block: (block, info) => { saved.push(block); meta = info; },
    failure: (failure, info) => { failures.push(failure); meta = info; }
  }), e => e instanceof IncompleteArchive && e.failures.length === 2);
  assert.deepEqual(saved.map(b => b.index), [0, 2, 4]);
  assert.equal(meta.verified, 2 * 1024 + 17);
  assert.equal(meta.prefixBytes, 1024);
  const checkpoint = {meta: {...meta, failures}, blocks: saved};
  const prefix = await NeuroPack.open(await verifiedPrefix(file, checkpoint));
  assert.deepEqual(await bytes(await prefix.decode()), source.slice(0, 1024));
  const result = await encodeArchive(file, inputConfig, {resume: checkpoint, freshBudget: true,
    parallel: (b, hash, c, ctx) => { started.push(ctx.index); return searchBlock(b, hash, c, ctx); }});
  assert.deepEqual(started, [1, 3]);
  assert.deepEqual(result.blocks.map(b => b.index), [0, 1, 2, 3, 4]);
  assert.deepEqual(await bytes(await (await NeuroPack.open(result.archive)).decode()), source);
});

test('one selected block can be verified independently, then continuation starts at the selection and skips it on wrap', async () => {
  const source = pseudo(5 * 1024, 322), file = new File([source], 'selection.bin');
  const conf = {...config, strategy: 'classical'}, saved = [];
  let meta;
  const one = await encodeArchive(file, conf, {onlyIndex: 2, block: (block, info) => { saved.push(block); meta = info; }});
  assert.deepEqual(one, {partial: true, index: 2, remaining: 4, failure: undefined});
  assert.equal(meta.prefixBytes, 0);
  assert.equal(meta.verified, 1024);
  const attempted = [];
  const result = await encodeArchive(file, conf, {startIndex: 4, resume: {meta, blocks: saved}, emit: e => { if (e.type === 'verifiedBlock') attempted.push(e.index); }});
  assert.deepEqual(attempted, [4, 0, 1, 3]);
  assert.deepEqual(await bytes(await (await NeuroPack.open(result.archive)).decode()), source);
});

test('explicit retraining of a verified base preserves the next delta block and its descendants', async () => {
  const unit = new Uint8Array(128).fill(0xa5), src = Uint8Array.from([...unit, ...unit, ...unit]);
  const file = new File([src], 'selected-delta.bin'), arch = {...spec, encoding: 'normalized'};
  const w = zeros(layout(arch, unit.length));
  w[3].set(Array.from({length: 8}, (_, j) => (unit[0] >> j & 1) ? 1 : -1));
  const packed = serializeModel(arch, unit.length, 'INT4', w), hash = await digest(unit);
  const baseline = {Raw: unit.length, gzip: 23, Brotli: 10, Zstandard: 16};
  const prior = [0, 1, 2].map(index => ({index, baseline, metrics: {index, originalBytes: unit.length, fallback: false, compressedModelBytes: index ? 0 : packed.length, correctionBytes: 0},
    payload: new Blob(index ? [] : [packed]), record: {length: unit.length, codec: NEURAL, correction: 0, dataLength: 0, fullModelLength: packed.length,
      modelLength: index ? 0 : packed.length, ref: index ? index - 1 : NO_REF, chain: index, modelCompression: 0, dataCompression: 0, hash}}));
  const resumed = {blocks: prior, meta: {size: file.size, sha256: hex(await digest(src)), blockSize: unit.length, verified: file.size}};
  let related;
  const output = await encodeArchive(file, {...config, strategy: 'delta', auto: false}, {resume: resumed, onlyIndex: 0, block: (_, __, extra) => { related = extra; }});
  assert.deepEqual(related.map(b => b.index), [1]);
  const a = await NeuroPack.open(output.archive);
  assert.equal(a.blockInfo(1).ref, NO_REF);
  assert.equal(a.blockInfo(2).ref, 1);
  assert.deepEqual(await bytes(await a.decode()), src);
});

test('archive ECC and weight delta support independent random access, with malformed links rejected', async () => {
  const a = {...spec, encoding: 'normalized'}, data = new Uint8Array(200).fill(0xa5), w = zeros(layout(a, data.length));
  for (let j = 0; j < 8; j++) w[3][j] = (data[0] >> j & 1) ? 1 : -1;
  const m0 = serializeModel(a, data.length, 'INT4', w);
  w[1][0] = .5;
  const m1 = serializeModel(a, data.length, 'INT4', w);
  const delta = await compress(xor(m0, m1), 3);
  const second = data.slice(); second[140] ^= 85;
  const correction = encodeECC(second, data), hash0 = await digest(data), hash1 = await digest(second);
  const record = {length: data.length, codec: NEURAL, correction: 0, dataLength: 0, fullModelLength: m0.length, modelLength: m0.length, hash: hash0};
  const summary = {name: 'delta.bin', size: 600, strategy: 'delta', hash: await digest(Uint8Array.from([...data, ...second, ...data])),
    records: [record, {...record, hash: hash1, ref: 0, correction: 5, dataLength: correction.length, modelLength: delta.length, modelCompression: 3},
      {...record, modelLength: 0, ref: 1}], parts: [m0, new Blob([delta, correction]), new Uint8Array()]};
  const packed = makeArchive(summary), archive = await NeuroPack.open(packed);
  assert.deepEqual(await archive.decodeBlock(1), second);
  assert.deepEqual(await archive.decodeBlock(2), data);
  assert.ok(await archive.verify());
  const malformed = await bytes(packed); new DataView(malformed.buffer).setUint32(HEADER + 'delta.bin'.length + RECORD + 16, 1, true);
  await assert.rejects(NeuroPack.open(malformed), /заголовок блока/);
});

test('empty, bad table, payload corruption, and whole-stream corruption are distinguished', async () => {
  const empty = await encodeArchive(new File([], 'empty'), {...config, strategy: 'pure'});
  assert.equal((await (await NeuroPack.open(empty.archive)).decode()).size, 0);
  const sample = new File([pseudo(70, 42)], 'raw.bin');
  const result = await encodeArchive(sample, {...config, strategy: 'classical'}), clean = await bytes(result.archive);
  await assert.rejects(NeuroPack.open(clean.slice(0, -1)), /Смещение/);
  const blockDamage = clean.slice(); blockDamage[blockDamage.length - 1] ^= 16;
  await assert.rejects((await NeuroPack.open(blockDamage)).decodeBlock(0), /SHA-256 блока/);
  const digestDamage = clean.slice(); digestDamage[31] ^= 16;
  const parsed = await NeuroPack.open(digestDamage);
  assert.deepEqual(await parsed.decodeBlock(0), await bytes(sample));
  await assert.rejects(parsed.decode(), /SHA-256 файла/);
});
