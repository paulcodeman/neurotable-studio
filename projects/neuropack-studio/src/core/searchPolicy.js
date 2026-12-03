// SPDX-License-Identifier: GPL-3.0-or-later
import {groups, layout} from './architecture.js';
import {modelSize} from './model.js';
import {serializeModel} from './model.js';
import {compress} from '../codecs/classical.js';

export function updatePlateau(job, loss) {
  const tolerance = Math.max(.00005, Math.abs(job.low ?? 0) * .003);
  if (Number.isFinite(loss) && (job.low === undefined || loss < job.low - tolerance)) {
    job.low = loss; job.stale = 0;
  } else if ((job.stale = (job.stale ?? 0) + 1) % 3 === 0) job.drops = (job.drops ?? 0) + 1;
  return job.stale >= 9;
}

export const learningRate = (job, c) => Math.max(c.minLR, job.lr * c.decay ** Math.floor(job.step / 10) * .5 ** (job.drops ?? 0));

export function modelBudget(c, length) {
  return Math.min(c.modelKB * 1024, Math.floor(length * c.modelPercent / 100));
}

export function groupOrder(c, bytes) {
  const candidates = [];
  for (const group of groups.filter(k => k > 1 && k <= bytes.length)) {
    const a = {...c.architecture, hidden: [8], encoding: 'binary', output: 'group', group};
    const shape = layout(a, bytes.length), sample = Math.min(4096, bytes.length);
    const residues = new Uint32Array(group * 256), totals = new Uint32Array(group);
    for (let i = 0; i < sample; i++) {
      const at = Math.floor(i * bytes.length / sample), lane = at % group;
      residues[lane * 256 + bytes[at]]++; totals[lane]++;
    }
    let entropy = 0;
    for (let i = 0; i < residues.length; i++) if (residues[i]) entropy += residues[i] * Math.log2(totals[i >> 8] / residues[i]);
    const estimated = modelSize(a, bytes.length, 'INT4').bytes / 3 + entropy * bytes.length / (sample * 8);
    if (shape.rows > 1) candidates.push({group, estimated});
  }
  return candidates.sort((a, b) => a.estimated - b.estimated || a.group - b.group).map(x => x.group);
}

export async function estimatePacking(a, length, precision, weights) {
  const initial = serializeModel(a, length, precision, weights);
  // A deliberately generous allowance for future structured weights. This is
  // an empirical screening estimate, not a universal lower bound.
  const compact = Math.min(initial.length, (await compress(initial, 1)).length, (await compress(initial, 3)).length);
  return {initial: compact, optimistic: Math.ceil(compact / 6)};
}
