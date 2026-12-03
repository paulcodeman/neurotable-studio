// SPDX-License-Identifier: GPL-3.0-or-later
import {MAX_MODEL, MAX_BLOCK, MAX_BLOCKS, view, equal, read} from './bytes.js';
import {classicalNames} from '../codecs/classical.js';
import {correctionNames} from '../codecs/residual.js';

export const strategies = {pure: 'Pure Neural', xor: 'Neural + XOR', ecc: 'Neural + ECC', delta: 'Neural + Weight Delta', hybrid: 'Hybrid Auto', classical: 'Classical baseline'};
const modes = Object.keys(strategies), magic = new TextEncoder().encode('NPACK');
export const HEADER = 56, RECORD = 56, NEURAL = 4, CASCADE = 5, NO_REF = 0xffffffff, MAX_CHAIN = 7;
export const isNeural = codec => codec === NEURAL || codec === CASCADE;
export const blockCodec = r => r.codec === CASCADE ? `Каскад MLP${r.correction ? ` + ${correctionNames[r.correction]}` : ''}` :
  r.codec !== NEURAL ? classicalNames[r.codec] : r.correction ? correctionNames[r.correction] : 'Pure Neural';
export const payloadSize = r => r.modelLength + r.dataLength;
export const nameBytes = name => new TextEncoder().encode(name ?? 'data.bin');

export function makeArchive({name, size, hash, strategy, records, parts}) {
  const filename = nameBytes(name), mode = modes.indexOf(strategy);
  if (filename.length > 4096 || mode < 0 || records.length > MAX_BLOCKS || records.length !== parts.length || hash.length !== 32) throw Error('Недопустимые метаданные архива');
  const header = new Uint8Array(HEADER + filename.length + RECORD * records.length), d = view(header);
  header.set(magic); header[5] = 1; header[6] = mode;
  d.setBigUint64(8, BigInt(size), true); d.setUint32(16, records.length, true); d.setUint16(20, filename.length, true);
  header.set(hash, 24); header.set(filename, HEADER);
  records.forEach((r, i) => {
    const p = HEADER + filename.length + RECORD * i;
    [r.length, r.modelLength, r.dataLength, r.fullModelLength, r.ref ?? NO_REF].forEach((n, j) => d.setUint32(p + 4 * j, n, true));
    header.set([r.codec, r.modelCompression ?? 0, r.correction ?? 0, r.dataCompression ?? 0], p + 20);
    header.set(r.hash, p + 24);
  });
  return new Blob([header, ...parts], {type: 'application/x-npack'});
}

export async function parseArchive(blob) {
  const b = await read(blob, 0, HEADER), d = view(b);
  if (b.length !== HEADER || !equal(b.subarray(0, 5), magic) || b[5] !== 1 || !modes[b[6]] || b[7] || d.getUint16(22, true)) throw Error('Неизвестный формат или версия NPACK');
  const size = Number(d.getBigUint64(8, true)), count = d.getUint32(16, true), filename = d.getUint16(20, true), strategy = modes[b[6]];
  const payloadStart = HEADER + filename + count * RECORD;
  if (filename > 4096 || count > MAX_BLOCKS || size > count * MAX_BLOCK || size < count || payloadStart > blob.size) throw Error('Недопустимые размеры NPACK');
  const table = await read(blob, HEADER, filename + count * RECORD), t = view(table);
  const name = new TextDecoder('utf-8', {fatal: true}).decode(table.subarray(0, filename));
  const records = [];
  let offset = payloadStart, originalOffset = 0;
  for (let i = 0; i < count; i++) {
    const p = filename + i * RECORD;
    const [length, modelLength, dataLength, fullModelLength, ref] = Array.from({length: 5}, (_, j) => t.getUint32(p + 4 * j, true));
    const [codec, modelCompression, correction, dataCompression] = table.subarray(p + 20, p + 24);
    const hash = table.subarray(p + 24, p + 56), neural = isNeural(codec);
    const chain = ref === NO_REF ? 0 : (records[i - 1]?.chain ?? MAX_CHAIN) + 1;
    const previous = records[i - 1];
    const strategyMatch = ({pure: codec === NEURAL && !correction && !chain, xor: neural && correction < 5 && !chain,
      ecc: neural && (!correction || correction >= 5) && !chain, classical: !neural, delta: neural, hybrid: true})[strategy];
    if (length < 1 || length > MAX_BLOCK || codec > CASCADE || (codec === CASCADE && (chain || correction >= 5 || !['xor','hybrid'].includes(strategy))) || modelCompression > 3 || correction > 6 || dataCompression > 3 || !strategyMatch ||
      modelLength > MAX_MODEL || fullModelLength > MAX_MODEL || dataLength > MAX_BLOCK * 2 ||
      (neural ? !fullModelLength || (!modelLength ? !chain || !!modelCompression : modelCompression ? modelLength >= fullModelLength : modelLength !== fullModelLength) ||
        (!!correction !== !!dataLength) || (!correction && dataCompression) || (chain && (ref !== i - 1 || previous?.codec !== NEURAL || previous.fullModelLength !== fullModelLength || chain > MAX_CHAIN)) :
        !!(modelLength || fullModelLength || correction || modelCompression || chain || dataCompression) || !dataLength || (codec ? dataLength >= length : dataLength !== length))) {
      throw Error(`Некорректный заголовок блока ${i + 1}`);
    }
    records.push({length, modelLength, dataLength, fullModelLength, ref, codec, modelCompression, correction, dataCompression, hash, chain, offset, originalOffset});
    offset += modelLength + dataLength; originalOffset += length;
    if (offset > blob.size || originalOffset > size) throw Error('Смещение выходит за пределы NPACK');
  }
  if (offset !== blob.size || originalOffset !== size) throw Error('Длина NPACK не совпадает с заголовком');
  return {name, size, strategy, hash: b.subarray(24, 56), records, archiveBytes: blob.size, headerBytes: payloadStart};
}
