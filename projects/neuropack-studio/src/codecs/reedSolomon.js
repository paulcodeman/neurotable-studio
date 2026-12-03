// SPDX-License-Identifier: GPL-3.0-or-later
// Shortened RS syndrome code over GF(256), primitive polynomial x⁸+x⁴+x³+x²+1.
const exp = new Uint8Array(510), log = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  exp[i] = exp[i + 255] = x; log[x] = i;
  x <<= 1; if (x & 256) x ^= 0x11d;
}
const mul = (a, b) => a && b ? exp[log[a] + log[b]] : 0;
const div = (a, b) => {
  if (!b) throw Error('ECC: деление на ноль');
  return a ? exp[log[a] + 255 - log[b]] : 0;
};
const fail = () => { throw Error('ECC: превышена корректирующая способность'); };
export const STRIPE = 223, MAX_PARITY = 32;
export const MAX_SOFT_BLOCK = 256 * 1024;

export function syndromes(bytes, parity) {
  if (bytes.length < 1 || !Number.isInteger(parity) || parity < 0 || parity > MAX_PARITY || bytes.length + parity > 255) throw Error('ECC: недопустимое кодовое слово');
  const out = new Uint8Array(parity);
  for (let k = 0; k < parity; k++) for (let i = 0; i < bytes.length; i++) out[k] ^= mul(bytes[i], exp[i * k % 255]);
  return out;
}

function locator(s) {
  let c = [1], b = [1], l = 0, distance = 1, last = 1;
  for (let k = 0; k < s.length; k++) {
    let d = s[k];
    for (let j = 1; j <= l; j++) d ^= mul(c[j] ?? 0, s[k - j]);
    if (!d) { distance++; continue; }
    const saved = c.slice(), factor = div(d, last);
    for (let i = 0; i < b.length; i++) c[i + distance] = (c[i + distance] ?? 0) ^ mul(factor, b[i]);
    if (2 * l <= k) { l = k + 1 - l; b = saved; distance = 1; last = d; }
    else distance++;
  }
  return Array.from({length: l + 1}, (_, i) => c[i] ?? 0);
}

export function correct(predicted, target, erasures = []) {
  const actual = syndromes(predicted, target.length), s = actual.map((v, i) => v ^ target[i]);
  const known = new Set(erasures);
  if (known.size !== erasures.length || known.size > s.length || erasures.some(i => !Number.isInteger(i) || i < 0 || i >= predicted.length)) fail();
  if (!s.some(Boolean)) return predicted.slice();
  let filtered = s;
  for (const i of known) {
    const x = exp[i];
    filtered = filtered.subarray(1).map((v, j) => v ^ mul(x, filtered[j]));
  }
  const poly = locator(filtered), unknown = poly.length - 1, positions = [...known];
  if (2 * unknown + known.size > s.length) fail();
  for (let i = 0; i < predicted.length && unknown; i++) {
    let v = 0;
    for (const coefficient of poly) v = mul(v, exp[i]) ^ coefficient;
    if (!v && !known.has(i)) positions.push(i);
  }
  if (positions.length !== unknown + known.size || !positions.length) fail();
  // Solve the Vandermonde system for magnitudes; at most 32 columns.
  const n = positions.length, matrix = Array.from({length: n}, (_, k) => [...positions.map(i => exp[i * k % 255]), s[k]]);
  for (let k = 0; k < n; k++) {
    const pivot = matrix.findIndex((row, i) => i >= k && row[k]);
    if (pivot < 0) fail();
    [matrix[k], matrix[pivot]] = [matrix[pivot], matrix[k]];
    const scale = matrix[k][k];
    for (let j = k; j <= n; j++) matrix[k][j] = div(matrix[k][j], scale);
    for (let i = 0; i < n; i++) if (i !== k) {
      const factor = matrix[i][k];
      for (let j = k; j <= n; j++) matrix[i][j] ^= mul(factor, matrix[k][j]);
    }
  }
  const out = predicted.slice();
  for (let i = 0; i < n; i++) out[positions[i]] ^= matrix[i][n];
  if (syndromes(out, target.length).some((v, i) => v !== target[i])) fail();
  return out;
}

export function encodeECC(original, predicted, max = MAX_PARITY) {
  const out = [];
  for (let i = 0; i < original.length; i += STRIPE) {
    const bytes = original.subarray(i, i + STRIPE);
    let errors = 0;
    for (let j = 0; j < bytes.length; j++) errors += +(bytes[j] !== predicted[i + j]);
    if (errors * 2 > max) return null;
    out.push(errors * 2, ...syndromes(bytes, errors * 2));
  }
  return Uint8Array.from(out);
}

export function decodeECC(predicted, payload) {
  const out = new Uint8Array(predicted.length);
  let p = 0;
  for (let i = 0; i < predicted.length; i += STRIPE) {
    const count = payload[p++];
    if (count === undefined || count > MAX_PARITY || count % 2 || p + count > payload.length) fail();
    const source = predicted.subarray(i, i + STRIPE);
    out.set(count ? correct(source, payload.subarray(p, p + count)) : source, i);
    p += count;
  }
  if (p !== payload.length) fail();
  return out;
}

const leastConfident = confidence => Array.from(confidence.keys()).sort((a, b) => confidence[a] - confidence[b] || a - b);

export function encodeECCSoft(original, predicted, confidence, max = MAX_PARITY) {
  if (original.length > MAX_SOFT_BLOCK || confidence.length !== original.length) return null;
  const out = [];
  for (let offset = 0; offset < original.length; offset += STRIPE) {
    const bytes = original.subarray(offset, offset + STRIPE);
    const mismatch = i => bytes[i] !== predicted[offset + i];
    let count = 0, p = 2 * bytes.reduce((sum, _, i) => sum + +mismatch(i), 0);
    if (p) {
      const positions = leastConfident(confidence.subarray(offset, offset + bytes.length));
      let needed = p;
      for (let i = 0; i < Math.min(positions.length, max); i++) {
        needed += mismatch(positions[i]) ? -1 : 1;
        if (needed < p) { count = i + 1; p = needed; }
      }
    }
    if (p > max) return null;
    out.push(count, p, ...syndromes(bytes, p));
  }
  return Uint8Array.from(out);
}

export function decodeECCSoft(predicted, payload, confidence) {
  if (!confidence || confidence.length !== predicted.length || predicted.length > MAX_SOFT_BLOCK) fail();
  const out = new Uint8Array(predicted.length);
  let i = 0;
  for (let offset = 0; offset < predicted.length; offset += STRIPE) {
    const source = predicted.subarray(offset, offset + STRIPE), count = payload[i++], p = payload[i++];
    if (p === undefined || count > p || count > source.length || p > MAX_PARITY || (p - count) % 2 || i + p > payload.length) fail();
    const erasures = count ? leastConfident(confidence.subarray(offset, offset + source.length)).slice(0, count) : [];
    out.set(p ? correct(source, payload.subarray(i, i + p), erasures) : source, offset);
    i += p;
  }
  if (i !== payload.length) fail();
  return out;
}
