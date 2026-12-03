// SPDX-License-Identifier: GPL-3.0-or-later
import {MAX_BLOCK} from './bytes.js';

export const activations = ['relu', 'leaky', 'tanh', 'siren'];
export const encodings = ['normalized', 'binary', 'fourier', 'multilevel', 'combined'];
export const outputs = ['bits', 'group', 'class'];
export const groups = [1, 4, 8, 16, 32, 64, 128, 256];
export const Q = 65536;
export const MAX_MACS = 100_000_000;

export function layout(a, length) {
  if (!Number.isInteger(length) || length < 1 || length > MAX_BLOCK || !activations.includes(a.activation) ||
    !encodings.includes(a.encoding) || !outputs.includes(a.output) || !groups.includes(a.group) ||
    (a.output !== 'group' && a.group !== 1) || !Array.isArray(a.hidden) || a.hidden.length < 1 || a.hidden.length > 8 ||
    a.hidden.some(n => !Number.isInteger(n) || n < 8 || n > 512)) throw Error('Недопустимая архитектура');
  const rows = Math.ceil(length / a.group), bits = Math.max(1, 32 - Math.clz32(rows - 1));
  const coordinates = rows <= Q + 1 ? 1 : 2;
  const inputs = {normalized: coordinates, binary: bits, fourier: 8 + bits, multilevel: Math.ceil(bits / 4), combined: coordinates + bits + 8}[a.encoding];
  const widths = [inputs, ...a.hidden, a.output === 'class' ? 256 : 8 * a.group];
  const tensors = [], macs = widths.slice(1).reduce((total, n, i) => {
    tensors.push([widths[i], n], [n]);
    return total + widths[i] * n;
  }, 0);
  return {rows, bits, coordinates, widths, tensors, macs, params: macs + widths.slice(1).reduce((a, b) => a + b, 0)};
}

// Periodic sine approximation, phase in turns. Integer multiplication stays exact.
export function wave(phase) {
  phase = (phase % Q + Q) % Q;
  const half = Q / 2, x = phase % half;
  const prod = x * (half - x);
  return (phase < half ? 1 : -1) * Math.round(Q * 16 * prod / (5 * half * half - 4 * prod));
}
export function features(a, shape, index, out, start = 0, scale = 1) {
  const {coordinates, bits, rows} = shape;
  let p = start;
  const put = x => { out[p++] = x * scale; };
  if (a.encoding === 'normalized' || a.encoding === 'combined') {
    if (coordinates === 1) put(Math.round(index * Q / Math.max(1, rows - 1)));
    else { put(index & 65535); put(Math.floor(index / Q) * 1024); }
  }
  if (['binary', 'fourier', 'combined'].includes(a.encoding)) for (let i = 0; i < bits; i++) put(index >> i & 1 ? Q : -Q);
  if (a.encoding === 'fourier' || a.encoding === 'combined') for (let i = 0; i < 4; i++) {
    const phase = Math.floor(index * (Q * 2 ** i) / rows);
    put(wave(phase)); put(wave(phase + Q / 4));
  }
  if (a.encoding === 'multilevel') for (let i = 0; i < bits; i += 4) put(((index >> i & 15) * 2 - 15) * 4096);
  return out;
}

export function modelCost(shape) {
  return shape.macs * shape.rows;
}
