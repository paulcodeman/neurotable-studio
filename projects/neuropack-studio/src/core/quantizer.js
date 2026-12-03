// SPDX-License-Identifier: GPL-3.0-or-later
import {view} from './bytes.js';
import {Q} from './architecture.js';

export const precisions = ['FP32', 'FP16', 'INT16', 'INT8', 'INT4', 'INT2', 'Mixed'];
const bits = [32, 16, 16, 8, 4, 2];
const maximum = [0, 0, 32767, 127, 7, 1];
export const tensorPrecision = (precision, i) => precision === 6 ? (i % 2 ? 2 : 4) : precision;
export const tensorBytes = (n, q) => Math.ceil(n * bits[q] / 8) + (q >= 2 ? 4 : 0);
const roundEven = x => { const base = Math.floor(x), f = x - base; return base + +(f > .5 || (f === .5 && base % 2 === 1)); };

export function fromHalf(word) {
  const exp = word >> 10 & 31, frac = word & 1023;
  const abs = exp === 0 ? frac * 2 ** -24 : exp === 31 ? (frac ? NaN : Infinity) : (1024 + frac) * 2 ** (exp - 25);
  return word & 32768 ? -abs : abs;
}
export function toHalf(value) {
  const sign = value < 0 || Object.is(value, -0) ? 32768 : 0, x = Math.abs(value);
  if (Number.isNaN(x)) return sign | 0x7e00;
  if (x >= 65520) return sign | 0x7c00;
  if (x < 2 ** -14) return sign | roundEven(x * 2 ** 24);
  let exp = Math.floor(Math.log2(x));
  if (x < 2 ** exp) exp--;
  return sign | (((exp + 15) << 10) + roundEven((x / 2 ** exp - 1) * 1024));
}

export function packTensor(values, q) {
  const bytes = new Uint8Array(tensorBytes(values.length, q)), d = view(bytes);
  let peak = 0;
  for (const x of values) {
    if (!Number.isFinite(x) || Math.abs(x) > 63.99) throw Error('Вес вне допустимого диапазона');
    peak = Math.max(peak, Math.abs(x));
  }
  const scale = q >= 2 ? Math.fround(peak / maximum[q]) || 1 : 1;
  if (q >= 2) d.setFloat32(0, scale, true);
  for (let i = 0; i < values.length; i++) {
    if (q === 0) d.setFloat32(4 * i, values[i], true);
    else if (q === 1) d.setUint16(2 * i, toHalf(values[i]), true);
    else {
      const width = bits[q], v = Math.max(-maximum[q], Math.min(maximum[q], Math.round(values[i] / scale)));
      if (width === 16) d.setInt16(4 + 2 * i, v, true);
      else bytes[4 + (i * width >> 3)] |= (v & (2 ** width - 1)) << (i * width & 7);
    }
  }
  return bytes;
}

export function unpackTensor(bytes, n, q) {
  if (bytes.length !== tensorBytes(n, q)) throw Error('Неверная длина тензора');
  const d = view(bytes), scale = q >= 2 ? d.getFloat32(0, true) : 1, width = bits[q];
  if (!(scale > 0 && scale <= 64)) throw Error('Неверный scale');
  const rest = n * width & 7;
  if (rest && bytes.at(-1) >> rest) throw Error('Ненулевой padding весов');
  const result = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let v;
    if (q === 0) v = d.getFloat32(i * 4, true);
    else if (q === 1) v = fromHalf(d.getUint16(i * 2, true));
    else {
      let code = width === 16 ? d.getInt16(4 + 2 * i, true) : bytes[4 + (i * width >> 3)] >> (i * width & 7) & (2 ** width - 1);
      if (width < 16 && code >= 2 ** (width - 1)) code -= 2 ** width;
      if (Math.abs(code) > maximum[q]) throw Error('Недопустимый код веса');
      v = code * scale;
    }
    if (!Number.isFinite(v) || Math.abs(v) > 64) throw Error('Повреждённые веса');
    result[i] = Math.round(v * Q);
  }
  return result;
}
