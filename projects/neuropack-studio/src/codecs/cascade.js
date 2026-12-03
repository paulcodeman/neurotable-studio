// SPDX-License-Identifier: GPL-3.0-or-later
import {view} from '../core/bytes.js';
import {parseModel, predict} from '../core/model.js';
import {modelCost, MAX_MACS} from '../core/architecture.js';

export function wrapCascade(base, residual) {
  const b = new Uint8Array(4 + base.length + residual.length);
  view(b).setUint32(0, base.length, true); b.set(base, 4); b.set(residual, 4 + base.length);
  return b;
}

export function parseCascade(bytes, length) {
  if (bytes.length < 6) throw Error('Повреждённый каскад');
  const edge = view(bytes).getUint32(0, true) + 4;
  if (edge <= 4 || edge >= bytes.length) throw Error('Повреждены границы моделей каскада');
  const base = parseModel(bytes.subarray(4, edge), length), residual = parseModel(bytes.subarray(edge), length);
  if (modelCost(base.shape) + modelCost(residual.shape) > MAX_MACS) throw Error('Каскад превышает лимит inference');
  return {base, residual, a: base.a, precision: `${base.precision} + ${residual.precision}`};
}

export function predictCascade(cascade, length, confidence) {
  const left = predict(cascade.base, length, 0, length, confidence);
  const rightConfidence = confidence ? new Float64Array(length) : undefined;
  const right = predict(cascade.residual, length, 0, length, rightConfidence);
  for (let i = 0; i < length; i++) {
    left[i] ^= right[i];
    if (confidence) confidence[i] = Math.min(confidence[i], rightConfidence[i]);
  }
  return left;
}
