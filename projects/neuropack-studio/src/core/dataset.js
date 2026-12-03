// SPDX-License-Identifier: GPL-3.0-or-later
import {features, Q} from './architecture.js';

export function rng(seed) {
  let x = seed >>> 0;
  return () => {
    x = (x + 0x9e3779b9) >>> 0;
    let t = Math.imul(x ^ x >>> 16, 0x21f0aaad);
    t = Math.imul(t ^ t >>> 15, 0x735a2d97);
    return ((t ^ t >>> 15) >>> 0) / 2 ** 32;
  };
}

export function trainingBatch(bytes, a, shape, seed, step, size, hardRows, focusPercent = 0) {
  const n = Math.min(size, shape.rows), d = shape.widths[0], o = shape.widths.at(-1);
  const input = new Float32Array(n * d), labels = new Float32Array(n * o), mask = new Float32Array(n * o);
  const random = rng(seed ^ Math.imul(step + 1, 0x85ebca6b));
  const focus = hardRows?.length && Math.floor(n * focusPercent / 100);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const row = n === shape.rows ? i : i < focus ? hardRows[Math.floor(random() * hardRows.length)] : Math.floor(random() * shape.rows);
    features(a, shape, row, input, i * d, 1 / Q);
    if (a.output === 'class') labels[i * o + bytes[row]] = 1;
    else for (let j = 0; j < a.group && row * a.group + j < bytes.length; j++) for (let bit = 0; bit < 8; bit++) {
      const p = i * o + j * 8 + bit;
      labels[p] = bytes[row * a.group + j] >> bit & 1;
      mask[p] = 1; count++;
    }
  }
  return {n, input, labels, mask, count};
}

export function hardExamples(original, predicted, group, offset = 0, limit = 8192) {
  const rows = [];
  let last = -1, count = 0;
  const random = rng(offset ^ original.length);
  for (let i = 0; i < original.length; i++) if (original[i] !== predicted[i]) {
    const row = Math.floor((offset + i) / group);
    if (row === last) continue;
    last = row;
    if (++count <= limit) rows.push(row);
    else {
      const slot = Math.floor(random() * count);
      if (slot < limit) rows[slot] = row;
    }
  }
  return Uint32Array.from(rows);
}
