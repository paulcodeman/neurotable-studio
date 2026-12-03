// SPDX-License-Identifier: GPL-3.0-or-later
import {defaults, configOf, profiles} from '../core/config.js';
import {chooseBlockSize} from '../core/bytes.js';
import {modelSize} from '../core/model.js';

export const $ = id => document.getElementById(id);
const numbers = ['steps', 'candidates', 'batch', 'seed', 'lr', 'minLR', 'clip', 'decay', 'blockSeconds', 'seconds', 'memory', 'modelKB', 'modelPercent', 'focusPercent', 'parity', 'parallel'];
const selectors = ['strategy', 'profile', 'precision', 'qat', 'backend'];
const supported = [1024, 4096, 16384, 65536, 262144, 1048576, 4194304];
export const fmt = value => Number(value).toLocaleString('ru-RU', {maximumFractionDigits: 2});
export const bytes = value => value == null ? '—' : `${fmt(value)} Б`;
export const time = value => value == null ? '—' : value < 1000 ? `${fmt(value)} мс` : `${fmt(value / 1000)} с`;
export const rate = value => Number.isFinite(value) ? value.toExponential(2) : '—';

export function setSettings(c = defaults) {
  for (const id of [...numbers, ...selectors]) $(id).value = c[id] ?? defaults[id];
  for (const id of ['auto', 'inherit', 'cascade']) $(id).checked = c[id] ?? defaults[id];
  for (const id of ['activation', 'encoding', 'output', 'group']) $(id).value = c.architecture[id];
  $('hidden').value = c.architecture.hidden.join(', ');
  $('block').value = c.block === 'auto' || supported.includes(Number(c.block)) ? c.block : 'custom';
  $('custom-block').value = $('block').value === 'custom' ? c.block : 2048;
  syncFields();
}

export function settings() {
  const input = Object.fromEntries([...numbers.map(id => [id, $(id).valueAsNumber]), ...selectors.map(id => [id, $(id).value]),
    ...['auto', 'inherit', 'cascade'].map(id => [id, $(id).checked])]);
  Object.assign(input, {block: $('block').value === 'auto' ? 'auto' : $('block').value === 'custom' ? $('custom-block').valueAsNumber : Number($('block').value),
    architecture: {hidden: $('hidden').value.split(',').map(s => Number(s.trim())), activation: $('activation').value, encoding: $('encoding').value, output: $('output').value,
      group: $('output').value === 'group' ? Number($('group').value) : 1}});
  return configOf(input);
}

function syncFields() {
  $('custom-wrap').hidden = $('block').value !== 'custom';
  $('profile-tip').hidden = $('profile').value !== 'Auto';
  $('group').disabled = $('output').value !== 'group';
}
export function previewSettings(file) {
  syncFields();
  try {
    const c = settings(), nominal = chooseBlockSize(file?.size ?? 1024, c.block, c.profile), length = Math.min(nominal, file?.size || nominal);
    const size = modelSize(c.architecture, length, c.precision);
    $('parameter-count').textContent = `${fmt(size.params)} параметров · ${bytes(size.weights)} до энтропийного сжатия`;
    return {nominal, count: Math.ceil((file?.size ?? 0) / nominal)};
  } catch { $('parameter-count').textContent = 'Проверьте настройки архитектуры и бюджета.'; }
}
export function bindProfiles() {
  $('profile').addEventListener('change', () => {
    ['steps', 'candidates', 'blockSeconds', 'seconds'].forEach((id, i) => { $(id).value = profiles[$('profile').value][i]; });
    syncFields();
  });
  for (const id of ['steps', 'candidates', 'blockSeconds', 'seconds']) $(id).addEventListener('input', () => {
    if ($('profile').value !== 'Auto') $('profile').value = 'Custom';
  });
}
