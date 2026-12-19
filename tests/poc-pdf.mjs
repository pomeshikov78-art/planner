/* WFM · poc-pdf — дифференциальный регресс CVE-2024-4367 (R-11/DEP-01, этап 7).
   Фикстура tests/fixtures/poc-cve-2024-4367.pdf (PoC-генератор LOURC0D3, нагрузка-маркер
   window.__wfmPoc=1), инъекция через /FontMatrix Type1-шрифта. В реальном Chromium:
     контроль:  getDocument isEvalSupported:true  → маркер ИСПОЛНЯЕТСЯ (фикстура боевая);
     митигация: getDocument isEvalSupported:false → маркер НЕ исполняется, рендер завершён.
   Все вызовы getDocument в приложении используют isEvalSupported:false (проверяет lib-versions).
   Запуск: HOME=/tmp node tests/poc-pdf.mjs [сборка-offline.html] */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const build = process.argv[2] || 'План-табель-WFM-3.66-offline.html';
const poc = [...readFileSync(path.join(ROOT, 'tests/fixtures/poc-cve-2024-4367.pdf'))];
const sample = [...readFileSync(path.join(ROOT, 'tests/fixtures/sample-text.pdf'))];

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.goto('file://' + path.join(ROOT, build), { waitUntil: 'domcontentloaded' });
let hasLib = false;
for (let i = 0; i < 120; i++) { hasLib = await page.evaluate(() => !!window.pdfjsLib); if (hasLib) break; await sleep(500); }
ok(hasLib, 'сборка загружена (file://), pdfjsLib доступен');
const ver = await page.evaluate(() => window.pdfjsLib.version);
console.log('  · pdf.js в сборке: ' + ver);
/* workerSrc: штатная логика офлайн-сборки (blob из внедрённого ptPdfWorkerSrc),
   если бут приложения ещё не дошёл до настройки библиотек */
await page.evaluate(() => {
  if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
    const we = document.getElementById('ptPdfWorkerSrc');
    if (we) window.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([we.textContent], { type: 'text/javascript' }));
  }
});
ok(await page.evaluate(() => !!window.pdfjsLib.GlobalWorkerOptions.workerSrc), 'workerSrc настроен из внедрённого pdf.worker (офлайн-логика сборки)');

/* контроль: уязвимая конфигурация исполняет маркер (доказывает боевитость фикстуры) */
const control = await page.evaluate(async (bytes) => {
  window.__wfmPoc = undefined;
  const out = { rendered: false, err: null };
  try {
    const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: true }).promise;
    const pg = await doc.getPage(1);
    const vp = pg.getViewport({ scale: 1 });
    const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
    await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    out.rendered = true;
    await doc.destroy();
  } catch (e) { out.err = String(e && e.message || e); }
  out.marker = window.__wfmPoc;
  return out;
}, poc);
ok(control.rendered, 'контроль: рендер PoC-страницы завершён (isEvalSupported:true)' + (control.err ? ' · ' + control.err : ''));
ok(control.marker === 1, 'контроль: маркер PoC исполнен — фикстура воспроизводит CVE-2024-4367 на pdf.js ' + ver);

/* митигация: конфигурация приложения не исполняет код из шрифта */
const mitig = await page.evaluate(async (bytes) => {
  window.__wfmPoc = undefined;
  const out = { rendered: false, err: null };
  try {
    const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false }).promise;
    const pg = await doc.getPage(1);
    const vp = pg.getViewport({ scale: 1 });
    const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
    await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    out.rendered = true;
    await doc.destroy();
  } catch (e) { out.err = String(e && e.message || e); }
  out.marker = window.__wfmPoc;
  return out;
}, poc);
ok(mitig.rendered, 'митигация: рендер PoC-страницы завершён (isEvalSupported:false)' + (mitig.err ? ' · ' + mitig.err : ''));
ok(mitig.marker === undefined, 'митигация: маркер НЕ исполнен — CVE-2024-4367 закрыт конфигурацией приложения');

/* функциональный контроль: извлечение текста из легитимного PDF не сломано */
const text = await page.evaluate(async (bytes) => {
  try {
    const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false }).promise;
    const pg = await doc.getPage(1);
    const tc = await pg.getTextContent();
    const t = tc.items.map(i => i.str).join(' ');
    await doc.destroy();
    return t;
  } catch (e) { return 'ERR: ' + (e && e.message || e); }
}, sample);
ok(text.includes('WFM TEST 123'), 'извлечение текста из легитимного PDF работает: ' + JSON.stringify(text));
ok(errors.length === 0, 'нет pageerror за прогон' + (errors.length ? ': ' + errors.slice(0, 2).join(' | ') : ''));

await browser.close();
console.log(`===== poc-pdf (${build}): ${fail ? 'FAIL' : 'PASS'} ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
