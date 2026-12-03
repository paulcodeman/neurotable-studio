// SPDX-License-Identifier: GPL-3.0-or-later
import {test, expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {NeuroPack} from '../src/runtime/NeuroPack.js';
import {compress} from '../src/codecs/classical.js';
import {makeArchive} from '../src/core/format.js';

const downloaded = async (page, id) => {
  const pending = page.waitForEvent('download'); await page.locator(`#${id}`).click();
  return readFile(await (await pending).path());
};

test('production: CPU AutoTune, completed blocks, pause/continue, download and standalone lossless open', async ({page}) => {
  const errors = [], external = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.host !== '127.0.0.1:4173') external.push(u.href); });
  const source = Buffer.alloc(16 * 1024 + 103, 0xa5), name = 'constant-browser.bin';
  const f = id => page.locator(`#${id}`);
  await page.goto('./');
  await f('source-file').setInputFiles({name, mimeType: 'application/octet-stream', buffer: source});
  await expect(f('file-info')).toContainText(name);
  await f('backend').selectOption('cpu'); await f('block').selectOption('1024'); await f('profile').selectOption('Fast'); await f('strategy').selectOption('pure');
  await expect(f('auto')).toBeChecked(); await f('start').click();
  await expect(f('loss')).not.toHaveText('—', {timeout: 25_000});
  await expect(page.locator('#block-grid button[data-state=verified]')).not.toHaveCount(0, {timeout: 30_000});
  await f('pause').click(); await expect(f('status')).toHaveText('Пауза');
  await f('save').click(); await expect(f('logs')).toContainText('Контрольная точка сохранена', {timeout: 15_000});
  await expect(f('percent')).not.toHaveText('100%');
  await f('pause').click();
  await expect(f('status')).toHaveText('Проверено · SHA-256', {timeout: 55_000});
  await expect(f('percent')).toHaveText('100%');
  const packed = await downloaded(page, 'download'), node = await NeuroPack.open(packed);
  expect(node.getInfo().count).toBe(17);
  expect(node.getInfo().sha256).toBe(createHash('sha256').update(source).digest('hex'));
  expect(node.blockInfo(0).method).toBe('Pure Neural');
  expect(Buffer.from(await (await node.decode()).arrayBuffer())).toEqual(source);
  expect(packed.length).toBeLessThan(source.length);
  const runtimeZip = await downloaded(page, 'runtime'); expect(runtimeZip.subarray(0, 2).toString()).toBe('PK');
  await page.reload();
  await f('archive-file').setInputFiles({name: 'saved.npack', mimeType: 'application/x-npack', buffer: packed});
  await expect(f('status')).toHaveText('Проверено · SHA-256', {timeout: 30_000});
  await expect(f('file-info')).toContainText(name);
  expect(await downloaded(page, 'extract')).toEqual(source);
  const independent = await page.evaluate(async packed => {
    const {NeuroPack} = await import(new URL('./runtime/neuropack.js', document.baseURI).href);
    const result = await NeuroPack.open(Uint8Array.from(packed));
    return {verified: await result.verify(), sha: result.getInfo().sha256, block: [...await result.decodeBlock(16)]};
  }, [...packed]);
  expect(independent).toEqual({verified: true, sha: node.getInfo().sha256, block: [...source.subarray(16384)]});
  expect(errors).toEqual([]); expect(external).toEqual([]);
  console.log(JSON.stringify({archive: packed.length, bytes: source.length, runtimeZip: runtimeZip.length, sha: independent.sha}));
});

test('production: parallel CPU, reload an IndexedDB project, verify hybrid fallback and run Research Lab', async ({page}) => {
  const f = id => page.locator(`#${id}`);
  // A deterministic xorshift negative control.
  let x = 79504; const source = Buffer.from(Uint8Array.from({length: 4 * 1024 + 123}, () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x & 255; }));
  const file = {name: 'seeded.bin', mimeType: 'application/octet-stream', buffer: source};
  await page.goto('./'); await f('source-file').setInputFiles(file);
  await f('backend').selectOption('cpu'); await f('profile').selectOption('Fast'); await f('block').selectOption('1024');
  await f('settings').getByText('Обучение и ограничения').click(); await f('parallel').fill('2');
  await f('start').click();
  await expect(f('status')).toHaveText('Проверено · SHA-256', {timeout: 50_000});
  await expect(f('backend-actual')).toContainText('2 workers');
  await expect(page.locator('#block-grid button[data-state=fallback]')).toHaveCount(5);
  await page.reload(); await f('projects').click();
  await f('project-list').getByRole('button', {name: /^seeded\.bin/}).click();
  await expect(f('status')).toHaveText('Выберите исходный файл');
  await f('source-file').setInputFiles(file);
  await f('start').click(); await expect(f('status')).toHaveText('Проверено · SHA-256', {timeout: 30_000});
  expect(await downloaded(page, 'extract')).toEqual(source);
  await f('tab-lab').click(); await f('lab-run').click();
  await expect(f('lab-state')).toHaveText('Серия завершена.', {timeout: 45_000});
  await expect(f('lab-table').locator('tbody tr')).toHaveCount(2);
  const reports = JSON.parse((await downloaded(page, 'lab-json')).toString('utf8'));
  expect(reports.find(r => r.config.strategy === 'pure').error).toContain('Pure Neural');
  expect(reports.find(r => r.config.strategy === 'hybrid').stats.sha256).toBe(createHash('sha256').update(source).digest('hex'));
});

test('production: backend feature probe records the actual result for each option', async ({page}) => {
  await page.goto('./'); await page.locator('#probe').click();
  await expect(page.locator('#status')).toHaveText('Проверка backend завершена', {timeout: 45_000});
  const lines = await page.locator('#logs > div').allTextContents();
  for (const backend of ['webgpu','webgl','cpu']) expect(lines.some(l => l.includes(`${backend}:`))).toBeTruthy();
  expect(lines.some(l => l.includes('cpu: пробный шаг Adam выполнен'))).toBeTruthy();
  console.log(lines.filter(line => /webgpu:|webgl:|cpu:/.test(line)).join('\n'));
  console.log(await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
  }));
});

test('production: active Adam checkpoint survives reload and rejects a same-size wrong original', async ({page}) => {
  const f = id => page.locator(`#${id}`), source = Buffer.alloc(4096, 0xdb);
  const file = {name: 'checkpoint.bin', mimeType: 'application/octet-stream', buffer: source};
  await page.goto('./'); await f('source-file').setInputFiles(file);
  await f('backend').selectOption('cpu'); await f('block').selectOption('1024'); await page.getByText('AutoTune', {exact: true}).click();
  await expect(f('auto')).not.toBeChecked();
  await f('settings').getByText('Обучение и ограничения').click(); await f('steps').fill('100');
  await f('start').click(); await expect(f('loss')).not.toHaveText('—', {timeout: 25_000});
  await f('pause').click(); await f('save').click();
  await expect(f('logs')).toContainText('Контрольная точка сохранена · веса и Adam', {timeout: 15_000});
  await page.reload(); await f('projects').click();
  await f('project-list').getByRole('button', {name: /^checkpoint\.bin.*Adam/}).click();
  await expect(f('status')).toHaveText('Выберите исходный файл');
  await f('source-file').setInputFiles({...file, buffer: Buffer.alloc(source.length, 0xda)});
  await f('start').click(); await expect(f('logs')).toContainText('Файл не соответствует контрольной точке (SHA-256)');
  await f('source-file').setInputFiles(file); await f('start').click();
  await expect(f('status')).toHaveText('Проверено · SHA-256', {timeout: 40_000});
  expect(await downloaded(page, 'extract')).toEqual(source);
});

test('production: built-in MPEG samples work under the subpath, mobile stays within the viewport', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto('./');
  for (const [kind, name] of [['mp3','tone.mp3'], ['mp4','pattern.mp4']]) {
    await page.locator('#sample').selectOption(kind); await page.locator('#demo').click();
    await expect(page.locator('#file-info')).toContainText(name);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('production: autonomous runtime lazily loads both WASM codecs under the subpath', async ({page}) => {
  const source = Buffer.alloc(512, 173), hash = createHash('sha256').update(source).digest(), parts = await Promise.all([2, 3].map(id => compress(source, id)));
  const archive = makeArchive({name: 'wasm.bin', size: source.length * 2, hash: createHash('sha256').update(source).update(source).digest(), strategy: 'classical', parts,
    records: parts.map((p, i) => ({length: source.length, modelLength: 0, dataLength: p.length, fullModelLength: 0, codec: i + 2, hash}))});
  const requests = [];
  page.on('request', r => { if (r.url().endsWith('.wasm')) requests.push(new URL(r.url()).pathname); });
  await page.goto('./');
  const sha = await page.evaluate(async raw => {
    const {NeuroPack} = await import(new URL('./runtime/neuropack.js', document.baseURI).href);
    const a = await NeuroPack.open(Uint8Array.from(raw)); await a.verify(); return a.getInfo().sha256;
  }, [...new Uint8Array(await archive.arrayBuffer())]);
  expect(sha).toBe(createHash('sha256').update(source).update(source).digest('hex'));
  expect(requests.some(s => /^\/studio\/runtime\/assets\/brotli.*\.wasm$/.test(s))).toBeTruthy();
  expect(requests.some(s => /^\/studio\/runtime\/assets\/zstd.*\.wasm$/.test(s))).toBeTruthy();
});

test('production: Recompress adopts a strictly smaller verified archive after confirmation', async ({page}) => {
  const source = Buffer.alloc(3072, 205), hash = createHash('sha256').update(source).digest();
  const archive = makeArchive({name: 'recompress.bin', size: source.length, hash, strategy: 'classical', parts: [source],
    records: [{length: source.length, codec: 0, modelLength: 0, fullModelLength: 0, dataLength: source.length, hash}]});
  const f = id => page.locator(`#${id}`);
  await page.goto('./');
  await f('archive-file').setInputFiles({name: 'old.npack', mimeType: 'application/x-npack', buffer: Buffer.from(await archive.arrayBuffer())});
  await expect(f('status')).toHaveText('Проверено · SHA-256');
  await f('strategy').selectOption('classical');
  const dialog = page.waitForEvent('dialog'); await f('recompress').click();
  const confirmation = await dialog; expect(confirmation.message()).toContain('Проверенный архив меньше'); await confirmation.accept();
  await expect(f('status')).toHaveText('Проверено · SHA-256');
  const next = await downloaded(page, 'download'); expect(next.length).toBeLessThan(archive.size);
  expect(await downloaded(page, 'extract')).toEqual(source);
});

test('production: Auto escalates a failed block, keeps later progress, and resumes only the gap after reload', async ({page}) => {
  const f = id => page.locator(`#${id}`), source = Buffer.alloc(3072, 0xa5);
  let x = 79504;
  for (let i = 1024; i < 2048; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; source[i] = x & 255; }
  const file = {name: 'auto-gap.bin', mimeType: 'application/octet-stream', buffer: source};
  await page.goto('./'); await f('source-file').setInputFiles(file);
  await f('backend').selectOption('cpu'); await f('block').selectOption('1024');
  await f('strategy').selectOption('pure'); await f('profile').selectOption('Auto');
  await f('settings').getByText('Обучение и ограничения').click();
  await f('steps').fill('24'); await f('candidates').fill('1'); await f('seconds').fill('20');
  await expect(f('profile')).toHaveValue('Auto');
  await f('start').click(); await expect(f('status')).toHaveText('Не проверено блоков: 1', {timeout: 35_000});
  const grid = f('block-grid');
  for (const i of [1, 3]) await expect(grid.getByRole('button', {name: `Блок ${i}`, exact: true})).toHaveAttribute('data-state', 'verified');
  await expect(grid.getByRole('button', {name: 'Блок 2', exact: true})).toHaveAttribute('data-state', 'error');
  await expect(f('logs')).toContainText('Блок 2 · Auto → Balanced');
  await expect(f('percent')).toHaveText('66%'); await expect(f('download')).toBeDisabled();
  const prefix = await NeuroPack.open(await downloaded(page, 'prefix'));
  expect(prefix.getInfo().count).toBe(1);
  expect(Buffer.from(await prefix.decodeBlock(0))).toEqual(source.subarray(0, 1024));
  await page.reload(); await f('projects').click();
  await f('project-list').getByRole('button', {name: /^auto-gap\.bin/}).click();
  await expect(f('status')).toHaveText('Выберите исходный файл');
  await f('source-file').setInputFiles(file);
  await expect(f('status')).toHaveText('Готово к сверке SHA-256');
  await expect(f('start-label')).toHaveText('Продолжить');
  await expect(f('percent')).toHaveText('66%');
  await f('start').click(); await expect(f('status')).toHaveText('Не проверено блоков: 1', {timeout: 35_000});
  await expect(f('logs')).toContainText('Блок 2 · Auto → Fast');
  await expect(f('logs')).not.toContainText('Блок 1 · Auto');
  await expect(f('logs')).not.toContainText('Блок 3 · Auto');
  await expect(f('percent')).toHaveText('66%');
});

test('production: retrain one selected block, continue from another, and skip already verified blocks', async ({page}) => {
  const f = id => page.locator(`#${id}`), source = Buffer.alloc(5120, 165);
  const tile = n => f('block-grid').getByRole('button', {name: `Блок ${n}`, exact: true});
  await page.goto('./');
  await f('source-file').setInputFiles({name: 'selected.bin', mimeType: 'application/octet-stream', buffer: source});
  await f('block').selectOption('1024'); await f('strategy').selectOption('classical');
  await tile(3).click(); await f('retrain-block').click();
  await expect(f('status')).toHaveText('Блок 3 проверен · осталось 4');
  await expect(f('percent')).toHaveText('20%');
  await expect(tile(3)).toHaveAttribute('data-state', 'fallback');
  await expect(tile(1)).toHaveAttribute('data-state', 'waiting');
  await tile(5).click(); await f('start').click();
  await expect(f('status')).toHaveText('Проверено · SHA-256');
  const verified = async () => (await f('logs').locator('> div > span').allTextContents()).filter(l => /Блок \d+ .* · проверен$/.test(l)).map(l => Number(l.match(/Блок (\d+)/)[1]));
  expect(await verified()).toEqual([3, 5, 1, 2, 4]);
  await tile(3).click(); await f('retrain-block').click();
  await expect(f('status')).toHaveText('Проверено · SHA-256');
  expect(await verified()).toEqual([3, 5, 1, 2, 4, 3]);
  expect(await downloaded(page, 'extract')).toEqual(source);
});

test('production: continuing after a selection made on pause starts at the chosen block', async ({page}) => {
  const f = id => page.locator(`#${id}`), source = Buffer.alloc(5120, 165);
  await page.goto('./');
  await f('source-file').setInputFiles({name: 'paused-selection.bin', mimeType: 'application/octet-stream', buffer: source});
  await f('backend').selectOption('cpu'); await f('block').selectOption('1024');
  await page.getByText('AutoTune', {exact: true}).click();
  await f('start').click(); await expect(f('loss')).not.toHaveText('—', {timeout: 25_000});
  await f('pause').click(); await expect(f('status')).toHaveText('Пауза');
  await f('block-grid').getByRole('button', {name: 'Блок 5', exact: true}).click();
  await f('pause').click(); await expect(f('logs')).toContainText('Продолжение с блока 5');
  await expect(f('status')).toHaveText('Проверено · SHA-256', {timeout: 35_000});
  const logs = await f('logs').locator('> div > span').allTextContents();
  const afterSwitch = logs.slice(logs.findIndex(l => l.startsWith('Продолжение с блока 5')) + 1);
  expect(afterSwitch.find(l => /^Блок \d+ .* · проверен$/.test(l))).toMatch(/^Блок 5 /);
});

test('production: AutoTune shows pre/post quantization and distinguishes exact oversized Pure output', async ({page}) => {
  const f = id => page.locator(`#${id}`), source = Buffer.alloc(96, 165);
  await page.goto('./');
  await f('source-file').setInputFiles({name: 'tiny-pure.bin', mimeType: 'application/octet-stream', buffer: source});
  await f('backend').selectOption('cpu'); await f('block').selectOption('1024');
  await f('strategy').selectOption('pure'); await f('profile').selectOption('Fast');
  await f('start').click(); await expect(f('status')).toHaveText('Проверено · SHA-256', {timeout: 35_000});
  await expect(f('metrics')).toContainText('FP32 до квантования');
  await expect(f('metrics')).toContainText(/\d\.\d{2}e-\d+/);
  await expect(f('compression-result')).toContainText('без выигрыша в размере');
  await page.getByText('История AutoTune', {exact: true}).click();
  await expect(f('candidates-table')).toContainText('причина завершения');
  const archive = await NeuroPack.open(await downloaded(page, 'download'));
  expect(archive.getInfo().archiveBytes).toBeGreaterThan(source.length);
  expect(Buffer.from(await (await archive.decode()).arrayBuffer())).toEqual(source);
});
