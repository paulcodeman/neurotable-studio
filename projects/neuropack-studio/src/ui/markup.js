// SPDX-License-Identifier: GPL-3.0-or-later
import {strategies} from '../core/format.js';
import {profiles} from '../core/config.js';
import {activations, encodings, groups} from '../core/architecture.js';
import {precisions} from '../core/quantizer.js';

const paths = {
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/>', folder: '<path d="M3 6h6l2 2h10v11H3z"/>',
  archive: '<rect x="4" y="4" width="16" height="5" rx="1"/><path d="M6 9v11h12V9m-8 4h4"/>',
  tune: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
  flask: '<path d="M9 3h6m-5 0v7L4 19a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-9V3M7 15h10"/>',
  play: '<path d="m8 5 12 7-12 7z"/>', download: '<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  chip: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
  shield: '<path d="M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6zM9 12l2 2 4-4"/>',
  chart: '<path d="M4 4v16h16M7 15l4-5 4 3 5-7"/>', file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  terminal: '<path d="m5 7 5 5-5 5m8 0h6"/>'
};
export const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
const options = items => items.map(it => {
  const [key, label] = Array.isArray(it) ? it : [it, it]; return `<option value="${key}">${label}</option>`;
}).join('');
const select = (id, label, items) => `<label>${label}<select id="${id}">${options(items)}</select></label>`;
const number = (id, label, min, max, step = 1) => `<label>${label}<input id="${id}" type="number" min="${min}" max="${max}" step="${step}" required></label>`;
const check = (id, label) => `<label class="switch"><input id="${id}" type="checkbox"><span></span>${label}</label>`;
const panel = (title, glyph, tag, body, attrs = '') => `<section class="panel" ${attrs}><header class="panel-head"><h2>${icon(glyph)}${title}</h2>${tag ? `<small>${tag}</small>` : ''}</header>${body}</section>`;
const logo = `<svg viewBox="0 0 32 32" role="img" aria-label="NeuroPack"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" d="M16 3l12 7v12l-12 7-12-7V10zM4 10l12 7 12-7M16 17v12M10 6.5l12 7v6l-6 3.5-6-3.5v-6l12-7"/><circle cx="16" cy="17" r="2" fill="currentColor"/></svg>`;

export const markup = `
<header class="topbar"><div class="top-inner">
  <a class="brand" href="#studio"><span class="brand-mark">${logo}</span><span>NeuroPack <strong>Studio</strong><small>LOSSLESS COMPRESSION LAB</small></span></a>
  <nav role="tablist" aria-label="Разделы"><button type="button" role="tab" id="tab-studio" aria-controls="studio" aria-selected="true">${icon('grid')}Студия</button><button type="button" role="tab" id="tab-lab" aria-controls="lab" aria-selected="false">${icon('flask')}Research Lab</button></nav>
  <div class="top-actions"><button type="button" id="open-archive">${icon('archive')}<span>Открыть NPACK</span></button><button type="button" id="projects">${icon('folder')}<span>Проекты</span></button><button type="button" id="license" class="badge" title="Лицензия">GPL-3.0+</button></div>
</div></header>
<main class="shell">
  <div class="mast"><div><div class="eyebrow"><i></i> БРАУЗЕРНАЯ ЛАБОРАТОРИЯ <span> / </span> V0.1.0</div><h1>Вес данных<span>.</span></h1><p>Обучайте сети запоминать байты. Проверяйте, сколько места это действительно экономит.</p></div><div class="mast-end"><span class="badge local">${icon('shield')} Только на устройстве</span><span class="mast-note">NPACK FORMAT · V1</span></div></div>
  <input type="file" id="source-file" hidden><input type="file" id="archive-file" accept=".npack,application/x-npack" hidden>
  <section id="studio" role="tabpanel" aria-labelledby="tab-studio" class="studio">
  <div class="workspace">
    <aside class="stack" aria-label="Настройки">
      ${panel('Исходный файл', 'file', '01', `<button type="button" class="drop" id="drop">${icon('upload')}<strong>Загрузить файл</strong><span>или перетащить сюда</span></button><div id="file-info" class="source-info"></div><div class="inline tools">${select('sample', 'Тестовые данные', [['constant','Одинаковые байты'],['pattern','Периодический сигнал'],['sine','Синтетический сигнал'],['text','Повторяющийся текст'],['code','Исходный код'],['json','JSON'],['csv','CSV'],['bmp','BMP'],['png','PNG'],['jpeg','JPEG'],['wav','WAV'],['mp3','MP3'],['mp4','MP4'],['zip','ZIP'],['random','Seeded random'],['crypto','Crypto random']])}<button id="demo" type="button" title="Загрузить тестовые данные">↵</button></div>`)}
      ${panel('Стратегия', 'tune', '02', `<form id="settings" class="settings">
        ${select('strategy', 'Метод архивации', Object.entries(strategies))}${select('profile','Вычислительный профиль',Object.keys(profiles))}<small id="profile-tip" class="muted" hidden>Fast → Balanced → Ultra → Extreme, только если нужен следующий уровень.</small>
        ${select('block','Размер блока', [['auto','Автоматически'],...[1024,4096,16384,65536,262144,1048576,4194304].map(b=>[b,b<1048576?`${b/1024} КиБ`:`${b/1048576} МиБ`]),['custom','Пользовательский']])}<div id="custom-wrap" hidden>${number('custom-block','Байт в блоке',1,4194304)}</div>
        <div class="switch-row">${check('auto','AutoTune')}<span>Поиск по размеру</span></div>
        <details><summary>Архитектура и точность</summary><div class="fields">
          <label>Скрытые слои · через запятую<input id="hidden" required pattern="[0-9 ,]+"></label>
          ${select('activation','Активация',activations)}${select('encoding','Кодирование позиции',encodings)}
          ${select('output','Выход', [['bits','Битовое предсказание'],['group','Группа байтов'],['class','256 классов']])}${select('group','Байт в группе',groups)}
          ${select('precision','Квантование',precisions)}${select('qat','QAT', [['off','Выключено'],'INT16','INT8','INT4','INT2'])}
          <p class="muted compact" id="parameter-count"></p>
        </div></details>
        <details><summary>Обучение и ограничения</summary><div class="fields split">
          ${number('steps','Шагов',1,100000)}${number('candidates','Кандидатов',1,24)}${number('batch','Batch size',1,2048)}${number('seed','Seed',0,4294967295)}
          ${number('lr','Learning rate',1e-8,1,'any')}${number('minLR','Min. LR',1e-8,1,'any')}${number('decay','LR decay',.01,1,'any')}${number('clip','Grad. clip',0,100,'any')}
          ${number('blockSeconds','Сек. / блок',.01,86400,'any')}${number('seconds','Общий бюджет, с',.01,86400,'any')}${number('memory','Память, МиБ',16,2048)}${number('modelKB','Модель, КиБ',1,12288)}
          ${number('modelPercent','Модель ≤ % блока · AutoTune',1,10000)}${number('focusPercent','Выборка ошибок, %',0,80)}
          ${number('parity','ECC символов',2,32)}${number('parallel','CPU workers',1,4)}${check('inherit','Warm start')}${check('cascade','Каскад XOR · EXP')}
        </div></details>
      </form>`)}
      ${panel('Вычисления', 'chip', '', `<div class="inline">${select('backend','Backend', [['auto','Auto · GPU → CPU'],'webgpu','webgl','cpu'])}<button id="probe" type="button" title="Проверить backend">Тест</button></div><p id="backend-actual" class="muted compact">Проверяется перед обучением</p>`)}
    </aside>
    <div class="stack center">
      ${panel('Ход обработки', 'chip', '<span class="status-dot"></span><span id="status">Готово к запуску</span>', `<div class="progress-info"><strong id="percent">0<span>%</span></strong><div><b id="progress-title">Проверка блоков</b><span id="progress-label">0 / 0 Б</span></div></div><progress id="progress" max="100" value="0" aria-label="Проверенные байты"></progress><div class="progress-foot"><span id="current-block">Блок —</span><span id="step">Шаг —</span><span id="final-progress">SHA-256 · ожидание</span></div><div class="sessions"><button type="button" id="start" class="primary">${icon('play')}<span id="start-label">Запустить</span></button><button type="button" id="pause" disabled>Пауза</button><button type="button" id="stop" disabled>Стоп</button><button type="button" id="skip" disabled>Пропустить</button><button type="button" id="new-run" hidden>Новая сессия</button></div>`, 'id="processing"')}
      ${panel('Байтовый микроскоп', 'grid', 'LIVE PREVIEW', `<div class="preview-grid"><figure><figcaption><i></i> Оригинал</figcaption><div class="screen"><canvas id="original" aria-label="Байты оригинала"></canvas><small id="empty-original">Нет данных</small></div></figure><figure><figcaption><i></i> Предсказание</figcaption><div class="screen"><canvas id="prediction" aria-label="Байты предсказания"></canvas><small id="empty-prediction">Ожидает модель</small></div></figure><figure><figcaption><i></i> Различия</figcaption><div class="screen"><canvas id="difference" aria-label="Байты различий"></canvas><small id="empty-difference">Ожидает пару</small></div></figure></div><div class="preview-tools inline">${select('map-mode','Режим', [['bytes','Яркость байтов'],['bits','Битовая карта'],['xor','XOR'],['errors','Ошибки байтов']])}${number('offset','Смещение · Б',0,4194303)}<label class="zoom">Масштаб<input type="range" id="zoom" min="1" max="4" value="1" step=".25"></label></div><details class="hex"><summary>Hex viewer</summary><pre id="hex">—</pre></details>`)}
      ${panel('Карта блоков', 'grid', '<span id="map-count">0 БЛОКОВ</span>', `<div class="block-grid" id="block-grid"></div><div class="map-footer"><div class="legend"><span class="waiting">Ожидание</span><span class="training">Обучение</span><span class="verified">Проверен</span><span class="fallback">Fallback</span></div><div class="pager"><button id="prev-page" type="button" aria-label="Предыдущая страница">←</button><span id="map-page">—</span><button id="next-page" type="button" aria-label="Следующая страница">→</button></div></div><div class="muted block-detail" id="block-detail">Выберите блок, чтобы посмотреть детали.</div><div class="sessions block-actions"><button type="button" id="retrain-block" disabled>Переобучить выбранный блок</button><button type="button" id="continue-block" disabled>Продолжить с выбранного</button></div>`)}
    </div>
    <aside class="stack results" aria-label="Результаты">
      ${panel('Метрики модели', 'chart', 'TELEMETRY', `<div class="metrics-grid"><div>BIT ACCURACY<strong id="bit">—</strong></div><div>BYTE ACCURACY<strong id="byte">—</strong></div><div>TRAIN LOSS<strong id="loss">—</strong></div><div>ОШИБКИ · Б<strong id="bad">—</strong></div></div><dl id="metrics" class="facts"></dl>`)}
      ${panel('Размер и сравнение', 'archive', 'БАЙТЫ', `<div class="archive-size"><span>ФАКТИЧЕСКИЙ NPACK</span><strong id="archive-size">—</strong><small id="ratio">Ожидает проверенный архив</small><small id="compression-result">—</small></div><div id="sizes" class="size-bars"></div><p id="runtime-size" class="muted compact">Runtime измеряется в production-сборке.</p>`)}
      ${panel('Экспорт', 'download', '', `<div class="exports"><button type="button" id="download" class="primary" disabled>${icon('download')} Скачать .npack</button><button type="button" id="extract" disabled>Распаковать файл</button><button type="button" id="extract-stream" hidden disabled>Поток в файл</button><button type="button" id="recompress" disabled>Recompress</button><button type="button" id="runtime" disabled>Runtime ZIP</button><button type="button" id="save" disabled>Сохранить checkpoint</button><button type="button" id="retry" disabled>Повторить незавершённые</button><button type="button" id="prefix" disabled>Экспорт префикса</button></div>`)}
    </aside>
  </div>
  <div class="lower">
    ${panel('График эксперимента', 'chart', 'ДАННЫЕ СЕССИИ', `<div class="inline">${select('plot-mode','Показатель', [['loss','Loss по шагам'],['bitAccuracy','Точность битов'],['byteAccuracy','Точность байтов'],['incorrectBytes','Ошибочные байты'],['correction','Размер поправок'],['weights','Размер весов'],['size','Размер кандидата'],['best','Лучший размер'],['tradeoff','Модель → размер блока'],['speed','Скорость обучения'],['progress','Проверено байт']])}</div><canvas id="chart" class="chart" aria-label="График эксперимента"></canvas>`)}
    ${panel('Журнал событий', 'terminal', '<span id="log-count">0 СОБЫТИЙ</span>', `<div id="logs" role="log" aria-live="polite"></div><details><summary>История AutoTune</summary><div class="table-wrap" id="candidates-table"></div></details>`)}
  </div>
  </section>
  <section id="lab" role="tabpanel" aria-labelledby="tab-lab" hidden></section>
  <footer><span>NEUROPACK STUDIO <b>·</b> 0.1.0</span><span>Байты, вычисления и проекты остаются в браузере.</span></footer>
</main>
<dialog id="project-dialog"><div class="panel-head"><h2>Локальные проекты</h2><form method="dialog"><button>Закрыть</button></form></div><div id="project-list"></div></dialog>
<dialog id="license-dialog"><div class="panel-head"><h2>Лицензия NeuroPack Studio</h2><form method="dialog"><button>Закрыть</button></form></div><p>GNU General Public License v3.0 или более поздняя версия (GPL-3.0-or-later).</p><p>Программу можно распространять на условиях лицензии. Программа предоставляется без гарантий.</p><a id="license-text" href="./LICENSE.txt" target="_blank" rel="noopener">Полный текст GNU GPL v3</a><p id="licensed-files" hidden><a href="./neuropack-source.zip" download>Исходный код</a> · <a href="./third-party-licenses.zip" download>Сторонние лицензии</a></p></dialog>`;
