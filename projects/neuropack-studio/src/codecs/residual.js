// SPDX-License-Identifier: GPL-3.0-or-later
import {xor} from '../core/bytes.js';
import {compress, decompress} from './classical.js';
import {encodeECC, decodeECC, encodeECCSoft, decodeECCSoft, STRIPE, MAX_PARITY, MAX_SOFT_BLOCK} from './reedSolomon.js';

export const correctionNames = ['—', 'XOR', 'XOR · Sparse', 'XOR · RLE', 'XOR · Mask', 'Reed–Solomon', 'RS · Erasures'];
function putVar(out, n) {
  while (n >= 128) { out.push(n % 128 + 128); n = Math.floor(n / 128); }
  out.push(n);
}
function getVar(b, cursor) {
  let n = 0;
  for (let step = 0; step < 4 && cursor.p < b.length; step++) {
    const x = b[cursor.p++]; n += (x & 127) * 128 ** step;
    if (!(x & 128) && (!step || x)) return n;
    if (!(x & 128)) break;
  }
  throw Error('Некорректный VarInt');
}
function variants(diff) {
  const sparse = [], rle = [], mask = new Uint8Array(Math.ceil(diff.length / 8));
  const values = [];
  let last = -1;
  for (let i = 0; i < diff.length; i++) if (diff[i]) {
    putVar(sparse, i - last); sparse.push(diff[i]); last = i;
    mask[i >> 3] |= 1 << (i & 7); values.push(diff[i]);
  }
  for (let i = 0; i < diff.length;) {
    let j = i + 1;
    while (j < diff.length && diff[j] === diff[i]) j++;
    putVar(rle, j - i); rle.push(diff[i]); i = j;
  }
  const masked = new Uint8Array(mask.length + values.length);
  masked.set(mask); masked.set(values, mask.length);
  return [diff, Uint8Array.from(sparse), Uint8Array.from(rle), masked];
}
export async function bestCompression(payload, ids = [0, 1, 2, 3]) {
  let data = payload, compression = 0;
  if (payload.length) for (const id of ids) if (id) {
    const stored = await compress(payload, id);
    if (stored.length < data.length) { data = stored; compression = id; }
  }
  return {data, compression};
}
export async function chooseCorrection(original, predicted, errors, strategy, parity, ids, confidence) {
  if (!errors) return {code: 0, data: new Uint8Array(), compression: 0};
  if (strategy === 'pure') return null;
  const all = [];
  if (strategy !== 'ecc') variants(xor(original, predicted)).forEach((data, i) => all.push({code: i + 1, data}));
  if (strategy === 'ecc' || strategy === 'hybrid' || strategy === 'delta') {
    const data = encodeECC(original, predicted, parity);
    if (data) all.push({code: 5, data});
    const soft = confidence && encodeECCSoft(original, predicted, confidence, parity);
    if (soft) all.push({code: 6, data: soft});
  }
  let best = null;
  const alternatives = [];
  for (const item of all) {
    const packed = await bestCompression(item.data, ids);
    alternatives.push({code: item.code, compression: packed.compression, bytes: packed.data.length});
    if (!best || packed.data.length < best.data.length) best = {code: item.code, ...packed};
  }
  return best && {...best, alternatives};
}

export async function applyCorrection(predicted, packed, code, compression, confidence) {
  const n = predicted.length;
  if (code === 0) {
    if (packed.length || compression) throw Error('Поправки запрещены для этого блока');
    return predicted;
  }
  const stripes = Math.ceil(n / STRIPE);
  const limits = [0, n, n * 2, n * 2, n + Math.ceil(n / 8), stripes * (1 + MAX_PARITY), n <= MAX_SOFT_BLOCK ? stripes * (2 + MAX_PARITY) : 0];
  if (!limits[code]) throw Error('Неизвестный тип поправок');
  const b = await decompress(packed, compression, limits[code], code === 1);
  if (code === 1) return xor(predicted, b);
  if (code === 5) return decodeECC(predicted, b);
  if (code === 6) return decodeECCSoft(predicted, b, confidence);
  const out = predicted.slice(), cursor = {p: 0};
  const bad = () => { throw Error('Повреждённые поправки XOR'); };
  if (code === 2) {
    let index = -1;
    while (cursor.p < b.length) {
      const delta = getVar(b, cursor); index += delta;
      const value = b[cursor.p++];
      if (!delta || index >= n || !value) bad();
      out[index] ^= value;
    }
  } else if (code === 3) {
    let index = 0;
    while (cursor.p < b.length) {
      const count = getVar(b, cursor), value = b[cursor.p++];
      if (!count || index + count > n || value === undefined) bad();
      for (let i = 0; i < count; i++) out[index++] ^= value;
    }
    if (index !== n) bad();
  } else {
    let p = Math.ceil(n / 8);
    if (p > b.length || (n % 8 && b[p - 1] >> (n % 8))) bad();
    for (let i = 0; i < n; i++) if (b[i >> 3] >> (i & 7) & 1) {
      if (!b[p]) bad();
      out[i] ^= b[p++];
    }
    if (p !== b.length) bad();
  }
  return out;
}
