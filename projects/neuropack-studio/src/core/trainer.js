// SPDX-License-Identifier: GPL-3.0-or-later
import * as tf from '@tensorflow/tfjs';
import {features, layout, Q} from './architecture.js';
import {rng, trainingBatch} from './dataset.js';

const fakeQuant = levels => tf.customGrad(x => {
  const scale = tf.maximum(tf.div(tf.max(tf.abs(x)), levels), 1e-12);
  return {value: tf.mul(tf.clipByValue(tf.round(tf.div(x, scale)), -levels, levels), scale), gradFunc: dy => dy};
});

export async function chooseBackend(preference = 'auto', report, fallback = true) {
  const all = ['webgpu', 'webgl', 'cpu'];
  const order = preference === 'auto' ? all : fallback ? all.slice(all.indexOf(preference)) : [preference];
  for (const id of order) {
    let trainer;
    try {
      if (id === 'webgpu') {
        if (!globalThis.navigator?.gpu) throw Error('navigator.gpu недоступен');
        if (!await navigator.gpu.requestAdapter()) throw Error('Адаптер WebGPU недоступен');
        await import('@tensorflow/tfjs-backend-webgpu');
      }
      if (!await tf.setBackend(id)) throw Error('backend не инициализирован');
      await tf.ready();
      trainer = new Trainer({hidden: [8], activation: 'relu', encoding: 'binary', output: 'bits', group: 1}, Uint8Array.of(42, 73),
        {seed: 42, batch: 2, lr: .01, clip: 1});
      if (!Number.isFinite(await trainer.train(0, .01))) throw Error('пробный шаг Adam не удался');
      report?.({id, available: true});
      return id;
    } catch (e) { report?.({id, available: false, reason: e.message}); }
    finally { trainer?.dispose(); }
  }
  throw Error('TensorFlow.js backend недоступен');
}

export class Trainer {
  constructor(a, data, config, weights) {
    Object.assign(this, {a, data, config, shape: layout(a, data.length)});
    const random = rng(config.seed);
    this.vars = this.shape.tensors.map((s, i) => tf.tidy(() => {
      const values = weights?.[i] ?? new Float32Array(s.reduce((x, y) => x * y));
      if (!weights && i % 2 === 0) {
        const limit = a.activation === 'siren' ? (i ? Math.sqrt(6 / s[0]) / 30 : 1 / s[0]) : Math.sqrt(6 / (s[0] + s[1]));
        for (let j = 0; j < values.length; j++) values[j] = (random() * 2 - 1) * limit;
      }
      return tf.variable(tf.tensor(values, s));
    }));
    this.optimizer = tf.train.adam(config.lr);
    const levels = {INT2: 1, INT4: 7, INT8: 127, INT16: 32767}[config.qat];
    this.fake = levels ? fakeQuant(levels) : null;
  }
  forward(input, qat = true) {
    const weight = i => this.fake && qat ? this.fake(this.vars[i]) : this.vars[i];
    let x = input;
    for (let i = 0; i < this.vars.length; i += 2) {
      x = tf.add(tf.matMul(x, weight(i)), weight(i + 1));
      if (i + 2 === this.vars.length) break;
      x = tf.clipByValue(x, -8, 8);
      if (this.a.activation === 'relu') x = tf.relu(x);
      else if (this.a.activation === 'leaky') x = tf.leakyRelu(x, .125);
      else if (this.a.activation === 'tanh') x = tf.tanh(x);
      else x = tf.sin(tf.mul(x, 30));
    }
    return x;
  }
  async train(step, lr, hardRows) {
    const {a, shape, data, config} = this, b = trainingBatch(data, a, shape, config.seed, step, config.batch, hardRows, config.focusPercent);
    this.optimizer.learningRate = lr;
    const loss = tf.tidy(() => {
      const {value, grads} = tf.variableGrads(() => {
        const x = this.forward(tf.tensor2d(b.input, [b.n, shape.widths[0]])), labels = tf.tensor2d(b.labels, x.shape);
        if (a.output === 'class') return tf.neg(tf.mean(tf.sum(tf.mul(labels, tf.logSoftmax(x)), 1)));
        const errors = tf.sub(tf.softplus(x), tf.mul(x, labels));
        return tf.div(tf.sum(tf.mul(errors, tf.tensor2d(b.mask, x.shape))), b.count);
      }, this.vars);
      const norm = config.clip > 0 ? tf.sqrt(tf.addN(Object.values(grads).map(g => tf.sum(tf.square(g))))) : null;
      const multiplier = norm ? tf.minimum(1, tf.div(config.clip, tf.add(norm, 1e-8))) : null;
      this.optimizer.applyGradients(this.vars.map(v => ({name: v.name, tensor: multiplier ? tf.mul(grads[v.name], multiplier) : grads[v.name]})));
      return value;
    });
    try { return (await loss.data())[0]; }
    finally { loss.dispose(); }
  }
  async evaluate(from, until) {
    const {a, shape, data} = this, result = new Uint8Array(until - from);
    let loss = 0;
    const startRow = Math.floor(from / a.group), endRow = Math.ceil(until / a.group);
    const [dim, width] = [shape.widths[0], shape.widths.at(-1)];
    for (let row = startRow; row < endRow; row += 256) {
      const n = Math.min(endRow - row, 256), input = new Float32Array(n * dim);
      for (let i = 0; i < n; i++) features(a, shape, row + i, input, i * dim, 1 / Q);
      const head = tf.tidy(() => this.forward(tf.tensor2d(input, [n, dim]), false));
      let logit;
      try { logit = await head.data(); } finally { head.dispose(); }
      for (let i = 0; i < n; i++) {
        const at = i * width, base = (row + i) * a.group;
        if (a.output === 'class') {
          let best = 0, sum = 0;
          for (let j = 1; j < 256; j++) if (logit[at + j] > logit[at + best]) best = j;
          for (let j = 0; j < 256; j++) sum += Math.exp(logit[at + j] - logit[at + best]);
          loss += logit[at + best] - logit[at + data[base]] + Math.log(sum);
          result[base - from] = best;
        } else for (let j = Math.max(0, from - base); j < Math.min(a.group, until - base); j++) {
          let byte = 0;
          for (let b = 0; b < 8; b++) {
            const x = logit[at + 8 * j + b], target = data[base + j] >> b & 1;
            byte |= +(x >= 0) << b;
            loss += Math.max(x, 0) - x * target + Math.log1p(Math.exp(-Math.abs(x)));
          }
          result[base + j - from] = byte;
        }
      }
    }
    return {prediction: result, loss: loss / Math.max(1, result.length * (a.output === 'class' ? 1 : 8))};
  }
  async weights() { return Promise.all(this.vars.map(async v => Float32Array.from(await v.data()))); }
  async checkpoint() {
    const weights = await this.optimizer.getWeights();
    // TF.js 4.22 restores these powers by exponentiation rather than by replaying
    // rounded multiplications; save the accumulated scalars for exact CPU resume.
    weights.push(...['accBeta1', 'accBeta2'].map(name => ({name: `np/${name}`, tensor: this.optimizer[name]})));
    try { return await Promise.all(weights.map(async ({name, tensor}) => ({name, shape: tensor.shape, dtype: tensor.dtype, values: (await tensor.data()).slice()}))); }
    finally { weights[0]?.tensor.dispose(); }
  }
  async restore(items) {
    if (!items?.length) return;
    const tensors = items.map(v => ({name: v.name, tensor: tf.tensor(v.values, v.shape, v.dtype)}));
    try {
      await this.optimizer.setWeights(tensors.filter(w => !w.name.startsWith('np/')));
      for (const {name, tensor} of tensors) if (name === 'np/accBeta1' || name === 'np/accBeta2') this.optimizer[name.slice(3)].assign(tensor);
    }
    finally { tensors.forEach(v => v.tensor.dispose()); }
  }
  get memory() { const {numBytes, unreliable} = tf.memory(); return {numBytes, unreliable}; }
  dispose() { this.optimizer.dispose(); this.vars.forEach(v => v.dispose()); }
}
