// SPDX-License-Identifier: GPL-3.0-or-later
export const classicalNames = ['Raw', 'gzip', 'Brotli', 'Zstandard'];
const brotli = () => import('#brotli').then(m => m.default);
let zstdReady;
const zstd = () => zstdReady ??= import('@bokuweb/zstd-wasm').then(async m => { await m.init(); return m; });

async function collect(stream, limit) {
  const reader = stream.getReader(), chunks = [];
  let length = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) { await reader.cancel(); throw Error('Превышен размер распакованных данных'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of chunks) { bytes.set(part, offset); offset += part.length; }
  return bytes;
}

// Zstd's convenience API allocates using its frame header. Validate the declared
// content size, window, and single-frame boundary before calling it.
function checkZstd(bytes, limit) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const bad = () => { throw Error('Недопустимый кадр Zstandard'); };
  if (bytes.length < 8 || d.getUint32(0, true) !== 0xfd2fb528) bad();
  const flags = bytes[4], single = !!(flags & 32), code = flags >> 6;
  if (flags & 27) bad(); // No dictionary, reserved bits or unused bit.
  let p = 5;
  if (!single) {
    const w = bytes[p++], base = 2 ** (10 + (w >> 3));
    if (base + base / 8 * (w & 7) > 8 * 1024 * 1024) bad();
  }
  const n = [single ? 1 : 0, 2, 4, 8][code];
  if (!n || p + n > bytes.length) bad();
  const size = n === 1 ? bytes[p] : n === 2 ? d.getUint16(p, true) + 256 :
    n === 4 ? d.getUint32(p, true) : Number(d.getBigUint64(p, true));
  if (size > limit) bad();
  p += n;
  for (;;) {
    if (p + 3 > bytes.length) bad();
    const header = bytes[p] | bytes[p + 1] << 8 | bytes[p + 2] << 16;
    const type = header >> 1 & 3, block = header >> 3;
    if (type === 3 || block > 131072) bad();
    p += 3 + (type === 1 ? 1 : block);
    if (header & 1) break;
  }
  if (p + (flags & 4 ? 4 : 0) !== bytes.length) bad();
}

export async function compress(bytes, id) {
  if (id === 0) return bytes;
  if (id === 1) return collect(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')), bytes.length + 65536);
  if (id === 2) return (await brotli()).compress(bytes, {quality: 5});
  if (id === 3) return (await zstd()).compress(bytes, 3);
  throw Error('Неизвестный классический кодек');
}

export async function decompress(bytes, id, limit, exact = true) {
  let out;
  if (id === 0) out = bytes;
  else if (id === 1) out = await collect(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')), limit);
  else if (id === 2) {
    const m = await brotli(), stream = new m.DecompressStream();
    try {
      const r = stream.decompress(bytes, limit + 1);
      try {
        if (r.code !== m.BrotliStreamResultCode.ResultSuccess || r.input_offset !== bytes.length) throw Error('Недопустимый поток Brotli');
        out = r.buf;
      } finally { r.free(); }
    } finally { stream.free(); }
  } else if (id === 3) {
    checkZstd(bytes, limit);
    out = (await zstd()).decompress(bytes);
  } else throw Error('Неизвестный классический кодек');
  if (out.length > limit || (exact && out.length !== limit)) throw Error('Длина распакованных данных не совпадает');
  return out;
}
