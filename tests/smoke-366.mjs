/* WFM 3.66 · smoke — контур исправлений аудита (клиент): R-04 PIN по http, R-09 XSS,
   R-10 ICS RFC5545, R-11 mitigation pdf.js. Запуск: node tests/smoke-366.mjs [file] */
import { boot, mkOk } from './harness.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const file = process.argv[2] || 'План-табель-WFM-3.66.html';
const { APP, W, $, errors } = await boot(file);
const { ok, section, report } = mkOk();
const s2 = pin => 's2$' + createHash('sha256').update('planTabel$' + pin).digest('hex');

section('Версия и загрузка');
ok(APP.ver === '3.66', 'версия 3.66');
ok(errors.length === 0, 'нет рантайм-ошибок при загрузке' + (errors.length ? ': ' + errors.slice(0, 2).join('|') : ''));

section('R-04: PIN-хэш всегда s2$ (в т.ч. без crypto.subtle)');
ok(await W.hashPin('123456') === s2('123456'), 'hashPin совпадает с SHA-256 (secure-контекст)');
ok(typeof W.jsSha256Hex === 'function', 'jsSha256Hex экспортирован');
ok(W.jsSha256Hex('abc') === createHash('sha256').update('abc').digest('hex'), 'jsSha256Hex вектор abc');
ok(W.jsSha256Hex('planTabel$123456') === createHash('sha256').update('planTabel$123456').digest('hex'), 'jsSha256Hex вектор PIN');
/* имитация http-контекста ЛВС: crypto.subtle недоступен */
const savedSubtle = W.crypto && W.crypto.subtle;
try {
  Object.defineProperty(W.crypto, 'subtle', { value: undefined, configurable: true });
  const h = await W.hashPin('123456');
  ok(h === s2('123456'), 'без crypto.subtle hashPin всё равно s2$ и корректен (R-04)');
  ok(h.startsWith('s2$'), 'фолбэк больше не fb$');
} finally {
  try { Object.defineProperty(W.crypto, 'subtle', { value: savedSubtle, configurable: true }); } catch (e) {}
}

section('R-10: ICS TEXT-экранирование по RFC 5545');
ok(typeof W.icsEscapeText === 'function', 'icsEscapeText экспортирован');
ok(W.icsEscapeText('a,b;c') === 'a\\,b\\;c', 'запятая и точка с запятой экранированы');
ok(W.icsEscapeText('a\\b') === 'a\\\\b', 'обратный слэш экранирован');
ok(W.icsEscapeText('a\nb') === 'a\\nb', 'перевод строки экранирован');
ok(W.icsEscapeText('Иванов, И.И.; тест') === 'Иванов\\, И.И.\\; тест', 'ФИО с запятой/точкой с запятой');

section('R-09/SRV-19: CSV-формульная инъекция (клиентский downloadCsv)');
ok(typeof W.csvSafe === 'function', 'csvSafe экспортирован');
ok(W.csvSafe('=CMD()') === "'=CMD()", 'ячейка с = префиксована апострофом');
ok(W.csvSafe('+1+1') === "'+1+1" && W.csvSafe('-2+3') === "'-2+3" && W.csvSafe('@SUM(A1)') === "'@SUM(A1)", '+,-,@ префиксованы');
ok(W.csvSafe('Я') === 'Я' && W.csvSafe('123') === '123' && W.csvSafe('') === '', 'обычные значения не изменяются');
ok(readFileSync(file, 'utf8').includes("r.map(c=>'\"'+csvSafe(c).replace(/\"/g,'\"\"')+'\"')"), 'downloadCsv применяет csvSafe к ячейкам');

section('R-10/CLI-07: saveNow — сжатая версия и фиксируемые ошибки');
ok(typeof W.saveNow === 'function', 'saveNow экспортирован');
const sj = JSON.stringify(APP.state);
W.window.__ptLastGzJson = sj; W.window.__ptLastGz = 'GZ_SENTINEL';
W.saveNow();
ok(W.localStorage.getItem('planTabel.v2') === 'GZ_SENTINEL', 'saveNow пишет кэшированную сжатую версию при совпадении состояния');
ok(readFileSync(file, 'utf8').includes("sessionStorage.setItem('planTabel.saveError'"), 'saveNow фиксирует ошибку сохранения в sessionStorage');

section('R-10/CLI-09: локальные даты (допуски/якорь ротации)');
const src2 = readFileSync(file, 'utf8');
ok(src2.includes('const today=dkey(new Date())'), 'дата выдачи допуска — локальная (dkey)');
ok(src2.includes('id="pwAnchor" value="${dkey(new Date())}"'), 'якорь ротации по умолчанию — локальный (dkey)');
ok(!src2.includes('id="pwAnchor" value="${new Date().toISOString().slice(0,10)}"'), 'UTC-якорь ротации удалён');

section('R-10/CLI-08: арбитраж свежести канона по серверному counter');
ok(src2.includes('const prevBase=PT_WS_BASE;'), 'захватывается предыдущий базовый counter');
ok(src2.includes('if(prevBase>0&&m.canon.counter>prevBase)wsOfferRemote'), 'реконнект: серверный counter первичен над локальными часами');

section('R-09: экранирование предупреждений (XSS через ФИО)');
const cur = APP.cur, eid = APP.state.employees[0].id;
const payload = '<img src=x onerror=window.__xss366=1>';
APP.state.employees[0].name = payload;
W.window.__ptRoleBypass = 1;
W.setCellRaw(eid, cur.y, cur.m, 1, 'ZZZ');   /* неизвестный код → cellAlert с текстом из ФИО */
const alerts = W.cellAlerts(cur.y, cur.m);
ok(alerts.some(a => a.text.includes(payload)), 'cellAlert содержит сырое ФИО (источник)');
W.window.__xss366 = undefined;
W.renderDash();
const wl = $('warnList');
ok(wl && wl.querySelectorAll('img').length === 0, 'в warnList нет внедрённого <img> (R-09)');
ok(W.window.__xss366 === undefined, 'onerror не исполнился');
ok(wl && wl.textContent.includes('<img'), 'payload отображён как текст, а не HTML');

section('R-11: mitigation pdf.js и справка');
const srcHtml = readFileSync(file, 'utf8');
ok(srcHtml.includes('isEvalSupported:false'), 'pdf.js getDocument с isEvalSupported:false (mitigation CVE-2024-4367)');
ok(srcHtml.includes('cdn.sheetjs.com/xlsx-0.20.2'), 'SheetJS CDN обновлён до 0.20.2');
W.showHelp();
ok(/Новое в версии 3\.66/.test($('modalBox').textContent), 'справка: блок 3.66');
W.closeModal();

console.log('');
process.exit(report(file));
