// SPDX-License-Identifier: GPL-3.0-or-later
import {digest, equal, hasher, hex, read, xor} from '../core/bytes.js';
import {CASCADE, isNeural, NO_REF, parseArchive, blockCodec} from '../core/format.js';
import {decompress} from '../codecs/classical.js';
import {applyCorrection} from '../codecs/residual.js';
import {parseModel, predict} from '../core/model.js';
import {MAX_SOFT_BLOCK} from '../codecs/reedSolomon.js';
import {parseCascade, predictCascade} from '../codecs/cascade.js';

export async function decodeRecord(r, stored, data, previous) {
  let modelBytes, bytes, model, predicted;
  if (!isNeural(r.codec)) bytes = await decompress(data, r.codec, r.length);
  else {
    const inherited = (r.ref ?? NO_REF) !== NO_REF;
    if (inherited && !previous) throw Error('Не найдена базовая модель');
    modelBytes = inherited && !stored.length ? previous : await decompress(stored, r.modelCompression, r.fullModelLength);
    if (inherited && stored.length) modelBytes = xor(modelBytes, previous);
    model = r.codec === CASCADE ? parseCascade(modelBytes, r.length) : parseModel(modelBytes, r.length);
    if (r.correction === 6 && r.length > MAX_SOFT_BLOCK) throw Error('Блок слишком велик для soft-decision ECC');
    const confidence = r.correction === 6 ? new Float64Array(r.length) : undefined;
    predicted = r.codec === CASCADE ? predictCascade(model, r.length, confidence) : predict(model, r.length, 0, r.length, confidence);
    bytes = await applyCorrection(predicted, data, r.correction, r.dataCompression, confidence);
  }
  if (bytes.length !== r.length || !equal(await digest(bytes), r.hash)) throw Error('SHA-256 блока не совпадает');
  return {bytes, modelBytes, predicted, model};
}

export class NeuroPack {
  #blob; #info;
  constructor(blob, info) { this.#blob = blob; this.#info = info; }
  static async open(source) {
    const blob = source instanceof Blob ? source : new Blob([source]);
    return new NeuroPack(blob, await parseArchive(blob));
  }
  getInfo() {
    const {records, hash, ...info} = this.#info;
    return {...info, count: records.length, sha256: hex(hash)};
  }
  blockInfo(index) {
    const r = this.#record(index), {hash, ...info} = r;
    return {...info, sha256: hex(hash), method: blockCodec(r)};
  }
  #record(index) {
    const r = Number.isInteger(index) && this.#info.records[index];
    if (!r) throw RangeError('Номер блока вне диапазона');
    return r;
  }
  async #modelAt(index) {
    const r = this.#record(index);
    if (r.ref !== NO_REF && !r.modelLength) return this.#modelAt(r.ref);
    const model = await decompress(await read(this.#blob, r.offset, r.modelLength), r.modelCompression, r.fullModelLength);
    return r.ref === NO_REF ? model : xor(model, await this.#modelAt(r.ref));
  }
  async #decode(r, previous) {
    const packed = await read(this.#blob, r.offset, r.modelLength + r.dataLength);
    return decodeRecord(r, packed.subarray(0, r.modelLength), packed.subarray(r.modelLength), previous);
  }
  async inspectBlock(index) {
    const r = this.#record(index);
    return this.#decode(r, r.ref === NO_REF ? undefined : await this.#modelAt(r.ref));
  }
  async decodeBlock(index) { return (await this.inspectBlock(index)).bytes; }
  async *chunks({original, onProgress, control} = {}) {
    let checked = 0, previous;
    const h = hasher();
    if (original && original.size !== this.#info.size) throw Error('Длина оригинала не совпадает');
    for (const r of this.#info.records) {
      await control?.();
      const {bytes, modelBytes} = await this.#decode(r, previous);
      previous = modelBytes;
      if (original && !equal(bytes, await read(original, checked, r.length))) throw Error('Результат не совпадает с оригиналом');
      h.update(bytes); checked += bytes.length; onProgress?.(checked, this.#info.size);
      yield bytes;
    }
    if (checked !== this.#info.size || !equal(h.digest(), this.#info.hash)) throw Error('SHA-256 файла не совпадает');
  }
  stream(options) {
    const iterator = this.chunks(options);
    return new ReadableStream({
      async pull(controller) {
        const {value, done} = await iterator.next();
        if (done) controller.close(); else controller.enqueue(value);
      },
      cancel: () => iterator.return()
    });
  }
  async decode(options) { return new Response(this.stream(options)).blob(); }
  async verify(options) { for await (const _ of this.chunks(options)) { /* Consume and verify. */ } return true; }
}
