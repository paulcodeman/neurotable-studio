// SPDX-License-Identifier: GPL-3.0-or-later
import './styles/studio.css';
import licenseUrl from '../LICENSE?url';
import {markup} from './ui/markup.js';
import {$, bytes, fmt, time, rate, bindProfiles, setSettings, settings, previewSettings} from './ui/settings.js';
import {plot, renderBytes} from './ui/visuals.js';
import {sampleFile} from './ui/samples.js';
import {initLab} from './ui/lab.js';
import {read} from './core/bytes.js';
import {strategies} from './core/format.js';
import {correctionNames} from './codecs/residual.js';
import {classicalNames} from './codecs/classical.js';
import {listProjects, loadProject, removeProject} from './storage/projects.js';

$('app').innerHTML = markup;
$('license-text').href = licenseUrl;
$('licensed-files').hidden = !import.meta.env.PROD;
const worker = new Worker(new URL('./workers/archive.worker.js', import.meta.url), {type: 'module'});
const send = (action, extra) => worker.postMessage({action, ...extra});
const primary = {file: null, archive: null, stats: null, id: null, checkpoint: null, busy: '', paused: false, page: 0, count: 0, selected: 0,
  blockSize: 0, summaries: new Map(), statusByBlock: new Map(), failures: new Map(), telemetry: [], candidates: [], preview: null, history: [], logCount: 0, checked: 0, saved: 0};
const s = primary;
let inspectId = 0, labQueue, runtimeInfo;
const show = (id, value) => { $(id).textContent = value; };
const pct = v => v == null ? '—' : `${fmt(v * 100)}%`;
const on = (id, event, fn) => $(id).addEventListener(event, fn);
const click = (id, fn) => on(id, 'click', fn);

function download(blob, name) {
  const a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = String(name || 'data.bin').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function log(message, error = false) {
  const el = document.createElement('div'), timestamp = document.createElement('time'), text = document.createElement('span');
  timestamp.textContent = new Date().toLocaleTimeString('ru-RU'); text.textContent = message;
  if (error) el.className = 'error'; el.append(timestamp, text); $('logs').append(el);
  if ($('logs').children.length > 200) $('logs').firstElementChild.remove();
  $('logs').scrollTop = $('logs').scrollHeight;
  show('log-count', `${fmt(++s.logCount)} СОБЫТИЙ`);
}
function status(message, state = '') { show('status', message); $('status').dataset.state = state; }
function buttons() {
  const busy = !!s.busy, running = s.busy === 'run' || s.busy === 'recompress';
  for (const id of ['drop', 'demo', 'open-archive', 'projects', 'probe', 'backend']) $(id).disabled = busy;
  for (const el of $('settings').querySelectorAll('input,select')) el.disabled = busy || el.id === 'group' && $('output').value !== 'group';
  $('start').disabled = busy || !s.file;
  show('start-label', !busy && (s.checkpoint || s.retry) ? 'Продолжить' : 'Запустить');
  $('new-run').hidden = busy || !s.file || !(s.checkpoint || s.retry || s.archive);
  $('pause').disabled = !running; $('pause').textContent = s.paused ? 'Продолжить' : 'Пауза';
  $('stop').disabled = !running; $('skip').disabled = !running || s.paused;
  $('save').disabled = !running;
  $('retry').disabled = busy || !s.id || !s.file || !s.retry;
  $('prefix').disabled = busy || !s.file || !s.id || !s.saved || !!s.archive;
  for (const id of ['download','extract','extract-stream','recompress']) $(id).disabled = busy || !s.archive;
  $('lab-run').disabled = busy || !s.file;
  blockActions();
}
function blockActions() {
  const pausedTraining = s.paused && ['run', 'recompress'].includes(s.busy);
  const unavailable = !s.file || !s.selectedExplicit || s.selected >= s.count || !!s.afterStop || (!!s.busy && !pausedTraining);
  $('retrain-block').disabled = unavailable;
  $('continue-block').disabled = unavailable || s.summaries.size >= s.count;
}
function progress(done, total, verified = false) {
  const value = verified ? 100 : Math.min(99, total ? Math.floor(100 * done / total) : 0);
  $('progress').value = value;
  $('percent').innerHTML = `${value}<span>%</span>`;
  show('progress-label', `${bytes(done)} / ${bytes(total)}`);
}
function rows(id, data) {
  const nodes = Object.entries(data).filter(([, value]) => value !== undefined).map(([key, value]) => {
    const line = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = key; dd.textContent = value; line.append(dt, dd); return line;
  });
  $(id).replaceChildren(...nodes);
}
function modelMetrics(m = {}, summary, final) {
  show('bit', pct(m.bitAccuracy)); show('byte', pct(m.byteAccuracy));
  show('loss', m.loss == null ? '—' : m.loss.toFixed(5)); show('bad', m.incorrectBytes == null ? '—' : fmt(m.incorrectBytes));
  rows('metrics', {
    'Неверных битов': m.incorrectBits == null ? '—' : fmt(m.incorrectBits), 'Модель в архиве': bytes(summary?.compressedModelBytes ?? m.storedModel),
    'Веса до сжатия': m.weights == null ? undefined : bytes(m.weights),
    'Модель до энтропии': m.serializedModel == null ? undefined : bytes(m.serializedModel),
    'Лимит модели': m.modelBudget == null ? undefined : bytes(m.modelBudget),
    'Поправки': bytes(summary?.correctionBytes ?? m.correction), 'Метаданные': bytes(summary?.metadataBytes ?? m.metadata),
    'Параметры': m.parameters == null ? undefined : fmt(m.parameters), 'Группа': m.architecture?.group == null ? undefined : bytes(m.architecture.group),
    'FP32 до квантования · биты / байты': m.before ? `${pct(m.before.bitAccuracy)} / ${pct(m.before.byteAccuracy)}` : undefined,
    [`После · ${m.precision ?? 'Q'} · биты / байты`]: m.precision && m.bitAccuracy != null ? `${pct((m.afterPreview ?? m).bitAccuracy)} / ${pct((m.afterPreview ?? m).byteAccuracy)}` : undefined,
    'Охват сравнения': m.sampled || m.before?.sampled ? 'Одинаковые первые 4 КиБ' : undefined,
    'Learning rate': m.lr == null ? undefined : rate(m.lr), 'Ошибочные группы в выборке': m.hardRows == null ? undefined : fmt(m.hardRows),
    'Шагов / с': m.speed == null ? undefined : fmt(m.speed), 'Осталось ≈': m.remaining == null ? undefined : time(m.remaining),
    'Тензоры': m.memory?.numBytes == null ? undefined : `${bytes(m.memory.numBytes)}${m.memory.unreliable ? ' ≈' : ''}`,
    'Пик тензоров ≈': final?.peakTensorBytes ? bytes(final.peakTensorBytes) : undefined,
    'Время обучения': time(m.trainMs), 'Кодирование': final?.durationMs ? `${bytes(final.originalBytes * 1000 / final.durationMs)}/с` : undefined,
    'Декодирование': final?.decodeMs ? `${bytes(final.originalBytes * 1000 / final.decodeMs)}/с` : undefined,
    'Проверка': final?.verified ? 'SHA-256 ✓' : undefined
  });
}

function sizeBars(stats, baseline) {
  const source = stats?.originalBytes ?? s.file?.size;
  const comparison = {...(baseline ?? stats?.baseline), Raw: baseline?.Raw ?? stats?.baseline?.Raw ?? source};
  const names = ['Raw', 'gzip', 'Brotli', 'Zstandard'];
  const bars = names.filter(n => comparison[n] != null).map(n => [n, comparison[n]]);
  if (stats?.archiveBytes != null) bars.push(['NPACK', stats.archiveBytes]);
  const max = Math.max(1, ...bars.map(([, n]) => n));
  $('sizes').replaceChildren(...bars.map(([name, n]) => {
    const line = document.createElement('div');
    line.innerHTML = '<div class="bar-label"><span></span><b></b></div><div class="bar-track"><i></i></div>';
    line.querySelector('span').textContent = name; line.querySelector('b').textContent = bytes(n);
    line.querySelector('i').style.width = `${n / max * 100}%`;
    if (name === 'NPACK') line.querySelector('i').className = 'neural'; return line;
  }));
  show('archive-size', bytes(stats?.archiveBytes));
  show('compression-result', !stats ? '—' : stats.archiveBytes < source ? 'Архив меньше оригинала' : 'Восстановление точное · без выигрыша в размере');
  show('ratio', stats?.archiveBytes == null ? 'Ожидает проверенный архив' : source ?
    `${fmt(source / stats.archiveBytes)}× · экономия ${pct(1 - stats.archiveBytes / source)} · нейронно ${pct(stats.neuralBytes / source)}` : 'Пустой исходный файл');
  show('runtime-size', runtimeInfo ? `Runtime ${bytes(runtimeInfo.bytes)} · ядро ${bytes(runtimeInfo.entryBytes)}${stats ? ` · с архивом ${bytes(runtimeInfo.bytes + stats.archiveBytes)}` : ''}` : 'Runtime измеряется в production-сборке.');
}

const PAGE = 36;
function blockMap() {
  const maxPage = Math.max(0, Math.ceil(s.count / PAGE) - 1); s.page = Math.min(maxPage, s.page);
  show('map-count', `${fmt(s.count)} БЛОКОВ`); show('map-page', s.count ? `${s.page + 1} / ${maxPage + 1}` : '—');
  $('prev-page').disabled = !s.page; $('next-page').disabled = s.page >= maxPage;
  const nodes = [];
  for (let i = s.page * PAGE; i < Math.min(s.count, (s.page + 1) * PAGE); i++) {
    const button = document.createElement('button'), summary = s.summaries.get(i);
    button.type = 'button'; button.dataset.index = i; button.textContent = (i + 1).toString().padStart(2, '0');
    button.dataset.state = s.statusByBlock.get(i) ?? (summary ? summary.fallback ? 'fallback' : 'verified' : 'waiting');
    button.title = `Блок ${i + 1} · ${summary?.method ?? s.failures.get(i) ?? button.dataset.state}`;
    button.setAttribute('aria-label', `Блок ${i + 1}`); button.setAttribute('aria-pressed', i === s.selected);
    nodes.push(button);
  }
  $('block-grid').replaceChildren(...nodes);
  blockDetails();
}
function blockDetails(extra) {
  const summary = s.summaries.get(s.selected), model = extra?.architecture ?? summary?.candidate?.architecture;
  const method = summary && `${summary.method}${summary.delta ? ' · delta' : ''}${summary.profile && summary.profile !== 'fallback' ? ` · ${summary.profile}` : ''} · ${bytes(summary.originalBytes)} → ${bytes(summary.size)}`;
  show('block-detail', !s.count ? 'Нет блоков' : `#${s.selected + 1} · ${method ?? s.failures.get(s.selected) ?? s.statusByBlock.get(s.selected) ?? 'Ожидание'}${model ? ` · [${model.hidden.join(', ')}] ${model.activation} · ${model.encoding} · ${extra?.precision ?? summary?.candidate?.precision}` : ''}${summary?.encodeMs != null ? ` · ${time(summary.encodeMs)} · проверен` : ''}`);
}
async function refreshPreview() {
  const id = ++inspectId, offset = Math.max(0, $('offset').valueAsNumber || 0);
  if (s.archive && s.count) { send('inspect', {index: s.selected, offset, request: id, generated: s.generated}); return; }
  if (!s.file) return renderBytes();
  if (!offset && s.preview?.index === s.selected) return renderBytes(s.preview);
  const start = s.selected * s.blockSize, length = Math.max(0, Math.min(4096, s.blockSize - offset, s.file.size - start - offset));
  const original = await read(s.file, start + offset, length);
  if (id === inspectId) renderBytes({original, offset: start + offset});
}

function chart() {
  const key = $('plot-mode').value;
  const records = key === 'progress' ? s.history : ['size','weights','correction','tradeoff'].includes(key) ? s.candidates.filter(p => p.type === 'candidate') :
    key === 'best' ? s.telemetry.filter(p => p.best != null) : s.telemetry.filter(p => p.step != null);
  plot($('chart'), records.map((p, i) => key === 'tradeoff' ? [p.storedModel, p.size] : key === 'progress' ? [i + 1, p.verified] : [p.totalSteps ?? i + 1, p[key]]), {scatter: key === 'tradeoff'});
}
function candidateTable() {
  const table = document.createElement('table');
  table.innerHTML = '<thead><tr><th>Блок / №</th><th>MLP · группа</th><th>Шаг / Q</th><th>LR</th><th>Байты</th><th>Результат / причина завершения</th></tr></thead><tbody></tbody>';
  for (const p of s.candidates.slice(-70).reverse()) {
    const row = table.tBodies[0].insertRow();
    if (p.correctionTrials?.length) row.title = p.correctionTrials.map(({code, compression, bytes: size}) => `${correctionNames[code]} + ${classicalNames[compression]}: ${bytes(size)}`).join('\n');
    for (const v of [`${p.index + 1} / ${p.i + 1}`, p.architecture ? `[${p.architecture.hidden}] · ${p.architecture.encoding} · ${p.architecture.group}` : p.stage ?? '—',
      `${p.step ?? '—'} / ${p.precision ?? '—'}`, rate(p.lr), p.size != null ? bytes(p.size) : '—',
      p.reason ?? p.rejectedReason ?? (p.valid ? `Проверен · ${fmt(p.incorrectBytes)} ошибок до поправок` : 'Отклонён')]) row.insertCell().textContent = v;
  }
  $('candidates-table').replaceChildren(table);
}

function reset(keepArchive = false) {
  if (!keepArchive) { s.archive = null; s.stats = null; s.generated = false; }
  s.page = 0; s.selected = 0; s.selectedExplicit = false; s.selectedWhilePaused = false; s.afterStop = null; s.summaries.clear(); s.statusByBlock.clear(); s.failures.clear(); s.telemetry = []; s.candidates = []; s.history = [];
  s.checked = 0; s.saved = 0; s.preview = null; s.retry = false; s.resumeKind = null; s.lastIndex = undefined; s.totalSteps = 0; s.trainerSteps = new Map(); $('offset').value = 0;
  progress(0, s.file?.size ?? 0); show('progress-title', 'Проверка блоков'); show('current-block', 'Блок —');
  show('step', 'Шаг —'); show('final-progress', 'SHA-256 · ожидание'); modelMetrics(); sizeBars(s.stats); chart(); candidateTable();
}
function showFile(file) {
  const name = document.createElement('b'), line = document.createElement('span');
  name.textContent = file.name; line.textContent = `${bytes(file.size)} · ${file.type || 'байтовый поток'}`;
  $('file-info').replaceChildren(name, line);
}
function showCheckpoint(checkpoint) {
  const {meta, active} = checkpoint;
  for (const b of checkpoint.blocks) s.summaries.set(b.index, b.metrics);
  for (const f of meta.failures ?? []) { s.failures.set(f.index, f.message); s.statusByBlock.set(f.index, 'error'); }
  s.saved = meta.prefixBytes ?? meta.verified; s.checked = meta.verified; s.retry = true;
  s.resumeKind = !active && s.failures.size ? 'incomplete' : 'stopped';
  progress(s.checked, meta.size);
  s.candidates.push(...(meta.history ?? [])); candidateTable(); chart();
}
async function source(file) {
  if (!file || s.busy) return;
  s.file = file; s.id = s.checkpoint?.meta.id ?? null; reset(); showFile(file); lab.setFile(file);
  s.recompressPending = false;
  const partition = previewSettings(file); s.blockSize = s.checkpoint?.meta.blockSize ?? partition?.nominal ?? 4096;
  s.count = Math.ceil(file.size / s.blockSize);
  if (s.checkpoint) showCheckpoint(s.checkpoint);
  blockMap(); status(s.checkpoint ? 'Готово к сверке SHA-256' : 'Готово к запуску'); buttons(); await refreshPreview();
  log(`Исходный файл: ${file.name} · ${bytes(file.size)}`);
}
function run({retry = false, resume = false, recompress = false, supplied, startIndex, onlyIndex} = {}) {
  if (!s.file) return;
  const target = onlyIndex ?? startIndex;
  let config = supplied ?? settings();
  if (!resume && target !== undefined) config = {...config, block: s.blockSize};
  if (resume && s.checkpoint && !retry && !supplied) setSettings(s.checkpoint.meta.config);
  if (!resume) s.id = crypto.randomUUID();
  s.recompressPending = recompress;
  s.busy = recompress ? 'recompress' : 'run';
  if (!resume) {
    reset(recompress);
    if (target !== undefined) {
      s.selected = target; s.selectedExplicit = true; s.page = Math.floor(target / PAGE);
    }
  }
  else { s.lastIndex = undefined; s.trainerSteps.clear(); }
  s.paused = false; s.selectedWhilePaused = false; buttons();
  status('Чтение файла');
  const action = onlyIndex !== undefined ? `Только блок ${onlyIndex + 1}` : startIndex !== undefined ? `Продолжение с блока ${startIndex + 1}` :
    recompress ? 'Recompress' : resume ? retry ? 'Повтор незавершённых блоков' : 'Продолжение проекта' : 'Запуск';
  log(`${action} · ${strategies[config.strategy]} · ${config.profile} · seed ${config.seed}`);
  send('run', {file: s.file, id: s.id, config: !resume || retry ? config : undefined, retry, resume, startIndex, onlyIndex});
}

function selectionAction(single) {
  const paused = s.paused && !!s.busy;
  const opts = {resume: !!(s.checkpoint || s.retry || s.archive || paused), retry: single || (!paused && s.resumeKind === 'incomplete'), recompress: !!s.recompressPending,
    ...(single ? {onlyIndex: s.selected} : {startIndex: s.selected})};
  if (paused) { s.afterStop = opts; send('stop'); status('Переключение блока'); buttons(); }
  else run(opts);
}

function finishRun(m) {
  const old = s.archive, oldStats = s.stats;
  s.recompressPending = false; s.afterStop = null;
  if (s.busy === 'recompress' && old) {
    const smaller = m.archive.size < old.size;
    if (!smaller || !confirm(`Проверенный архив меньше на ${bytes(old.size - m.archive.size)}. Использовать новый архив?`)) {
      s.busy = ''; s.file = null; buttons();
      log(smaller ? 'Исходный архив оставлен выбранным.' : `Дожатие: ${bytes(m.archive.size)} ≥ ${bytes(old.size)}. Исходный архив сохранён.`);
      send('open', {file: old}); s.busy = 'open'; s.pendingArchive = old; s.pendingStats = oldStats; buttons(); return;
    }
  }
  s.busy = ''; s.paused = false; s.archive = m.archive; s.generated = true; s.stats = m.stats; s.checkpoint = null;
  s.saved = m.stats.originalBytes; s.retry = false; s.summaries = new Map(m.blocks.map(b => [b.index, b])); s.statusByBlock.clear();
  progress(m.stats.originalBytes, m.stats.originalBytes, true);
  status('Проверено · SHA-256'); show('final-progress', 'SHA-256 · OK'); show('progress-title', 'Архив проверен');
  sizeBars(m.stats); const summary = s.summaries.get(s.selected); modelMetrics(summary?.candidate, summary, m.stats); blockMap(); buttons();
  log(`NPACK ${bytes(m.stats.archiveBytes)} · SHA-256 ${m.stats.sha256} · побайтовое совпадение · ${m.stats.compressed ? 'архив меньше оригинала' : 'выигрыша в размере нет'}`);
}

function labRun(queue, expectedHash) {
  if (s.busy || !s.file) return;
  labQueue = {file: s.file, queue, count: queue.length, expectedHash}; nextLab();
}
function nextLab() {
  if (!labQueue || !labQueue.queue.length || labQueue.stop) {
    lab.state(labQueue?.stop ? 'Серия остановлена.' : 'Серия завершена.', false); labQueue = null; s.busy = ''; buttons(); return;
  }
  const config = labQueue.current = labQueue.queue.shift(), number = labQueue.count - labQueue.queue.length;
  s.busy = 'lab'; buttons(); lab.state(`Эксперимент ${number} / ${labQueue.count} · ${strategies[config.strategy]}`, true);
  send('run', {file: labQueue.file, config, id: crypto.randomUUID(), persist: false, expectedHash: labQueue.expectedHash});
}

const lab = initLab({start: matrix => guard(() => labRun(matrix(settings()))), repeat: r => guard(() => {
  if (!s.file || s.file.name !== r.source || s.file.size !== r.sourceSize) throw Error('Выберите исходный файл эксперимента');
  labRun([r.config], r.stats?.sha256);
}), save: download});

function receive(m) {
  if (s.busy === 'lab') {
    if (['result','error','incomplete','stopped'].includes(m.type)) {
      if (m.type !== 'stopped') lab.add({source: labQueue.file.name, sourceSize: labQueue.file.size, config: labQueue.current, stats: m.stats, blocks: m.blocks, error: m.message});
      setTimeout(nextLab, 0);
    }
    return;
  }
  switch (m.type) {
    case 'backendProbe': log(`${m.id}: ${m.available ? 'пробный шаг Adam выполнен' : m.reason}`); break;
    case 'probed': s.busy = ''; status('Проверка backend завершена'); buttons(); break;
    case 'hashing': if ('run' === s.busy) show('final-progress', `Чтение · ${m.total ? pct(m.loaded / m.total) : '0%'}`); break;
    case 'blockTrial': log(`AutoTune · блок ${bytes(m.blockSize)} · ${Number.isFinite(m.score) ? `оценка архива ${bytes(m.score)} по ${bytes(m.sample)} выборки` : 'нет точного кандидата в бюджете пробы'}`); break;
    case 'setup':
      s.count = m.count; s.blockSize = m.blockSize; s.checked = m.verified; s.saved = m.prefixBytes;
      s.summaries = new Map(m.prior.map(b => [b.index, b]));
      for (const f of m.failures) { s.failures.set(f.index, f.message); s.statusByBlock.set(f.index, 'error'); }
      blockMap(); progress(s.checked, m.sourceBytes);
      show('backend-actual', `Фактический backend: ${m.backend}`); status('Активная сессия'); log(`${fmt(m.count)} блоков · шаг ${bytes(m.blockSize)} · ${m.backend}`); break;
    case 'phase':
      s.statusByBlock.set(m.index, m.phase); s.lastIndex = m.index; blockMap();
      show('current-block', `Блок ${m.index + 1} / ${m.count}`); break;
    case 'profileLevel':
      show('step', `Профиль Auto · ${m.profile}`);
      log(`Блок ${m.index + 1} · Auto → ${m.profile}`);
      break;
    case 'baseline': if (m.count === 1) sizeBars(undefined, m.sizes); break;
    case 'training': {
      if (!s.paused) status('Обучение');
      show('step', `${m.profile ? `${m.profile} · ` : ''}Шаг ${m.step} / ${m.limit} · кандидат ${m.i + 1}`);
      const {original, prediction, ...metrics} = m;
      const key = `${m.index}/${m.profileLevel ?? 0}/${m.i}`;
      s.totalSteps += Math.max(0, m.step - (s.trainerSteps.get(key) ?? 0)); s.trainerSteps.set(key, m.step); metrics.totalSteps = s.totalSteps;
      s.telemetry.push(metrics); if (s.telemetry.length > 1000) s.telemetry.shift();
      s.preview = {index: m.index, original, prediction, offset: m.index * s.blockSize};
      if (!$('offset').valueAsNumber && s.selected === m.index) renderBytes(s.preview);
      modelMetrics(metrics); chart(); break;
    }
    case 'candidate':
      s.candidates.push(m); if (s.candidates.length > 500) s.candidates.shift();
      show('progress-title', `Проверка · ${fmt(s.candidates.length)} замеров`);
      modelMetrics(m); chart(); if ($('candidates-table').parentElement.open) candidateTable(); break;
    case 'candidateEnd':
      s.candidates.push(m); if (s.candidates.length > 500) s.candidates.shift();
      if ($('candidates-table').parentElement.open) candidateTable(); break;
    case 'best': s.telemetry.push({best: m.size}); chart(); break;
    case 'rejected': log(`Кандидат ${m.i + 1}: ${m.reason}`); break;
    case 'verifiedBlock':
      s.summaries.set(m.index, m.summary); s.statusByBlock.delete(m.index); s.failures.delete(m.index); s.checked = m.verified; s.saved = m.prefixBytes;
      if (m.related) s.summaries.set(m.related.index, m.related);
      for (const key of s.trainerSteps.keys()) if (key.startsWith(`${m.index}/`)) s.trainerSteps.delete(key);
      s.history.push({verified: m.verified}); if (s.history.length > 1000) s.history.shift();
      if (m.index === s.selected) { s.preview = {index: m.index, ...m.preview, offset: m.index * s.blockSize}; if (!$('offset').valueAsNumber) renderBytes(s.preview); }
      blockMap(); progress(s.checked, m.total); chart(); log(`Блок ${m.index + 1} · ${m.summary.method} · ${bytes(m.summary.size)} · проверен`); break;
    case 'blockFailed':
      if (m.retained) {
        s.statusByBlock.delete(m.index); blockMap();
        log(`Блок ${m.index + 1}: переобучение не прошло, сохранена предыдущая модель · ${m.message}`, true); break;
      }
      s.failures.set(m.index, m.message); s.statusByBlock.set(m.index, 'error'); blockMap();
      log(`Блок ${m.index + 1} отложен · ${m.message}`, true); break;
    case 'final': status(s.paused ? 'Пауза' : 'Проверка архива', s.paused ? 'paused' : ''); show('final-progress', `SHA-256 · ${m.total ? pct(m.checked / m.total) : '—'}`); break;
    case 'saved': log(m.live ? 'Контрольная точка сохранена · веса и Adam' : 'Контрольная точка сохранена · граница блока'); break;
    case 'storageError': log(`IndexedDB: ${m.message}`, true); break;
    case 'result': finishRun(m); candidateTable(); break;
    case 'openProgress': show('final-progress', `SHA-256 · ${m.total ? pct(m.checked / m.total) : '—'}`); break;
    case 'opened': {
      s.file = null; s.checkpoint = null; s.recompressPending = false; lab.setFile(null); reset(); s.busy = ''; s.archive = s.pendingArchive; s.pendingArchive = null;
      s.count = m.info.count; s.checked = m.info.size; s.generated = false;
      s.summaries = new Map(m.blocks.map(b => [b.index, b])); s.stats = s.pendingStats ?? {...m.info, originalBytes: m.info.size,
        neuralBytes: m.blocks.reduce((n, b) => n + (b.fallback ? 0 : b.originalBytes), 0), verified: true}; s.pendingStats = null;
      showFile({name: m.info.name, size: m.info.size, type: '.npack · ' + strategies[m.info.strategy]});
      progress(s.checked, m.info.size, true); status('Проверено · SHA-256'); show('final-progress', 'SHA-256 · OK'); show('progress-title', 'Архив проверен');
      blockMap(); sizeBars(s.stats); buttons(); refreshPreview(); log(`Открыт NPACK · ${m.info.name} · SHA-256 ${m.info.sha256}`); break;
    }
    case 'inspected':
      if (m.request === inspectId) {
        renderBytes({original: m.original, prediction: m.prediction, offset: m.detail.originalOffset + ($('offset').valueAsNumber || 0)});
        blockDetails(m);
        const summary = s.summaries.get(m.index); modelMetrics({...summary?.candidate, ...m.metrics}, summary, s.stats);
      }
      break;
    case 'inspectError': log(m.message, true); break;
    case 'extracted':
      s.busy = '';
      if (m.recompress) {
        s.file = new File([m.blob], m.name); run({recompress: true});
      } else {
        if (m.blob) download(m.blob, m.name);
        if (s.stats) s.stats.decodeMs = m.elapsed;
        modelMetrics({}, undefined, s.stats); status('Проверено · SHA-256');
        log(`Восстановлено · ${bytes(m.size)} · ${time(m.elapsed)}`); buttons();
      }
      break;
    case 'prefix': s.busy = ''; download(m.blob, `${m.name}.prefix.npack`); buttons(); break;
    case 'singleBlockDone':
      s.busy = ''; s.paused = false; s.afterStop = null;
      s.retry = m.remaining > 0; s.resumeKind = s.retry ? 'incomplete' : null;
      if (m.failure) status(m.remaining ? `Блок ${m.index + 1} не проверен` : 'Переобучение не прошло · архив сохранён', 'error');
      else status(`Блок ${m.index + 1} проверен · осталось ${m.remaining}`);
      if (!m.remaining && s.archive && s.file) progress(s.file.size, s.file.size, true);
      buttons(); blockMap(); candidateTable(); break;
    case 'incomplete':
      s.busy = ''; s.paused = false; s.retry = true; s.resumeKind = 'incomplete';
      status(`Не проверено блоков: ${m.failures.length}`, 'error');
      show('final-progress', 'SHA-256 · архив не создан');
      log(`${m.message} Проверенные блоки остаются в проекте.`, true); buttons(); blockMap(); candidateTable(); break;
    case 'stopped':
    case 'error': {
      const task = s.busy; s.busy = ''; s.paused = false; s.pendingArchive = null; s.pendingStats = null;
      s.retry = !!s.id && (task === 'run' || task === 'recompress');
      if (m.type === 'stopped') s.resumeKind = 'stopped';
      if (m.type === 'error' && s.retry && Number.isInteger(s.lastIndex)) s.statusByBlock.set(s.lastIndex, 'error');
      status(m.type === 'stopped' ? 'Остановлено' : 'Ошибка', m.type === 'error' ? 'error' : '');
      log(m.message, m.type === 'error');
      const next = s.afterStop; s.afterStop = null;
      if (m.type === 'stopped' && next) { setTimeout(() => guard(() => run(next)), 0); break; }
      buttons(); blockMap(); candidateTable(); break;
    }
  }
}
worker.onmessage = ({data}) => receive(data);
worker.onerror = e => receive({type: 'error', message: e.message || 'Не удалось запустить Web Worker'});

async function guard(fn) {
  try { await fn(); } catch (e) { log(e.message, true); status('Ошибка', 'error'); if (!s.busy) lab.state(e.message, false); }
}
function extract(recompress = false, handle) {
  if (!s.archive || s.busy) return;
  s.busy = 'extract'; buttons(); status(recompress ? 'Подготовка к дожатию' : 'Распаковка');
  send('extract', {recompress, generated: s.generated, archive: s.archive, handle});
}

bindProfiles(); setSettings(); $('offset').value = 0;
click('drop', () => $('source-file').click());
on('source-file', 'change', e => { guard(() => source(e.target.files[0])); e.target.value = ''; });
on('drop', 'dragover', e => { e.preventDefault(); if (!s.busy) $('drop').classList.add('over'); });
on('drop', 'dragleave', () => $('drop').classList.remove('over'));
on('drop', 'drop', e => { e.preventDefault(); $('drop').classList.remove('over'); guard(() => source(e.dataTransfer.files[0])); });
click('demo', () => guard(async () => source(await sampleFile($('sample').value, $('seed').valueAsNumber))));
click('open-archive', () => $('archive-file').click());
on('archive-file','change', e => { const file = e.target.files[0]; if (file && !s.busy) { s.busy = 'open'; s.pendingArchive = file; status('Проверка NPACK'); buttons(); send('open', {file}); } e.target.value = ''; });
click('probe', () => { s.busy = 'probe'; buttons(); status('Проверка backend'); send('probe'); });
click('start', () => guard(() => run({resume: !!(s.checkpoint || s.retry || (s.selectedExplicit && s.archive && s.id)), retry: s.resumeKind === 'incomplete', recompress: !!s.recompressPending,
  startIndex: s.selectedExplicit ? s.selected : undefined})));
click('new-run', () => guard(() => { const config = settings(); s.checkpoint = null; run({supplied: config}); }));
click('retry', () => guard(() => run({resume: true, retry: true, recompress: !!s.recompressPending, startIndex: s.selectedExplicit ? s.selected : undefined})));
click('continue-block', () => guard(() => selectionAction(false)));
click('retrain-block', () => guard(() => selectionAction(true)));
click('pause', () => guard(() => {
  if (s.afterStop) return;
  if (s.paused && s.selectedWhilePaused) return selectionAction(false);
  s.paused = !s.paused; s.selectedWhilePaused = false;
  send(s.paused ? 'pause' : 'resume'); status(s.paused ? 'Пауза' : 'Активная сессия', s.paused ? 'paused' : ''); buttons();
}));
click('stop', () => send('stop')); click('skip', () => send('skip')); click('save', () => send('save'));
click('download', () => download(s.archive, `${s.file?.name ?? $('file-info').querySelector('b')?.textContent ?? 'archive'}.npack`));
click('extract', () => extract(false)); click('recompress', () => extract(true));
if ('showSaveFilePicker' in window) {
  $('extract-stream').hidden = false;
  click('extract-stream', () => guard(async () => {
    try {
      const suggestedName = $('file-info').querySelector('b')?.textContent?.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') || 'data.bin';
      extract(false, await window.showSaveFilePicker({suggestedName}));
    } catch (e) { if (e.name !== 'AbortError') throw e; }
  }));
}
click('prefix', () => { s.busy = 'prefix'; buttons(); send('prefix', {file: s.file, id: s.id}); });
click('lab-stop', () => { if (labQueue) { labQueue.stop = true; send('stop'); } });
click('license', () => $('license-dialog').showModal());
click('runtime', () => guard(async () => {
  const r = await fetch(`${import.meta.env.BASE_URL}neuropack-runtime.zip`);
  if (!r.ok) throw Error('Runtime недоступен'); download(await r.blob(), 'neuropack-runtime.zip');
}));
for (const tab of ['studio','lab']) click(`tab-${tab}`, () => {
  for (const key of ['studio','lab']) { $(key).hidden = key !== tab; $(`tab-${key}`).setAttribute('aria-selected', key === tab); }
  if (tab === 'studio') chart(); else lab.redraw();
});
document.querySelector('.brand').onclick = e => { e.preventDefault(); $('tab-studio').click(); };
on('settings', 'input', () => {
  const p = previewSettings(s.file);
  if (p && !s.busy && !s.archive && !s.summaries.size && !s.checkpoint && !s.retry) {
    if (p.nominal !== s.blockSize) { s.selected = s.page = 0; s.selectedExplicit = false; }
    s.blockSize = p.nominal; s.count = p.count; blockMap(); blockActions(); refreshPreview();
  }
});
on('settings', 'submit', e => { e.preventDefault(); if (!$('start').disabled) $('start').click(); });
on('block-grid', 'click', e => {
  const i = e.target.closest('button')?.dataset.index;
  if (i != null) {
    s.selected = +i; s.selectedExplicit = true; s.selectedWhilePaused = s.paused;
    $('offset').value = 0; blockMap(); blockActions(); refreshPreview();
    const b = s.summaries.get(s.selected); if (b) modelMetrics(b.candidate, b, s.stats);
  }
});
click('prev-page', () => { s.page--; blockMap(); }); click('next-page', () => { s.page++; blockMap(); });
on('offset','change', () => refreshPreview()); on('map-mode','change', () => refreshPreview());
on('zoom', 'input', () => document.documentElement.style.setProperty('--zoom', $('zoom').value));
on('plot-mode', 'change', chart); new ResizeObserver(chart).observe($('chart'));
on('candidates-table', 'focusin', candidateTable);
click('projects', () => guard(async () => {
  const dialog = $('project-dialog'), list = $('project-list');
  const refresh = async () => {
    const projects = await listProjects(); list.replaceChildren();
    if (!projects.length) list.textContent = 'Сохранённых проектов пока нет.';
    for (const p of projects) {
      const el = document.createElement('div'), open = document.createElement('button'), remove = document.createElement('button');
      el.className = 'project-row'; open.textContent = `${p.name} · ${bytes(p.verified)} / ${bytes(p.size)}${p.active ? ' · Adam' : ''}`;
      open.onclick = () => guard(async () => {
        s.checkpoint = await loadProject(p.id); s.id = p.id; s.file = null; reset();
        setSettings(s.checkpoint.meta.config); s.count = s.checkpoint.meta.count; s.blockSize = s.checkpoint.meta.blockSize;
        showCheckpoint(s.checkpoint);
        showFile({name: p.name, size: p.size, type: 'Контрольная точка · выберите оригинал'}); renderBytes(); blockMap(); buttons();
        status('Выберите исходный файл'); log(`Открыт проект ${p.name}. Для продолжения выберите оригинальный файл.`); dialog.close(); $('source-file').click();
      });
      remove.textContent = 'Удалить'; remove.onclick = () => guard(async () => { await removeProject(p.id); if (s.checkpoint?.meta.id === p.id) s.checkpoint = null; await refresh(); });
      el.append(open, remove); list.append(el);
    }
  };
  await refresh(); dialog.showModal();
}));

if (import.meta.env.PROD) fetch(`${import.meta.env.BASE_URL}runtime-size.json`).then(r => r.ok ? r.json() : null).then(info => {
  if (info) { runtimeInfo = info; $('runtime').disabled = false; sizeBars(s.stats); }
}).catch(() => {});

show('file-info', 'Файл не выбран'); buttons(); renderBytes(); log('Готово. Для первого Pure Neural эксперимента загрузите образец одинаковых байтов.');
$('sample').value = 'sine';
guard(async () => { const file = await sampleFile('sine'); if (!s.file && !s.busy) await source(file); });
