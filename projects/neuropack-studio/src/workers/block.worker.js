// SPDX-License-Identifier: GPL-3.0-or-later
import {searchWithProfile} from '../core/autoTune.js';
import {chooseBackend} from '../core/trainer.js';
import {createControl} from './control.js';

let control, ready;
self.onmessage = async ({data: m}) => {
  if (m.action !== 'block') { control?.command(m.action); return; }
  const emit = event => postMessage({event});
  control = createControl();
  const deadline = control.clock() + m.budget;
  try {
    if (m.config.strategy !== 'classical' && m.budget > 0) await (ready ??= chooseBackend('cpu'));
    const result = await searchWithProfile(m.bytes, m.hash, m.config, {index: m.index, emit, deadline, clock: control.clock, control: control.check,
      overhead: m.overhead, resume: m.resume});
    postMessage({result});
  } catch (error) { postMessage({error: error.message, stopped: error.message === 'Остановлено'}); }
};
