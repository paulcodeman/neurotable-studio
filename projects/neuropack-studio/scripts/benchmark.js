// SPDX-License-Identifier: GPL-3.0-or-later
import {encodeArchive} from '../src/core/archiveEncoder.js';
import {rng} from '../src/core/dataset.js';

const config = {backend: 'cpu', block: 1024, precision: 'INT8', steps: 48, candidates: 2, profile: 'Fast', seconds: 40, blockSeconds: 10};
const reports = [];
for (const strategy of ['pure', 'ecc', 'delta', 'hybrid']) {
  const next = rng(156);
  const data = strategy === 'hybrid' ? Uint8Array.from({length: 1201}, () => next() * 256) : new Uint8Array(3072).fill(165);
  if (strategy === 'ecc') for (let i = 0; i < data.length; i += 97) data[i] ^= 101;
  const result = await encodeArchive(new File([data], `${strategy}.bin`), {...config, strategy});
  reports.push({config: {...config, strategy}, ...result.stats, blocks: result.blocks});
}
console.log(JSON.stringify(reports, null, 2));
