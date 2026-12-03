// SPDX-License-Identifier: GPL-3.0-or-later
import {chooseBlockSize, digest, hasher, hex, read} from './bytes.js';
import {configOf} from './config.js';
import {measureClassical, NoCandidate, searchBlock, searchWithProfile} from './autoTune.js';
import {chooseBackend} from './trainer.js';
import {makeArchive, HEADER, RECORD, NEURAL, isNeural, nameBytes, blockCodec} from './format.js';
import {NeuroPack} from '../runtime/NeuroPack.js';
import {blockOrder, chainDepth, detachDependent} from './blockSelection.js';

export async function fileHash(file, control, emit = () => {}) {
  const h = hasher();
  for (let offset = 0; offset < file.size; offset += 1024 ** 2) {
    const bytes = await read(file, offset, 1024 ** 2);
    await control?.(); h.update(bytes);
    emit({type: 'hashing', loaded: offset + bytes.length, total: file.size});
  }
  return h.digest();
}

async function selectBlockSize(file, c, emit, control, clock, deadline) {
  const heuristic = chooseBlockSize(file.size, c.block, c.profile);
  if (c.block !== 'auto' || !c.auto || file.size <= 1024) return heuristic;
  const sizes = [...new Set([heuristic, Math.max(1024, Math.floor(heuristic / 4)), Math.min(4 * 1024 ** 2, heuristic * 4), Math.min(file.size, 4 * 1024 ** 2)])]
    .filter(n => n >= 1024 && n <= Math.max(file.size, heuristic) && Math.ceil(file.size / n) <= 131072)
    .filter((n, i, all) => all.findIndex(k => Math.min(file.size, k) === Math.min(file.size, n)) === i);
  const start = clock();
  let best = Infinity, blockSize = heuristic;
  for (const [trial, size] of sizes.entries()) {
    let sum = 0, sampled = 0, complete = true;
    if (clock() >= deadline) break;
    const trialDeadline = start + (trial + 1) * (deadline - start) / sizes.length;
    const count = Math.ceil(file.size / size);
    const indices = [...new Set([0, Math.floor(count / 2), count - 1])];
    for (const index of indices) {
      await control?.();
      if (clock() >= trialDeadline && sampled) { complete = false; break; }
      const bytes = await read(file, index * size, size), hash = await digest(bytes);
      if (c.strategy === 'classical') sum += (await measureClassical(bytes, hash)).size - RECORD;
      else try {
        const probe = {...c, profile: 'Fast', cascade: false, auto: true, candidates: Math.min(2, c.candidates), inherit: false,
          steps: Math.min(16, c.steps), batch: Math.min(64, c.batch), blockSeconds: .3};
        sum += (await searchBlock(bytes, hash, probe, {clock, deadline: trialDeadline, index, control: () => control?.()})).size - RECORD;
      } catch (error) {
        if (!(error instanceof NoCandidate)) throw error;
        sum = Infinity; break;
      }
      sampled += bytes.length;
    }
    const score = sampled ? HEADER + nameBytes(file.name).length + Math.ceil(sum * file.size / sampled) + RECORD * count : Infinity;
    emit({type: 'blockTrial', blockSize: size, score, sample: sampled, complete});
    if (score < best) { best = score; blockSize = size; }
  }
  return blockSize;
}

export class IncompleteArchive extends Error {
  constructor(failures) {
    super(`Не проверено блоков: ${failures.length}. ${failures[0].message}`);
    this.failures = failures;
  }
}

export async function encodeArchive(file, inputConfig, hooks = {}) {
  const c = configOf(inputConfig), {emit = () => {}, control, clock = () => performance.now(), signal, resume, startIndex, onlyIndex} = hooks;
  const check = async snapshot => { signal?.throwIfAborted(); return control?.(snapshot); };
  const name = file.name ?? 'data.bin';
  if (nameBytes(name).length > 4096) throw Error('Имя файла слишком длинное');
  const hash = await fileHash(file, () => check(), emit);
  if (resume && (resume.meta.size !== file.size || resume.meta.sha256 !== hex(hash))) throw Error('Файл не соответствует контрольной точке (SHA-256)');
  if (hooks.expectedHash && hooks.expectedHash !== hex(hash)) throw Error('SHA-256 не совпадает с исходным файлом эксперимента');
  const prior = resume?.blocks ?? [];
  const start = clock(), budgetBefore = resume?.meta.elapsed ?? 0;
  const budgetUsed = hooks.freshBudget ? 0 : (resume?.meta.budgetElapsed ?? budgetBefore);
  const deadline = start + Math.max(0, c.seconds * 1000 - budgetUsed);
  const parallel = onlyIndex === undefined && hooks.parallel && c.parallel > 1 && c.backend === 'cpu' && !c.inherit && c.strategy !== 'delta';
  const probeBlocks = !resume && c.block === 'auto' && c.auto && file.size > 1024;
  let backend = '—';
  if (file.size && (onlyIndex !== undefined || file.size > (resume?.meta.verified ?? 0)) && c.strategy !== 'classical' && clock() < deadline) {
    backend = !parallel || probeBlocks ? await chooseBackend(c.backend, probe => emit({type: 'backendProbe', ...probe})) : 'cpu';
    if (parallel) backend = `cpu · ${c.parallel} workers`;
  }
  const blockSize = resume?.meta.blockSize ?? await selectBlockSize(file, c, emit, check, clock, Math.min(deadline, clock() + Math.min(c.seconds * 150, 3200)));
  const count = Math.ceil(file.size / blockSize);
  for (const index of [startIndex, onlyIndex]) if (index !== undefined && (!Number.isInteger(index) || index < 0 || index >= count)) throw RangeError('Выбранный блок вне диапазона');
  const saved = new Map(prior.map(b => [b.index, b]));
  const failed = new Map((resume?.meta.failures ?? []).filter(f => !saved.has(f.index)).map(f => [f.index, f]));
  const failures = () => [...failed.values()].sort((a, b) => a.index - b.index);
  const activeIndex = onlyIndex === undefined && resume?.active ? (resume.meta.activeIndex ?? prior.length) : undefined;
  let previous = resume?.meta.previous;
  if (previous && previous.index === undefined) previous = {...previous, index: prior.length - 1}; // Older contiguous checkpoints.
  let nextPrefix = 0, prefixBytes = 0, done = prior.reduce((n, b) => n + b.record.length, 0), peakTensorBytes = resume?.meta.peakTensorBytes ?? 0;
  const updatePrefix = () => {
    while (saved.has(nextPrefix)) prefixBytes += saved.get(nextPrefix++).record.length;
  };
  updatePrefix();
  const baselines = {Raw: 0, gzip: 0, Brotli: 0, Zstandard: 0};
  for (const b of prior) for (const key of Object.keys(baselines)) baselines[key] += b.baseline[key];
  const meta = () => ({name, size: file.size, sha256: hex(hash), blockSize, config: c, count, verified: done, prefixBytes,
    elapsed: budgetBefore + clock() - start, budgetElapsed: budgetUsed + clock() - start, previous, peakTensorBytes});
  emit({type: 'setup', name, blockSize, count, sourceBytes: file.size, backend, verified: done, prefixBytes, prior: prior.map(b => b.metrics), failures: failures()});
  await hooks.ready?.({...meta(), activeIndex});
  const order = blockOrder(count, saved, {startIndex, onlyIndex, activeIndex});
  const processBlock = async index => {
    await check();
    emit({type: 'phase', phase: 'training', index, count});
    const bytes = await read(file, index * blockSize, blockSize);
    const blockConfig = parallel ? {...c, memory: Math.max(4, Math.floor(c.memory / c.parallel))} : c;
    const ctx = {index, previous: previous?.index === index - 1 ? {...previous, chain: chainDepth(saved, index - 1)} : undefined, deadline, clock,
      overhead: (HEADER + nameBytes(name).length) / count,
      resume: index === activeIndex ? resume.active : undefined,
      emit: event => {
        peakTensorBytes = Math.max(peakTensorBytes, event.memory?.numBytes ?? 0);
        emit({index, count, ...event});
      },
      control: snapshot => check(async () => ({...meta(), activeIndex: index, active: await snapshot()}))};
    const blockHash = await digest(bytes);
    const picked = parallel ? await hooks.parallel(bytes, blockHash, blockConfig, ctx) : await searchWithProfile(bytes, blockHash, blockConfig, ctx);
    const replaced = saved.get(index);
    const detached = replaced && await detachDependent(saved, index, picked.full);
    return {index, bytes, picked, replaced, detached};
  };
  const commitBlock = async ({index, bytes, picked, replaced, detached}) => {
    const {record, baseline, preview} = picked;
    const payload = record.codec === 0 ? file.slice(index * blockSize, index * blockSize + record.length) : new Blob([picked.model, picked.data]);
    const summary = {index, originalBytes: bytes.length, method: blockCodec(record), size: payload.size + RECORD, encodeMs: picked.elapsed,
      decodeMs: picked.decodeMs, compressedModelBytes: record.modelLength, correctionBytes: isNeural(record.codec) ? record.dataLength : 0,
      metadataBytes: RECORD, fallback: !isNeural(record.codec), delta: !!record.chain, candidate: picked.metrics, baseline, profile: picked.profile};
    previous = record.codec === NEURAL && picked.full && (c.inherit || c.strategy === 'delta') ? {index, full: picked.full, chain: record.chain, ...picked.warm} : null;
    const entry = {index, record, payload, metrics: summary, baseline};
    saved.set(index, entry); failed.delete(index);
    if (detached) saved.set(detached.index, detached);
    if (!replaced) { done += bytes.length; updatePrefix(); }
    for (const key of Object.keys(baselines)) baselines[key] += baseline[key] - (replaced?.baseline?.[key] ?? 0);
    await hooks.block?.(entry, meta(), detached ? [detached] : []);
    emit({type: 'verifiedBlock', index, count, summary, related: detached?.metrics, verified: done, prefixBytes, total: file.size, preview});
  };
  let singleFailure;
  const settle = index => processBlock(index).then(value => ({value}), error => ({error, index}));
  const conclude = async ({value, error, index}) => {
    if (error) {
      if (signal?.aborted || error.name === 'Stopped' || error.name === 'AbortError') throw error;
      const failure = {index, message: error.message || String(error)};
      if (onlyIndex !== undefined) singleFailure = failure.message;
      const retained = saved.has(index);
      if (!retained) { failed.set(index, failure); await hooks.failure?.(failure, meta()); }
      else await hooks.ready?.(meta());
      emit({type: 'blockFailed', index, count, message: failure.message, retained});
    } else {
      await check(); await commitBlock(value);
    }
  };
  if (parallel) {
    const pending = [];
    for (const index of order) {
      pending.push(settle(index));
      if (pending.length >= c.parallel) await conclude(await pending.shift());
    }
    for (const task of pending) await conclude(await task);
  } else {
    for (const index of order) await conclude(await settle(index));
  }
  await check();
  if (onlyIndex !== undefined && (singleFailure || saved.size < count)) {
    return {partial: true, index: onlyIndex, remaining: count - saved.size, failure: singleFailure};
  }
  if (failed.size) throw new IncompleteArchive(failures());
  const sorted = Array.from({length: count}, (_, index) => saved.get(index));
  const metrics = sorted.map(b => b.metrics);
  const archive = makeArchive({name, size: file.size, hash, strategy: c.strategy, records: sorted.map(b => b.record), parts: sorted.map(b => b.payload)});
  const runtime = await NeuroPack.open(archive), verifyStarted = performance.now();
  emit({type: 'final', checked: 0, total: file.size});
  await runtime.verify({original: file, control: () => check(), onProgress: (checked, total) => emit({type: 'final', checked, total})});
  const decodeMs = performance.now() - verifyStarted;
  const stats = {archiveBytes: archive.size, originalBytes: file.size, metadataBytes: runtime.getInfo().headerBytes, blockSize, backend, baseline: baselines,
    durationMs: budgetBefore + clock() - start, decodeMs, sha256: hex(hash), verified: true, compressed: archive.size < file.size,
    neuralBytes: metrics.reduce((n, m) => n + (m.fallback ? 0 : m.originalBytes), 0),
    modelBytes: metrics.reduce((n, m) => n + m.compressedModelBytes, 0), correctionBytes: metrics.reduce((n, m) => n + m.correctionBytes, 0), peakTensorBytes,
    baselineMetadata: count * RECORD + HEADER + nameBytes(name).length, count};
  return {archive, stats, blocks: metrics};
}

export async function verifiedPrefix(file, checkpoint) {
  const {meta, blocks: saved} = checkpoint;
  const prefix = [];
  let length = 0;
  for (const block of saved.slice().sort((a, b) => a.index - b.index)) {
    if (block.index !== prefix.length) break;
    prefix.push(block); length += block.record.length;
  }
  if (!length || length > file.size || hex(await fileHash(file)) !== meta.sha256) throw Error('Нет проверенного префикса для этого файла');
  const original = file.slice(0, length), archive = makeArchive({name: `${meta.name}.prefix`, size: original.size,
    hash: await fileHash(original), strategy: meta.config.strategy, records: prefix.map(b => b.record), parts: prefix.map(b => b.payload)});
  await (await NeuroPack.open(archive)).verify({original});
  return archive;
}
