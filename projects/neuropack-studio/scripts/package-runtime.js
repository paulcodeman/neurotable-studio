// SPDX-License-Identifier: GPL-3.0-or-later
import {readFile, writeFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {zipSync} from 'fflate';

async function filesAt(dir, prefix = '') {
  const files = {};
  for (const entry of await readdir(dir, {withFileTypes: true})) {
    const path = join(dir, entry.name), key = `${prefix}${entry.name}`;
    if (entry.isDirectory()) Object.assign(files, await filesAt(path, `${key}/`));
    else if (entry.isFile()) files[key] = new Uint8Array(await readFile(path));
  }
  return files;
}

const runtime = await filesAt('dist/runtime'), bytes = Object.values(runtime).reduce((n, b) => n + b.byteLength, 0);
if (!runtime['neuropack.js'] || Object.values(runtime).some(file => Buffer.from(file).includes('TensorFlow.js'))) throw Error('Некорректная сборка runtime');
const lock = JSON.parse(await readFile('package-lock.json', 'utf8')), allNotices = {}, runtimeNotices = {};
for (const path of Object.keys(lock.packages).filter(Boolean)) {
  let entries;
  try { entries = await readdir(path, {withFileTypes: true}); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
  for (const entry of entries) if (entry.isFile() && /^(licen[cs]e|notice|copying)(?:[._-].*)?$/i.test(entry.name)) {
    const name = `${path.replaceAll('node_modules/', '')}/${entry.name}`, content = new Uint8Array(await readFile(join(path, entry.name)));
    allNotices[name] = content;
    if (['@noble/hashes', '@bokuweb/zstd-wasm', 'brotli-wasm'].some(s => path === `node_modules/${s}`)) runtimeNotices[name] = content;
  }
}
const legal = Object.fromEntries(await Promise.all(['LICENSE', 'THIRD_PARTY_NOTICES.md', 'FORMAT.md'].map(async name => [name, new Uint8Array(await readFile(name))])));
const bundle = zipSync({...runtime, ...legal, ...Object.fromEntries(Object.entries(runtimeNotices).map(([key, data]) => [`licenses/${key}`, data]))}, {level: 6});
await writeFile('dist/neuropack-runtime.zip', bundle);
await writeFile('dist/runtime-size.json', JSON.stringify({bytes, entryBytes: runtime['neuropack.js'].length, zippedBytes: bundle.length, files: Object.keys(runtime)}));
await writeFile('dist/third-party-licenses.zip', zipSync({...allNotices, ...legal}, {level: 6}));
const source = {...legal};
for (const dir of ['src', 'public', 'scripts', 'tests']) Object.assign(source, await filesAt(dir, `${dir}/`));
for (const name of ['README.md', 'package.json', 'package-lock.json', 'index.html', 'vite.config.js', 'vite.runtime.config.js', 'playwright.config.js', '.gitignore', '.github/workflows/pages.yml']) {
  source[name] = new Uint8Array(await readFile(name));
}
await writeFile('dist/neuropack-source.zip', zipSync(source, {level: 6}));
