// SPDX-License-Identifier: GPL-3.0-or-later
import {layout} from './architecture.js';
import {strategies} from './format.js';
import {precisions} from './quantizer.js';

export const profiles = {Auto: [600, 12, 120, 1800], Fast: [36, 2, 6, 60], Balanced: [100, 4, 20, 180], Ultra: [260, 7, 55, 600], Extreme: [600, 12, 120, 1800], Custom: [120, 6, 30, 300]};
export const autoLevels = ['Fast', 'Balanced', 'Ultra', 'Extreme'];
export const defaults = {
  strategy: 'hybrid', profile: 'Balanced', auto: true, block: 'auto', backend: 'auto',
  architecture: {hidden: [16], activation: 'relu', encoding: 'binary', output: 'bits', group: 1},
  precision: 'INT8', qat: 'off', seed: 42, lr: .014, minLR: .0001, decay: .97, batch: 128,
  steps: 100, candidates: 4, blockSeconds: 20, seconds: 180, memory: 128, modelKB: 256, modelPercent: 200, focusPercent: 35, clip: 1,
  parity: 32, inherit: false, parallel: 1, cascade: false
};

export function configOf(input = {}) {
  const caps = input.profile === 'Auto' ? {steps: profiles.Auto[0], candidates: profiles.Auto[1], blockSeconds: profiles.Auto[2], seconds: profiles.Auto[3]} : {};
  const c = {...defaults, ...caps, ...input, architecture: {...defaults.architecture, ...input.architecture}};
  if (!Object.hasOwn(profiles, c.profile) || !Object.hasOwn(strategies, c.strategy) || !['auto', 'cpu', 'webgpu', 'webgl'].includes(c.backend) ||
    !precisions.includes(c.precision) || !['off', 'INT16', 'INT8', 'INT4', 'INT2'].includes(c.qat)) throw Error('Некорректная конфигурация');
  for (const [key, min, max] of [['seed', 0, 0xffffffff], ['steps', 1, 100000], ['candidates', 1, 24], ['batch', 1, 2048],
    ['memory', 16, 2048], ['modelKB', 1, 12288], ['modelPercent', 1, 10000], ['focusPercent', 0, 80], ['parity', 2, 32], ['parallel', 1, 4]]) {
    if (!Number.isInteger(c[key]) || c[key] < min || c[key] > max) throw Error(`Недопустимое значение ${key}`);
  }
  for (const [key, min, max] of [['lr', 1e-8, 1], ['minLR', 1e-8, c.lr], ['decay', .01, 1], ['clip', 0, 100], ['seconds', .01, 86400], ['blockSeconds', .01, 86400]]) {
    if (!Number.isFinite(c[key]) || c[key] < min || c[key] > max) throw Error(`Недопустимое значение ${key}`);
  }
  layout(c.architecture, 1);
  return c;
}
