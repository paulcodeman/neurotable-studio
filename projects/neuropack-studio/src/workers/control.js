// SPDX-License-Identifier: GPL-3.0-or-later
export class Stopped extends Error { constructor() { super('Остановлено'); this.name = 'Stopped'; } }

export function createControl(save = async () => {}) {
  let pauseAt, paused = 0, stopped = false, skip = false, saves = 0;
  return {
    get paused() { return pauseAt !== undefined; },
    clock: () => (pauseAt ?? performance.now()) - paused,
    command(action) {
      if (action === 'pause') pauseAt ??= performance.now();
      else if (action === 'resume' && pauseAt !== undefined) { paused += performance.now() - pauseAt; pauseAt = undefined; }
      else if (action === 'stop') stopped = true;
      else if (action === 'skip') skip = true;
      else if (action === 'save') saves++;
    },
    async check(snapshot) {
      do {
        if (saves || stopped) {
          if (saves || snapshot) await save(snapshot ? await snapshot() : undefined, !!saves);
          saves = 0;
        }
        if (stopped) throw new Stopped();
        if (pauseAt !== undefined) await new Promise(resolve => setTimeout(resolve, 30));
      } while (pauseAt !== undefined || stopped);
      if (skip && snapshot) { skip = false; return 'skip'; }
    }
  };
}
