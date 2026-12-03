// SPDX-License-Identifier: GPL-3.0-or-later
import {zipSync, strToU8} from 'fflate';
import {rng} from '../core/dataset.js';

export function pattern(length) {
  return Uint8Array.from({length}, (_, i) => {
    const x = i % 64, y = Math.floor(i / 64) % 64, r = Math.hypot(x - 32, y - 32);
    return Math.round(126 + 100 * Math.cos(r * 1.08 + Math.sin(y * .19) * 1.6));
  });
}

export async function sampleFile(kind, seed = 42) {
  const file = (bytes, name, type = 'application/octet-stream') => new File([bytes], name, {type, lastModified: 0});
  const random = rng(seed);
  const repeated = (value, name) => file(value.repeat(56), name, 'text/plain');
  if (kind === 'constant') return file(new Uint8Array(4096).fill(165), 'constant-a5.bin');
  if (kind === 'pattern') return file(Uint8Array.from({length: 4096}, (_, i) => i * 17 & 255), 'periodic-ramp.bin');
  if (kind === 'sine') return file(pattern(4096), 'interference-64.bin');
  if (kind === 'text') return repeated('NeuroPack: одинаковые слова, одинаковые байты.\n', 'repeat.txt');
  if (kind === 'code') return repeated('export function sum(a, b) { return a + b; }\n', 'repeat.js');
  if (kind === 'json') return file(JSON.stringify(Array.from({length: 96}, (_, i) => ({index: i, mode: 'NeuroPack', valid: true}))), 'records.json', 'application/json');
  if (kind === 'csv') return file('index,phase,amplitude\n' + Array.from({length: 128}, (_, i) => `${i},${i % 16},${Math.sin(i / 8).toFixed(5)}`).join('\n'), 'signal.csv', 'text/csv');
  if (kind === 'random') return file(Uint8Array.from({length: 4096}, () => Math.floor(random() * 256)), `random-${seed}.bin`);
  if (kind === 'crypto') return file(crypto.getRandomValues(new Uint8Array(4096)), 'crypto-random.bin');
  if (kind === 'zip') return file(zipSync({'signal.bin': pattern(4096), 'note.txt': strToU8('Synthesized by NeuroPack Studio.\n')}, {mtime: new Date(2000, 0, 1)}), 'example.zip', 'application/zip');
  if (kind === 'wav') {
    const b = new Uint8Array(44 + 4000), d = new DataView(b.buffer);
    for (const [i, s] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) b.set(strToU8(s), i);
    for (const [i, v] of [[4, b.length - 8], [16, 16], [24, 8000], [28, 16000], [40, b.length - 44]]) d.setUint32(i, v, true);
    for (const [i, v] of [[20, 1], [22, 1], [32, 2], [34, 16]]) d.setUint16(i, v, true);
    for (let i = 0; i < 2000; i++) d.setInt16(44 + i * 2, Math.round(22000 * Math.sin(i * 2 * Math.PI * 440 / 8000)), true);
    return file(b, 'tone.wav', 'audio/wav');
  }
  if (kind === 'mp3' || kind === 'mp4') {
    const name = kind === 'mp3' ? 'tone.mp3' : 'pattern.mp4';
    const response = await fetch(`${import.meta.env.BASE_URL}samples/${name}`);
    if (!response.ok) throw Error('Образец недоступен');
    return file(await response.blob(), name, kind === 'mp3' ? 'audio/mpeg' : 'video/mp4');
  }
  if (kind === 'bmp') {
    const b = new Uint8Array(54 + 64 * 64 * 3), d = new DataView(b.buffer);
    b.set([66, 77]);
    for (const [i, v] of [[2, b.length], [10, 54], [14, 40], [18, 64], [22, 64], [34, b.length - 54]]) d.setUint32(i, v, true);
    d.setUint16(26, 1, true); d.setUint16(28, 24, true);
    pattern(4096).forEach((v, i) => b.set([v, v, v], 54 + i * 3));
    return file(b, 'pattern.bmp', 'image/bmp');
  }
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const ctx = c.getContext('2d'), pixels = ctx.createImageData(64, 64);
  pattern(4096).forEach((v, i) => pixels.data.set([v / 2, v, v * .8, 255], i * 4)); ctx.putImageData(pixels, 0, 0);
  const type = `image/${kind}`, blob = await new Promise(resolve => c.toBlob(resolve, type, .82));
  return file(blob, `pattern.${kind}`, type);
}
