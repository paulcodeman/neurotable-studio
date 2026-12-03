// SPDX-License-Identifier: GPL-3.0-or-later
import {encodeArchive, IncompleteArchive, verifiedPrefix} from '../core/archiveEncoder.js';
import {NeuroPack} from '../runtime/NeuroPack.js';
import {accuracy} from '../core/bytes.js';
import {isNeural, RECORD} from '../core/format.js';
import {chooseBackend} from '../core/trainer.js';
import {loadProject, putProject} from '../storage/projects.js';
import {createControl, Stopped} from './control.js';

let control, busy = false, opened, generated;
const slots = [];
const emit = event => postMessage(event);
function parallel(bytes, hash, config, ctx) {
  let slot = slots.find(s => !s.pending);
  if (!slot) {
    slot = {worker: new Worker(new URL('./block.worker.js', import.meta.url), {type: 'module'})}; slots.push(slot);
  }
  return new Promise((resolve, reject) => {
    slot.pending = true;
    slot.worker.onmessage = ({data: m}) => {
      if (m.event) { ctx.emit(m.event); return; }
      slot.pending = false;
      if (m.error) reject(m.stopped ? new Stopped() : Error(m.error));
      else resolve(m.result);
    };
    slot.worker.onerror = e => {
      e.preventDefault(); slot.pending = false; slot.worker.terminate();
      const index = slots.indexOf(slot); if (index >= 0) slots.splice(index, 1);
      reject(Error(e.message || 'Сбой worker блока'));
    };
    slot.worker.postMessage({action: 'block', bytes, hash, config, index: ctx.index, budget: ctx.deadline - ctx.clock(), overhead: ctx.overhead, resume: ctx.resume});
    if (control.paused) slot.worker.postMessage({action: 'pause'});
  });
}

async function run(m) {
  const checkpoint = m.resume ? await loadProject(m.id) : null;
  if (m.resume && !checkpoint) throw Error('Проект не найден');
  if (checkpoint && m.config && m.config.strategy !== checkpoint.meta.config.strategy) throw Error('При повторе блока нельзя менять стратегию');
  let meta, storage = m.persist !== false, history = checkpoint?.meta.history?.slice() ?? [];
  const save = async (entries, active) => {
    if (storage && meta) try { await putProject(m.id, {...meta, history}, entries, active); }
    catch (e) { storage = false; emit({type: 'storageError', message: e.message}); }
    return storage && !!meta;
  };
  control = createControl(async (snapshot, requested) => {
    if (snapshot) { const {active, ...info} = snapshot; meta = info; if (await save(undefined, active) && requested) emit({type: 'saved', id: m.id, live: true}); }
    else if (requested && await save()) emit({type: 'saved', id: m.id, live: false});
    else if (requested) emit({type: 'storageError', message: 'Контрольная точка ещё недоступна'});
  });
  const result = await encodeArchive(m.file, m.config ?? checkpoint?.meta.config, {resume: checkpoint && {...checkpoint, active: m.retry ? undefined : checkpoint.active},
    clock: control.clock, control: control.check, parallel, expectedHash: m.expectedHash, freshBudget: m.retry, startIndex: m.startIndex, onlyIndex: m.onlyIndex,
    emit: event => {
      if (event.type === 'candidate' || event.type === 'candidateEnd') {
        history = [...history.slice(-499), event];
      }
      emit(event);
    },
    ready: async info => { meta = info; await save(undefined, m.retry ? undefined : checkpoint?.active); },
    block: async (block, info, related) => { meta = info; await save([block, ...related]); },
    failure: async (failure, info) => { meta = info; await save([{index: failure.index, failure: failure.message}]); }});
  if (result.partial) { emit({type: 'singleBlockDone', ...result}); return; }
  if (m.persist !== false) generated = await NeuroPack.open(result.archive);
  emit({type: 'result', ...result, id: m.id, config: m.config ?? checkpoint?.meta.config});
}

self.onmessage = async ({data: m}) => {
  if (['pause', 'resume', 'stop', 'skip', 'save'].includes(m.action)) {
    control?.command(m.action);
    if (m.action !== 'save') for (const slot of slots) if (slot.pending) slot.worker.postMessage({action: m.action});
    return;
  }
  const target = m.generated ? generated : opened;
  if (m.action === 'inspect' && target) {
    try {
      const {bytes, predicted, model} = await target.inspectBlock(m.index);
      emit({type: 'inspected', index: m.index, request: m.request, detail: target.blockInfo(m.index), architecture: model?.a, precision: model?.precision,
        metrics: predicted && accuracy(bytes, predicted), original: bytes.slice(m.offset, m.offset + 4096), prediction: predicted?.slice(m.offset, m.offset + 4096)});
    } catch (error) { emit({type: 'inspectError', message: error.message}); }
    return;
  }
  if (busy) return;
  busy = true;
  try {
    if (m.action === 'run') await run(m);
    else if (m.action === 'open') {
      const archive = await NeuroPack.open(m.file);
      await archive.verify({onProgress: (checked, total) => emit({type: 'openProgress', checked, total})});
      opened = archive;
      const info = opened.getInfo();
      emit({type: 'opened', info, blocks: Array.from({length: info.count}, (_, i) => {
        const b = archive.blockInfo(i); return {index: i, originalBytes: b.length, method: b.method, fallback: !isNeural(b.codec), size: b.modelLength + b.dataLength + RECORD,
          compressedModelBytes: b.modelLength, correctionBytes: isNeural(b.codec) ? b.dataLength : 0, metadataBytes: RECORD, delta: !!b.chain};
      })});
    } else if (m.action === 'extract' && (target || m.archive)) {
      const archive = m.archive ? await NeuroPack.open(m.archive) : target;
      const t = performance.now(), {name, size} = archive.getInfo();
      if (m.handle) {
        const output = await m.handle.createWritable();
        await archive.stream().pipeTo(output);
        emit({type: 'extracted', name, size, elapsed: performance.now() - t});
      } else {
        const blob = await archive.decode();
        emit({type: 'extracted', blob, name, size, recompress: m.recompress, elapsed: performance.now() - t});
      }
    } else if (m.action === 'prefix') {
      const checkpoint = await loadProject(m.id);
      if (!checkpoint) throw Error('Нет сохранённого проекта');
      emit({type: 'prefix', blob: await verifiedPrefix(m.file, checkpoint), name: checkpoint.meta.name});
    } else if (m.action === 'probe') {
      for (const id of ['webgpu', 'webgl', 'cpu']) try { await chooseBackend(id, probe => emit({type: 'backendProbe', ...probe}), false); } catch { /* Per-backend result was emitted. */ }
      emit({type: 'probed'});
    }
  } catch (e) { emit({type: e instanceof Stopped ? 'stopped' : e instanceof IncompleteArchive ? 'incomplete' : 'error', message: e.message, failures: e.failures}); }
  finally { busy = false; control = undefined; for (const s of slots.splice(0)) s.worker.terminate(); }
};
