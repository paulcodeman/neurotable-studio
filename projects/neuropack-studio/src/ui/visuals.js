// SPDX-License-Identifier: GPL-3.0-or-later
import {$, fmt} from './settings.js';

function bitmap(id, length, pixel, bitMode) {
  const canvas = $(id), empty = $(`empty-${id}`);
  canvas.hidden = !length;
  empty.hidden = !!length;
  if (!length) return;
  const width = bitMode ? 128 : 64, height = Math.ceil(length / width);
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d'), data = ctx.createImageData(width, height);
  for (let i = 0; i < length; i++) {
    const [r, g, b] = pixel(i);
    const p = i * 4; data.data[p] = r; data.data[p + 1] = g; data.data[p + 2] = b; data.data[p + 3] = 255;
  }
  ctx.putImageData(data, 0, 0);
}

export function renderBytes({original, prediction, offset = 0} = {}) {
  const mode = $('map-mode').value, bit = mode === 'bits', len = (a => (a?.length ?? 0) * (bit ? 8 : 1));
  const val = (a, i) => bit ? (a[i >> 3] >> (i & 7) & 1) * 255 : a[i];
  const gray = v => [8 + v * .75, 16 + v * .83, 22 + v * .86];
  bitmap('original', len(original), i => gray(val(original, i)), bit);
  bitmap('prediction', len(prediction), i => gray(val(prediction, i)), bit);
  bitmap('difference', Math.min(len(original), len(prediction)), i => {
    const x = val(original, i) ^ val(prediction, i);
    return x ? mode === 'xor' ? gray(x) : mode === 'errors' || bit ? [255, 91, 113] : [198 + x / 5, 67 + x / 6, 91 + x / 7] : [20, 36, 36];
  }, bit);
  const rows = [];
  if (original) for (let i = 0; i < Math.min(original.length, 256); i += 16) {
    const hex = array => Array.from(array.subarray(i, i + 16), n => n.toString(16).padStart(2, '0')).join(' ');
    rows.push(`${(i + offset).toString(16).padStart(8, '0')}  ${hex(original)}${prediction ? '   │   ' + hex(prediction) : ''}`);
  }
  $('hex').textContent = rows.join('\n') || '—';
}

export function plot(canvas, input, opts = {}) {
  if (!canvas.clientWidth || !canvas.clientHeight) return;
  const ratio = devicePixelRatio || 1, width = canvas.clientWidth, height = canvas.clientHeight;
  canvas.width = width * ratio; canvas.height = height * ratio;
  const ctx = canvas.getContext('2d'); ctx.scale(ratio, ratio); ctx.font = '10px monospace';
  const points = input.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const pad = {l: 51, t: 12, r: 15, b: 23}, w = Math.max(1, width - pad.l - pad.r), h = Math.max(1, height - pad.t - pad.b);
  let min = Infinity, max = -Infinity, first = Infinity, last = -Infinity;
  for (const [x, y] of points) { min = Math.min(min, y); max = Math.max(max, y); first = Math.min(first, x); last = Math.max(last, x); }
  if (!points.length) { min = 0; max = 1; first = 0; last = 1; }
  if (max === min) { min = Math.max(0, min * .9 - .01); max = max * 1.05 + .01; }
  if (first === last) { first = Math.max(0, first - 1); last += 1; }
  const xAt = x => pad.l + w * (x - first) / (last - first), yAt = y => pad.t + h * (max - y) / (max - min);
  for (let i = 0; i <= 4; i++) {
    const x = pad.l + i * w / 4, y = pad.t + i * h / 4;
    ctx.strokeStyle = '#29313c'; ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + w, y); ctx.moveTo(x, pad.t); ctx.lineTo(x, pad.t + h); ctx.stroke();
    if (points.length) {
      ctx.fillStyle = '#a6afc1'; ctx.textAlign = 'right'; ctx.fillText(fmt(max - (max - min) * i / 4), pad.l - 5, y + 3);
      ctx.textAlign = 'center'; ctx.fillText(fmt(first + (last - first) * i / 4), x, height - 6);
    }
  }
  if (!points.length) { ctx.fillStyle = '#a6afc1'; ctx.textAlign = 'center'; ctx.fillText('Нет измерений', width / 2, height / 2); return; }
  const line = path => {
    ctx.strokeStyle = '#82efd0'; ctx.lineWidth = 1.6; ctx.beginPath();
    path.forEach(([x, y], i) => i ? ctx.lineTo(xAt(x), yAt(y)) : ctx.moveTo(xAt(x), yAt(y))); ctx.stroke();
  };
  if (!opts.scatter) line(points);
  if (opts.frontier?.length) line(opts.frontier);
  for (const [x, y, active] of points) {
    ctx.fillStyle = opts.scatter && !active ? '#b7a1ed' : '#82efd0'; ctx.beginPath(); ctx.arc(xAt(x), yAt(y), opts.scatter ? 3.5 : 2, 0, 2 * Math.PI); ctx.fill();
  }
}
