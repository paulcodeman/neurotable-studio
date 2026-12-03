// SPDX-License-Identifier: GPL-3.0-or-later
import {Trainer} from './trainer.js';
import {hardExamples} from './dataset.js';
import {estimatePacking, groupOrder, learningRate, modelBudget, updatePlateau} from './searchPolicy.js';
import {autoLevels, profiles} from './config.js';
import {accuracy, digest, equal, xor} from './bytes.js';
import {layout, modelCost, MAX_MACS} from './architecture.js';
import {modelSize, serializeModel, parseModel, predict} from './model.js';
import {compress, classicalNames} from '../codecs/classical.js';
import {bestCompression, chooseCorrection} from '../codecs/residual.js';
import {MAX_SOFT_BLOCK} from '../codecs/reedSolomon.js';
import {wrapCascade, parseCascade, predictCascade} from '../codecs/cascade.js';
import {decodeRecord} from '../runtime/NeuroPack.js';
import {blockCodec, CASCADE, isNeural, NEURAL, NO_REF, MAX_CHAIN, RECORD} from './format.js';

const yieldEvents = () => new Promise(resolve => setTimeout(resolve, 0));
const codecs = [0, 1, 2, 3];
const sameArchitecture = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function plans(c, bytes) {
  const length = bytes.length;
  const base = c.architecture;
  const preset = (hidden, activation, encoding, group = 1, output = group === 1 ? 'bits' : 'group') => ({hidden, activation, encoding, output, group});
  const rankedGroups = c.auto ? groupOrder(c, bytes) : [];
  const alternatives = [base, preset([8], 'relu', 'binary', rankedGroups[0] ?? 1), preset([8], 'relu', 'binary', rankedGroups[1] ?? 1), preset([12], 'tanh', 'multilevel'),
    preset([24, 16], 'leaky', 'combined', rankedGroups[2] ?? 1), preset([32, 16], 'relu', 'binary'),
    preset([12], 'siren', 'normalized', length >= 32 ? 16 : 1), preset([16], 'relu', 'fourier', length >= 64 ? 32 : 1),
    preset([8], 'tanh', 'binary', 1, 'class'), preset([48, 24], 'tanh', 'combined', 4), preset([16], 'relu', 'multilevel', 64),
    preset([28, 16, 8], 'relu', 'binary', 128), preset([24], 'leaky', 'combined', 256)];
  for (const width of [64, 96, 128, 192, 256, 512]) for (const encoding of ['binary', 'combined']) alternatives.push(preset([width, Math.min(width, 64)], 'relu', encoding, 8));
  for (const group of rankedGroups.slice(3)) alternatives.push(preset([8], 'relu', 'binary', group));
  const unique = alternatives.filter((a, i) => alternatives.findIndex(b => sameArchitecture(a, b)) === i);
  return unique.slice(0, c.auto ? c.candidates : 1).map((a, i) => ({a, i, step: 0, limit: c.auto ? Math.min(c.steps, Math.max(6, Math.ceil(c.steps / 3))) : c.steps,
    lr: i ? Math.max(c.minLR, Math.min(1, c.lr * [1, .65, 1.4][i % 3])) : c.lr,
    batch: Math.min(2048, Math.max(1, Math.round(c.batch * (i ? [1, .5, 1.5][i % 3] : 1))))}));
}

export async function measureClassical(bytes, hash, emit = () => {}) {
  const sizes = {}, data = new Map();
  for (const id of codecs) {
    const output = await compress(bytes, id);
    data.set(id, output); sizes[classicalNames[id]] = output.length;
  }
  emit({type: 'baseline', sizes});
  const best = codecs.reduce((p, i) => data.get(p).length <= data.get(i).length ? p : i);
  const payload = data.get(best), record = {length: bytes.length, codec: best, modelLength: 0, fullModelLength: 0, dataLength: payload.length, hash};
  return {record, data: payload, model: new Uint8Array(), size: RECORD + payload.length, sizes};
}

async function candidate(bytes, hash, previous, c, a, weights, precision, blockIndex, overhead, stats, emit) {
  const full = serializeModel(a, bytes.length, precision, weights), parsed = parseModel(full, bytes.length), prediction = predict(parsed, bytes.length);
  const metrics = accuracy(bytes, prediction);
  const sample = Math.min(bytes.length, 4096);
  const info = {...stats, ...metrics, afterPreview: stats.before?.sampled ? accuracy(bytes.subarray(0, sample), prediction.subarray(0, sample)) : undefined,
    architecture: a, precision, weights: parsed.size.weights, serializedModel: full.length, parameters: parsed.shape.params};
  const entropy = c.auto && c.profile !== 'Fast' ? codecs : [0, 1];
  let stored = await bestCompression(full, entropy), ref = NO_REF, chain = 0;
  if ((c.inherit || c.strategy === 'delta') && (c.strategy === 'delta' || c.strategy === 'hybrid') && blockIndex % (MAX_CHAIN + 1) && previous?.full?.length === full.length) {
    const delta = equal(full, previous.full) ? {data: new Uint8Array(), compression: 0} : await bestCompression(xor(full, previous.full), entropy);
    if (delta.data.length < stored.data.length) { stored = delta; ref = blockIndex - 1; chain = (previous.chain ?? 0) + 1; }
  }
  info.storedModel = stored.data.length;
  info.modelBudget = c.auto ? modelBudget(c, bytes.length) : c.modelKB * 1024;
  if (stored.data.length > info.modelBudget) {
    emit({type: 'candidate', ...info, valid: false, rejectedReason: 'Сериализованная модель после сжатия превышает лимит'});
    return {errors: metrics.incorrectBytes};
  }
  if (c.auto && !c.cascade && stats.incumbent != null && RECORD + stored.data.length >= stats.incumbent) {
    emit({type: 'candidate', ...info, valid: false, rejectedReason: 'Одна модель с заголовком уже не меньше лучшего результата'});
    return {errors: metrics.incorrectBytes};
  }
  let confidence;
  if (['ecc','hybrid','delta'].includes(c.strategy) && metrics.incorrectBytes && metrics.incorrectBytes <= Math.ceil(bytes.length / 223) * c.parity && bytes.length <= MAX_SOFT_BLOCK) {
    confidence = new Float64Array(bytes.length); predict(parsed, bytes.length, 0, bytes.length, confidence);
  }
  if (metrics.incorrectBytes && c.strategy !== 'pure') emit({type: 'phase', phase: 'correction', i: stats.i});
  const correction = await chooseCorrection(bytes, prediction, metrics.incorrectBytes, c.strategy, c.parity, entropy, confidence);
  let result;
  if (correction) {
    const record = {length: bytes.length, modelLength: stored.data.length, fullModelLength: full.length, dataLength: correction.data.length,
      codec: NEURAL, correction: correction.code, modelCompression: stored.compression, dataCompression: correction.compression, hash, ref, chain};
    const size = RECORD + record.modelLength + record.dataLength;
    const verifyStart = performance.now();
    const restored = await decodeRecord(record, stored.data, correction.data, previous?.full);
    if (!equal(restored.bytes, bytes)) throw Error('Кандидат не проходит побайтовую проверку');
    Object.assign(info, {size, correction: record.dataLength, storedModel: record.modelLength, method: blockCodec(record), decodeMs: performance.now() - verifyStart,
      correctionTrials: correction.alternatives, metadata: RECORD + parsed.size.bytes - parsed.size.weights, index: blockIndex, archiveOverheadPerBlock: overhead});
    result = {record, size, model: stored.data, data: correction.data, full, metrics: info};
  }
  emit({type: 'candidate', ...info, valid: !!result, rejectedReason: result ? undefined : 'Не достигнуто точное восстановление'});
  return {result, errors: metrics.incorrectBytes};
}

export async function searchBlock(bytes, hash, c, ctx) {
  const {index = 0, emit = () => {}, control = async () => {}, clock = () => performance.now(), previous, resume, overhead = 0} = ctx;
  const baseline = ctx.baseline ?? await measureClassical(bytes, hash, emit);
  const now = clock(), state = resume ?? {queue: plans(c, bytes), pool: [], best: c.strategy === 'hybrid' || c.strategy === 'classical' ? baseline : null, phase: 0};
  const finalDeadline = Math.min(ctx.deadline ?? Infinity, now + Math.max(0, c.blockSeconds * 1000 - (state.elapsed ?? 0)));
  const cascade = c.cascade && ['hybrid', 'xor'].includes(c.strategy) && bytes.length <= 256 * 1024;
  const deadline = cascade ? finalDeadline - Math.max(0, finalDeadline - now) * .25 : finalDeadline;
  const clockBase = state.elapsed ?? 0;
  const startedAt = performance.now();
  const makeState = async (job, trainer) => ({...state, elapsed: clockBase + clock() - now,
    queue: [{...job, weights: await trainer.weights(), optimizer: await trainer.checkpoint()}, ...state.queue.slice(1)]});
  if (c.strategy !== 'classical') while (clock() < deadline) {
    if (!state.queue.length) {
      if (!c.auto || state.phase || !state.pool.length) break;
      state.phase = 1;
      const ranked = state.pool.sort((a, b) => a.score - b.score || a.errors - b.errors), kept = Math.max(1, Math.ceil(ranked.length / 2));
      for (const job of ranked.slice(kept)) emit({type: 'candidateEnd', i: job.i, step: job.step, architecture: job.a, reason: 'Не прошёл отбор по размеру и ошибкам'});
      state.queue = ranked.slice(0, kept)
        .map(job => ({...job, limit: c.steps}));
      state.pool = [];
      if (state.queue[0].step >= c.steps) break;
    }
    const job = state.queue[0], {a, i} = job;
    const finish = (reason, extra) => emit({type: 'candidateEnd', i, step: job.step, architecture: a, reason, ...extra});
    const tcfg = {...c, lr: job.lr, batch: job.batch, seed: (c.seed ^ Math.imul(index, 65537) ^ Math.imul(i, 65539)) >>> 0};
    const shape = layout(a, bytes.length), minimum = modelSize(a, bytes.length, c.auto ? 'INT2' : c.precision).bytes;
    const estimate = shape.params * 48 + Math.min(tcfg.batch, shape.rows) * shape.widths.reduce((x, y) => x + y, 0) * 48 + bytes.length * 80;
    if (modelCost(shape) > MAX_MACS || minimum > 12 * 1024 ** 2 || estimate > c.memory * 1024 ** 2) {
      finish('Лимит inference или оценочной памяти'); state.queue.shift(); continue;
    }
    const warm = (c.inherit || c.strategy === 'delta') && previous?.length === bytes.length && previous.arch && sameArchitecture(a, previous.arch);
    const trainer = new Trainer(a, bytes, tcfg, job.weights ?? (warm ? previous.weights : null));
    try {
      await trainer.restore(job.optimizer);
      const tested = [...new Set(c.auto ? [c.precision, 'INT4', 'INT2', ...(c.profile === 'Fast' ? [] : ['INT16', 'FP16', 'FP32', 'Mixed'])] : [c.precision])];
      let score = job.score ?? Infinity, errors = job.errors ?? Infinity, reason, lastMeasured = job.lastMeasured ?? -1, lastBefore;
      const target = Math.max(0, Math.min(modelBudget(c, bytes.length), state.best ? state.best.size - RECORD - 1 : Infinity));
      if (c.auto && !job.step && !warm && i > 0 && minimum > target) {
        const packing = await estimatePacking(a, bytes.length, 'INT2', await trainer.weights());
        if (packing.optimistic > target) {
          finish('Даже оптимистичная оценка после энтропийного сжатия превышает лимит', packing); state.queue.shift(); continue;
        }
      }
      const evaluate = async (weights, before, types) => {
        emit({type: 'phase', phase: 'quantization', i});
        for (const precision of types) {
          if (modelSize(a, bytes.length, precision).bytes > 12 * 1024 ** 2) continue;
          if (precision !== types[0] && clock() >= deadline) break;
          if (await control(() => makeState(job, trainer)) === 'skip') { reason = 'Пропущен пользователем'; return; }
          const measured = await candidate(bytes, hash, previous, c, a, weights, precision, index, overhead,
            {i, step: job.step, loss: job.loss, monitorLoss: job.monitorLoss, trainMs: job.trainMs, lr: job.currentLR, batch: job.batch, seed: tcfg.seed, before, incumbent: state.best?.size}, emit);
          errors = Math.min(errors, measured.errors);
          if (measured.result) {
            score = Math.min(score, measured.result.size);
            if (cascade && (!state.cascadeBase || measured.result.size < state.cascadeBase.size)) state.cascadeBase = measured.result;
            if (!state.best || measured.result.size < state.best.size) {
              state.best = {...measured.result, warm: {arch: a, weights, length: bytes.length}};
              emit({type: 'best', size: state.best.size, i, step: job.step});
            }
          }
        }
        lastMeasured = job.lastMeasured = job.step;
      };
      while (job.step < job.limit && clock() < deadline) {
        await yieldEvents();
        if (await control(() => makeState(job, trainer)) === 'skip') { reason = 'Пропущен пользователем'; break; }
        const start = performance.now(), lr = job.currentLR = learningRate(job, c);
        const loss = await trainer.train(job.step, lr, job.hardRows);
        if (!Number.isFinite(loss)) { reason = 'Нечисловой loss'; break; }
        job.step++; job.loss = loss; job.trainMs = (job.trainMs ?? 0) + performance.now() - start;
        const show = job.step === 1 || job.step % 8 === 0 || job.step === job.limit;
        if (!show) continue;
        const weights = await trainer.weights();
        const preview = parseModel(serializeModel(a, bytes.length, c.precision, weights), bytes.length);
        const max = Math.min(bytes.length, 4096), prediction = predict(preview, bytes.length, 0, max), original = bytes.slice(0, max);
        const metrics = accuracy(original, prediction);
        const fp = await trainer.evaluate(0, max);
        const before = lastBefore = {...accuracy(original, fp.prediction), sampled: max < bytes.length};
        job.monitorLoss = fp.loss;
        const plateau = updatePlateau(job, fp.loss);
        if (tcfg.focusPercent && tcfg.batch < shape.rows) {
          const offset = Math.floor((bytes.length - max) * (((job.step * 2654435761) >>> 0) / 2 ** 32));
          const focused = offset ? predict(preview, bytes.length, offset, offset + max) : prediction;
          job.hardRows = hardExamples(bytes.subarray(offset, offset + max), focused, a.group, offset);
        }
        emit({type: 'training', i, step: job.step, limit: job.limit, loss, lr, speed: job.step * 1000 / job.trainMs,
          ...metrics, before, precision: c.precision, monitorLoss: fp.loss, hardRows: job.hardRows?.length ?? 0, original, prediction, sampled: max < bytes.length, remaining: Math.max(0, deadline - clock()), memory: trainer.memory,
          architecture: a, parameters: shape.params});
        const exactPreview = c.strategy === 'pure' && !metrics.incorrectBytes;
        const boundary = job.step === job.limit || plateau || clock() >= deadline;
        if ((exactPreview && !job.exactMeasured) || boundary || job.step % 24 === 0 || (job.step === 1 && !c.auto)) {
          await evaluate(weights, before, boundary || exactPreview ? tested : tested.slice(0, 1));
          if (exactPreview && Number.isFinite(score)) job.exactMeasured = true;
          if (reason) break;
          if (exactPreview && Number.isFinite(score) && !c.auto) { reason = 'Точное восстановление'; break; }
        }
        if (plateau) { reason = 'Плато после снижения LR'; break; }
      }
      if (!reason && job.step && job.step !== lastMeasured) {
        if (!lastBefore || job.step % 8 !== 0) {
          const end = Math.min(bytes.length, 4096), fp = await trainer.evaluate(0, end);
          lastBefore = {...accuracy(bytes.subarray(0, end), fp.prediction), sampled: end < bytes.length};
        }
        await evaluate(await trainer.weights(), lastBefore, tested);
      }
      if (!reason && !state.phase && c.auto && job.step > 0 && job.step < c.steps && clock() < deadline) {
          state.pool.push({...job, weights: await trainer.weights(), optimizer: await trainer.checkpoint(), score, errors});
          const cap = Math.ceil(c.candidates / 2), rank = (a, b) => a.score - b.score || a.errors - b.errors;
          const estimatedTrainerBytes = j => j.weights.reduce((n, w) => n + 12 * w.length, 0);
          state.pool.sort(rank);
          while (state.pool.length > cap || state.pool.reduce((n, j) => n + estimatedTrainerBytes(j), 0) > c.memory * 1024 ** 2 / 4) {
            const dropped = state.pool.pop();
            emit({type: 'candidateEnd', i: dropped.i, step: dropped.step, architecture: dropped.a, reason: 'Не прошёл отбор в следующий раунд'});
          }
      }
      finish(reason ?? (clock() >= deadline ? 'Лимит времени' : c.auto && !state.phase && job.step < c.steps ? 'Первичный раунд завершён' : 'Лимит шагов'), {size: Number.isFinite(score) ? score : undefined});
    } catch (error) {
      if (error.name === 'Stopped' || error.name === 'AbortError') throw error;
      finish(error.message || 'Ошибка кандидата');
    } finally { trainer.dispose(); }
    state.queue.shift();
  }
  if (clock() >= deadline && c.strategy !== 'classical') for (const job of state.queue) emit({type: 'candidateEnd', i: job.i, step: job.step, architecture: job.a, reason: 'Лимит времени до запуска'});
  if (cascade && state.cascadeBase?.metrics.incorrectBytes && clock() < finalDeadline) {
    try {
      const base = state.cascadeBase, prediction = predict(parseModel(base.full, bytes.length), bytes.length);
      const target = xor(bytes, prediction);
      const architecture = {...c.architecture, hidden: [8], activation: 'relu', encoding: 'binary', output: 'bits', group: 1};
      const extra = await searchBlock(target, await digest(target), {...c, cascade: false, strategy: 'xor', inherit: false, architecture, steps: Math.min(32, c.steps), candidates: 1},
        {...ctx, deadline: finalDeadline, baseline: undefined, resume: undefined, previous: undefined, control: () => control(),
          emit: e => { if (e.type === 'candidateEnd') emit({...e, stage: 'residual'}); }});
      const full = wrapCascade(base.full, extra.full), model = parseCascade(full, bytes.length);
      const stored = await bestCompression(full), corrected = predictCascade(model, bytes.length), metrics = accuracy(bytes, corrected);
      const size = RECORD + stored.data.length + extra.data.length;
      const cap = c.auto ? modelBudget(c, bytes.length) : c.modelKB * 1024;
      const record = {...extra.record, hash, codec: CASCADE, modelLength: stored.data.length, modelCompression: stored.compression, fullModelLength: full.length};
      const info = {...extra.metrics, ...metrics, before: undefined, precision: model.precision, architecture: base.metrics.architecture, index,
        stage: 'cascade', serializedModel: full.length, storedModel: stored.data.length, modelBudget: cap, size, method: blockCodec(record)};
      if (stored.data.length <= cap && full.length <= 12 * 1024 ** 2) {
        const restored = await decodeRecord(record, stored.data, extra.data);
        if (!equal(restored.bytes, bytes)) throw Error('Каскад не проходит побайтовую проверку');
        emit({type: 'candidate', ...info, valid: true});
        if (!state.best || size < state.best.size) { state.best = {record, size, model: stored.data, full, data: extra.data, metrics: info}; emit({type: 'best', size, stage: 'cascade'}); }
      } else emit({type: 'candidate', ...info, valid: false, rejectedReason: 'Каскад превышает бюджет модели'});
    } catch (error) {
      if (error.name === 'Stopped' || error.name === 'AbortError') throw error;
      emit({type: 'candidateEnd', i: 0, stage: 'cascade', reason: error.message});
    }
  }
  const best = state.best;
  if (!best) throw new NoCandidate(c.strategy);
  emit({type: 'phase', phase: 'verify'});
  const t = performance.now();
  const restored = await decodeRecord(best.record, best.model, best.data, previous?.full);
  if (!equal(restored.bytes, bytes)) throw Error('Блок не совпадает с оригиналом');
  return {...best, elapsed: performance.now() - startedAt, decodeMs: performance.now() - t, baseline: baseline.sizes,
    preview: {original: bytes.slice(0, 4096), prediction: restored.predicted?.slice(0, 4096)}};
}

export class NoCandidate extends Error {
  constructor(strategy) {
    super(strategy === 'pure' ? 'Pure Neural: не достигнуто точное совпадение. Увеличьте бюджет, измените архитектуру или выберите Hybrid Auto.' : 'Не найден допустимый нейронный блок в заданном бюджете');
  }
}

export async function searchWithProfile(bytes, hash, c, ctx) {
  if (c.profile !== 'Auto' || c.strategy === 'classical') return searchBlock(bytes, hash, c, ctx);
  const {clock = () => performance.now(), emit = () => {}, control, resume} = ctx;
  const started = clock(), elapsed = resume?.profileElapsed ?? 0;
  const deadline = Math.min(ctx.deadline ?? Infinity, started + Math.max(0, c.blockSeconds * 1000 - elapsed));
  const baseline = await measureClassical(bytes, hash, emit);
  let fallback, verified = resume?.verified;
  for (let level = resume?.profileLevel ?? 0; level < autoLevels.length; level++) {
    if (clock() >= deadline) break;
    const profile = autoLevels[level], [steps, candidates, blockSeconds] = profiles[profile];
    emit({type: 'profileLevel', profile, level});
    const stage = {...c, profile, steps: Math.min(c.steps, steps), candidates: Math.min(c.candidates, candidates), blockSeconds: Math.min(c.blockSeconds, blockSeconds)};
    try {
      const result = await searchBlock(bytes, hash, stage, {...ctx, baseline, deadline,
        resume: level === resume?.profileLevel ? resume.searchState : undefined,
        emit: event => emit({...event, profile, profileLevel: level}),
        control: snapshot => control?.(async () => ({profileLevel: level, profileElapsed: elapsed + clock() - started, searchState: await snapshot(), verified}))});
      if (isNeural(result.record.codec)) {
        if (!verified || result.size < verified.size) verified = {...result, profile};
        if (c.strategy !== 'pure' || result.size + (ctx.overhead ?? 0) < bytes.length) return {...verified, elapsed: elapsed + clock() - started};
      } else fallback = result;
    } catch (e) { if (!(e instanceof NoCandidate)) throw e; }
  }
  if (verified) return {...verified, elapsed: elapsed + clock() - started};
  if (c.strategy !== 'hybrid') throw new NoCandidate(c.strategy);
  fallback ??= await searchBlock(bytes, hash, c, {...ctx, baseline, deadline, resume: undefined});
  return {...fallback, elapsed: elapsed + clock() - started, profile: 'fallback'};
}
