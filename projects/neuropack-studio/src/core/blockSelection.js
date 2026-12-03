// SPDX-License-Identifier: GPL-3.0-or-later
import {decompress} from '../codecs/classical.js';
import {bestCompression} from '../codecs/residual.js';
import {decodeRecord} from '../runtime/NeuroPack.js';
import {equal, read, xor} from './bytes.js';
import {MAX_CHAIN, NEURAL, NO_REF, RECORD} from './format.js';

export function* blockOrder(count, saved, {startIndex, onlyIndex, activeIndex}) {
  if (onlyIndex !== undefined) { yield onlyIndex; return; }
  if (startIndex === undefined && Number.isInteger(activeIndex) && activeIndex >= 0 && activeIndex < count && !saved.has(activeIndex)) yield activeIndex;
  for (let offset = 0; offset < count; offset++) {
    const index = ((startIndex ?? 0) + offset) % count;
    if (!saved.has(index) && !(startIndex === undefined && index === activeIndex)) yield index;
  }
}

export function chainDepth(saved, index) {
  let depth = 0;
  while ((saved.get(index)?.record.ref ?? NO_REF) !== NO_REF) { depth++; index--; }
  return depth;
}

async function fullModel(saved, index, budget = MAX_CHAIN) {
  const entry = saved.get(index), r = entry?.record, ref = r?.ref ?? NO_REF;
  if (r?.codec !== NEURAL || (ref !== NO_REF && (ref !== index - 1 || budget <= 0))) throw Error('Повреждена зависимость модели');
  const base = ref === NO_REF ? undefined : await fullModel(saved, ref, budget - 1);
  if (base && !r.modelLength) return base;
  const part = await read(entry.payload, 0, r.modelLength);
  const unpacked = await decompress(part, r.modelCompression, r.fullModelLength);
  return base ? xor(unpacked, base) : unpacked;
}

// Keep the next block's original model intact when replacing a base model. Later
// references keep working because the next block still decodes the same weights.
export async function detachDependent(saved, index, replacement) {
  const entry = saved.get(index + 1), r = entry?.record;
  if (r?.ref !== index) return null;
  if (replacement && equal(await fullModel(saved, index), replacement)) return null;
  const model = await fullModel(saved, index + 1);
  const {data, compression} = await bestCompression(model);
  const correction = entry.payload.slice(r.modelLength);
  const record = {...r, ref: NO_REF, chain: 0, modelLength: data.length, modelCompression: compression};
  await decodeRecord(record, data, await read(correction, 0, r.dataLength));
  const payload = new Blob([data, correction]);
  return {...entry, record, payload, metrics: {...entry.metrics, compressedModelBytes: data.length, size: payload.size + RECORD, delta: false}};
}
