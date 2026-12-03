// SPDX-License-Identifier: GPL-3.0-or-later
import {sha256} from '@noble/hashes/sha2.js';

export const MAX_BLOCK = 4 * 1024 ** 2;
export const MAX_BLOCKS = 131072;
export const MAX_MODEL = 12 * 1024 ** 2;
export const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
export const read = async (blob, offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
export const digest = async bytes => new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
export const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
export const hasher = () => sha256.create();
export function equal(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
export function xor(a, b) {
  if (a.length !== b.length) throw Error('Размеры операндов XOR не совпадают');
  return a.map((v, i) => v ^ b[i]);
}
const popcount = Uint8Array.from({length: 256}, (_, n) => n.toString(2).replaceAll('0', '').length);
export function accuracy(original, predicted) {
  let bits = 0, bytes = 0;
  for (let i = 0; i < original.length; i++) {
    const diff = original[i] ^ predicted[i];
    if (diff) { bytes++; bits += popcount[diff]; }
  }
  return {incorrectBits: bits, incorrectBytes: bytes, bitAccuracy: 1 - bits / (original.length * 8 || 1), byteAccuracy: 1 - bytes / (original.length || 1)};
}
export function chooseBlockSize(size, requested, profile = 'Balanced') {
  const preferred = profile === 'Fast' ? 1024 : size <= 256 * 1024 ? 4096 : size <= 16 * 1024 ** 2 ? 16384 : 65536;
  const block = requested === 'auto' ? Math.max(preferred, Math.ceil(size / MAX_BLOCKS / 1024) * 1024) : Number(requested);
  if (!Number.isInteger(block) || block < 1 || block > MAX_BLOCK || Math.ceil(size / block) > MAX_BLOCKS) throw Error('Недопустимый размер блока или слишком много блоков');
  return block;
}
export async function* blocks(blob, size, start = 0) {
  if (chooseBlockSize(blob.size, size) !== size) throw Error('Укажите числовой размер блока');
  for (let offset = start; offset < blob.size; offset += size) {
    yield {offset, index: Math.floor(offset / size), bytes: await read(blob, offset, size)};
  }
}
