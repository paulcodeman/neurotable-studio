// SPDX-License-Identifier: GPL-3.0-or-later
import {activations, encodings, outputs, groups, Q, MAX_MACS, layout, modelCost, features, wave} from './architecture.js';
import {precisions, tensorBytes, tensorPrecision, packTensor, unpackTensor} from './quantizer.js';
import {MAX_MODEL, view} from './bytes.js';

const count = s => s.reduce((a, b) => a * b, 1);
export function modelSize(a, length, precision) {
  const q = precisions.indexOf(precision), shape = layout(a, length);
  if (q < 0) throw Error('Неизвестная точность');
  const weights = shape.tensors.reduce((n, s, i) => n + tensorBytes(count(s), tensorPrecision(q, i)), 0);
  return {bytes: weights + 6 + a.hidden.length * 2, weights, params: shape.params};
}
export function serializeModel(a, length, precision, weights) {
  const shape = layout(a, length), q = precisions.indexOf(precision), total = modelSize(a, length, precision).bytes;
  if (modelCost(shape) > MAX_MACS || total > MAX_MODEL || weights.length !== shape.tensors.length) throw Error('Модель превышает лимит');
  const b = new Uint8Array(total), d = view(b);
  b.set([activations.indexOf(a.activation), encodings.indexOf(a.encoding), outputs.indexOf(a.output), groups.indexOf(a.group), a.hidden.length, q]);
  a.hidden.forEach((n, i) => d.setUint16(6 + i * 2, n, true));
  let p = 6 + a.hidden.length * 2;
  weights.forEach((w, i) => {
    if (w.length !== count(shape.tensors[i])) throw Error('Неверная форма тензора');
    const packed = packTensor(w, tensorPrecision(q, i));
    b.set(packed, p); p += packed.length;
  });
  return b;
}

export function parseModel(b, length) {
  const [activation, encoding, output, group, layers, q] = b;
  if (!(layers >= 1 && layers <= 8) || !(q >= 0 && q < precisions.length) || b.length < 6 + layers * 2 || b.length > MAX_MODEL) throw Error('Недопустимый заголовок модели');
  const d = view(b), a = {activation: activations[activation], encoding: encodings[encoding], output: outputs[output], group: groups[group],
    hidden: Array.from({length: layers}, (_, i) => d.getUint16(6 + i * 2, true))};
  const shape = layout(a, length), size = modelSize(a, length, precisions[q]);
  if (modelCost(shape) > MAX_MACS || size.bytes !== b.length) throw Error('Недопустимый размер или стоимость inference');
  let p = 6 + layers * 2;
  const weights = shape.tensors.map((s, i) => {
    const n = count(s), type = tensorPrecision(q, i), end = p + tensorBytes(n, type);
    const values = unpackTensor(b.subarray(p, end), n, type);
    p = end; return values;
  });
  return {a, shape, weights, precision: precisions[q], size};
}

function activate(x, type) {
  if (type === 'relu') return Math.max(0, x);
  if (type === 'leaky') return x < 0 ? Math.round(x / 8) : x;
  if (type === 'siren') return wave(Math.round(x * 312911 / Q)); // approx. 30 / (2π) turns
  const a = Math.abs(x);
  if (a >= 3 * Q) return Math.sign(x) * Q;
  // Q16 rational approximation x(27+x²)/(27+9x²), clamped at |x|=3.
  const square = Math.round(x * x / Q);
  return Math.round(x * (27 * Q + square) / (27 * Q + 9 * square));
}

export function predict(model, length, from = 0, until = length, confidence) {
  const {a, shape, weights} = model, {widths} = shape;
  if (!Number.isInteger(from) || !Number.isInteger(until) || from < 0 || until > length || from > until) throw Error('Диапазон inference');
  const work = widths.map(n => new Float64Array(n)), out = new Uint8Array(until - from);
  for (let row = Math.floor(from / a.group); row < Math.ceil(until / a.group); row++) {
    features(a, shape, row, work[0]);
    for (let k = 1; k < widths.length; k++) {
      const input = work[k - 1], values = work[k], w = weights[2 * k - 2], bias = weights[2 * k - 1];
      for (let j = 0; j < values.length; j++) values[j] = bias[j] * Q;
      for (let i = 0; i < input.length; i++) for (let j = 0; j < values.length; j++) values[j] += input[i] * w[i * values.length + j];
      if (k < widths.length - 1) for (let j = 0; j < values.length; j++) {
        const x = Math.max(-8 * Q, Math.min(8 * Q, Math.round(values[j] / Q)));
        values[j] = activate(x, a.activation);
      }
    }
    const logits = work.at(-1), base = row * a.group;
    if (a.output === 'class') {
      let best = 0;
      for (let j = 1; j < 256; j++) if (logits[j] > logits[best]) best = j;
      out[base - from] = best;
      if (confidence) {
        let second = -Infinity;
        for (let j = 0; j < 256; j++) if (j !== best) second = Math.max(second, logits[j]);
        confidence[base - from] = logits[best] - second;
      }
    } else for (let i = Math.max(0, from - base); i < Math.min(a.group, until - base); i++) {
      let byte = 0, margin = Infinity;
      for (let j = 0; j < 8; j++) {
        const score = logits[i * 8 + j]; byte |= +(score >= 0) << j;
        if (confidence) margin = Math.min(margin, Math.abs(score));
      }
      out[base + i - from] = byte;
      if (confidence) confidence[base + i - from] = margin;
    }
  }
  return out;
}
