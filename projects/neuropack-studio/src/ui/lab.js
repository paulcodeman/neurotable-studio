// SPDX-License-Identifier: GPL-3.0-or-later
import {$, bytes, fmt, time} from './settings.js';
import {plot} from './visuals.js';
import {strategies} from '../core/format.js';

const axis = (id, title, values) => `<fieldset data-axis="${id}"><legend>${title}</legend>${values.map(([value, text, checked]) =>
  `<label><input type="checkbox" value="${value}" ${checked ? 'checked' : ''}>${text}</label>`).join('')}</fieldset>`;

export function initLab({start, repeat, save}) {
  $('lab').innerHTML = `<div class="lab-layout"><section class="panel"><div class="panel-head"><h2>Матрица экспериментов</h2><small>BATCH</small></div><div class="lab-options">
  ${axis('strategy','Методы',[['pure','Pure Neural',true],['hybrid','Hybrid Auto',true],['xor','XOR'],['ecc','ECC'],['delta','Weight Delta'],['classical','Classical']])}
  ${axis('architecture','Архитектуры',[['current','Из студии',true],['small','8 · ReLU · bits'],['wide','24, 16 · Tanh · group 4'],['class','8 · ReLU · 256 logits']])}
  ${axis('encoding','Позиция',[['current','Из студии',true],['binary','Binary'],['normalized','Normalized'],['fourier','Fourier'],['multilevel','Multilevel'],['combined','Combined']])}
  ${axis('precision','Точность',[['INT8','INT8',true],['FP32','FP32'],['FP16','FP16'],['INT16','INT16'],['INT4','INT4'],['INT2','INT2'],['Mixed','Mixed']])}
  ${axis('block','Размер блока',[['current','Из студии',true],['1024','1 КиБ'],['4096','4 КиБ'],['16384','16 КиБ']])}
  ${axis('inherit','Наследование',[['off','Выкл.',true],['on','Warm start']])}
  <p class="muted compact" id="lab-source">Используется файл из студии.</p><div class="sessions"><button class="primary" id="lab-run">Запустить серию</button><button id="lab-stop" disabled>Стоп</button></div><p class="muted compact" id="lab-state" role="status">До 24 комбинаций на серию.</p></div></section>
  <section class="panel"><div class="panel-head"><h2>Парето: размер ↔ время</h2><small>MEASURED RESULTS</small></div><p class="muted compact">X — время кодирования, мс. Y — проверенный архив, байты. Бирюзовые точки — Парето-фронт для текущего файла.</p><canvas class="chart" id="pareto" aria-label="График Парето"></canvas><div class="sessions"><button id="lab-json" disabled>JSON</button><button id="lab-csv" disabled>CSV</button><button id="lab-clear" disabled>Очистить</button></div><div id="lab-table" class="table-wrap"></div></section></div>`;
  let reports = [], activeSource = undefined;
  const chart = () => {
    const valid = reports.filter(r => r.stats && r.stats.sha256 === activeSource).sort((a, b) => a.stats.durationMs - b.stats.durationMs || a.stats.archiveBytes - b.stats.archiveBytes);
    let smallest = Infinity;
    const frontier = [];
    for (const r of valid) if (r.stats.archiveBytes < smallest) { smallest = r.stats.archiveBytes; frontier.push(r); }
    const coords = r => [r.stats.durationMs, r.stats.archiveBytes, frontier.includes(r)];
    plot($('pareto'), valid.map(coords), {scatter: true, frontier: frontier.map(coords)});
    return frontier;
  };
  const redraw = () => {
    const frontier = chart();
    const table = document.createElement('table');
    table.innerHTML = '<thead><tr><th>Стратегия</th><th>Слои / вход / Q</th><th>Блок</th><th>NPACK</th><th>Время</th><th>Seed</th><th></th></tr></thead><tbody></tbody>';
    const body = table.tBodies[0];
    for (const r of reports.slice().reverse()) {
      const row = body.insertRow(); row.dataset.frontier = frontier.includes(r); row.title = `${r.source}: ${r.error ?? r.stats?.sha256 ?? ''}`;
      for (const field of [strategies[r.config.strategy], `${r.config.architecture.hidden.join(',')} / ${r.config.architecture.encoding} / ${r.config.precision}`,
        r.stats?.blockSize ?? r.config.block, r.stats ? bytes(r.stats.archiveBytes) : 'Не прошёл', time(r.stats?.durationMs), r.config.seed]) row.insertCell().textContent = field;
      const button = document.createElement('button'); button.textContent = 'Повторить'; button.onclick = () => repeat(r); row.insertCell().append(button);
    }
    $('lab-table').replaceChildren(table);
    for (const id of ['lab-json', 'lab-csv', 'lab-clear']) $(id).disabled = !reports.length;
  };
  $('lab-run').onclick = () => start(makeMatrix);
  $('lab-json').onclick = () => save(new Blob([JSON.stringify(reports, null, 2)], {type: 'application/json'}), 'neuropack-lab.json');
  $('lab-csv').onclick = () => {
    const cell = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
    const rows = [['strategy','profile','seed','hidden','encoding','activation','output','group','precision','inherit','block','archive_bytes','neural_bytes','encode_ms','sha256','error']];
    for (const {config: c, stats: s, error} of reports) rows.push([c.strategy,c.profile,c.seed,c.architecture.hidden,c.architecture.encoding,c.architecture.activation,
      c.architecture.output,c.architecture.group,c.precision,c.inherit,s?.blockSize ?? c.block,s?.archiveBytes,s?.neuralBytes,s?.durationMs,s?.sha256,error]);
    save(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], {type: 'text/csv;charset=utf-8'}), 'neuropack-lab.csv');
  };
  $('lab-clear').onclick = () => { reports = []; activeSource = undefined; redraw(); };
  const observer = new ResizeObserver(chart); observer.observe($('pareto'));
  return {
    add(report) { reports.push(report); if (report.stats?.sha256) activeSource = report.stats.sha256; redraw(); },
    setFile(file) { $('lab-source').textContent = file ? `${file.name} · ${bytes(file.size)} · seed из студии` : 'Выберите исходный файл в студии.'; },
    state(text, active) { $('lab-state').textContent = text; $('lab-run').disabled = active; $('lab-stop').disabled = !active; }, redraw
  };
}

function makeMatrix(c) {
  const keys = ['strategy','architecture','encoding','precision','block','inherit'];
  let combinations = [[]];
  for (const key of keys) {
    const values = Array.from(document.querySelectorAll(`[data-axis=${key}] input:checked`), n => n.value);
    if (!values.length) throw Error(`Выберите хотя бы одно значение: ${key}`);
    combinations = combinations.flatMap(row => values.map(v => [...row, v]));
    if (combinations.length > 24) throw Error(`Слишком много сочетаний (${fmt(combinations.length)}). Лимит — 24.`);
  }
  return combinations.map(([strategy, arch, encoding, precision, block, inherit]) => {
    const architecture = {...c.architecture, ...({small: {hidden: [8], activation: 'relu', output: 'bits', group: 1},
      wide: {hidden: [24, 16], activation: 'tanh', output: 'group', group: 4}, class: {hidden: [8], activation: 'relu', output: 'class', group: 1}})[arch]};
    if (encoding !== 'current') architecture.encoding = encoding;
    return {...c, strategy, architecture, precision, block: block === 'current' ? c.block : Number(block), inherit: inherit === 'on', auto: false, parallel: 1};
  });
}
