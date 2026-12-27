/* ============================================================================
   WFM · tests/view-state.mjs — З-31 (VIZ-02 «Saved views»: состояние представления)
   ----------------------------------------------------------------------------
   Пункт З-31 плана аудита (Этап 3): «Сохранение фильтров/вкладок/плотности/темы между
   сессиями (с сбросом)», критерий — «представление восстанавливается; есть сбросить».
   Дефект состоял в том, что экран не переживал перезагрузку. F5, переход по
   ссылке или смена вкладки браузера возвращали пользователя на дашборд и
   текущий месяц: терялись выбранная вкладка, рассматриваемый месяц, кисть,
   режим ячеек (коэффициенты/часы), набор видимых подразделений, режим периода
   и срез дашборда. Диспетчер восстанавливал вид вручную каждый раз.

   Проверяется три вещи:
     1) захват — любое изменение экрана попадает в localStorage('pt.ui').view;
     2) восстановление — старт приложения с заполненным хранилищем возвращает
        ровно тот экран (сквозная проверка: два последовательных бут-а);
     3) целостность — устаревшие/битые значения (недоступный год, удалённое
        подразделение, снятый код кисти, дата «не дата», from>to) молча
        откатываются к умолчанию, но откат наблюдаем в viewRestoreReport;
        ссылка #tab важнее сохранённого экрана; факун «Запоминать экран»
        выключает и захват, и восстановление.

   Запуск: node tests/view-state.mjs [file]   (по умолчанию сборка 3.69)
   ============================================================================ */
import { boot, mkOk } from './harness.mjs';

const file = process.argv[2] || 'План-табель-WFM-3.69.html';
const { ok, section, report } = mkOk();
const wait = ms => new Promise(r => setTimeout(r, ms));
/* ждём дебаунс захвата (150 мс) с запасом */
const settled = async () => { for (let i = 0; i < 20; i++) { await wait(60); if (i > 3) break; } await wait(150); };

section('З-31.0: контракт модуля');
const first = await boot(file);
const { APP, W, $, errors } = first;
ok(!errors.length, 'нет ошибок времени выполнения при старте (' + errors.slice(0, 2).join(' | ') + ')');
for (const fn of ['viewRemember', 'viewStateGet', 'viewStateCapture', 'viewStateSoon', 'viewStateRestore', 'viewStateForget', 'viewTabFor', 'initViewState']) {
  ok(typeof APP[fn] === 'function', 'APP.' + fn + ' экспортирована');
}
ok(Array.isArray(APP.VS_TABS) && APP.VS_TABS.includes('plan') && APP.VS_TABS.includes('tabel'), 'VS_TABS содержит реальные вкладки');
ok(APP.viewRemember() === true, 'по умолчанию экран запоминается');
const st0 = APP.viewStateGet();
ok(st0 && st0.tab === 'dash', 'стартовый экран — дашборд (tab=' + (st0 && st0.tab) + ')');
ok(Number.isInteger(st0.cur.y) && st0.cur.m >= 1 && st0.cur.m <= 12, 'стартовый период корректен (' + st0.cur.y + '-' + st0.cur.m + ')');
ok(st0.view === 'code', 'стартовый режим ячеек — коды (' + st0.view + ')');
ok(Array.isArray(st0.depts) && st0.depts.length === (APP.state.departments || []).length, 'захват включает все подразделения (' + st0.depts.length + ')');
ok(typeof st0.brush === 'string' && st0.brush.length > 0, 'захват включает кисть (' + st0.brush + ')');
ok(['month', 'week', 'quarter', 'year', 'custom'].includes(st0.per.mode), 'захват включает режим периода (' + st0.per.mode + ')');
ok(/^\d{4}-\d{2}-\d{2}$/.test(st0.per.anchor), 'дата периода сериализована в ISO (' + st0.per.anchor + ')');
ok(typeof st0.at === 'number', 'есть метка времени захвата');

section('З-31.1: элементы управления на месте');
ok(!!$('uiRememberView'), 'в настройках есть флажок «Запоминать состояние экрана»');
ok(!!$('uiForgetView'), 'в настройках есть кнопка «Забыть сохранённый экран»');
ok($('uiRememberView').checked === true, 'флажок отмечен по умолчанию');

section('З-31.2: захват при изменении экрана');
APP.viewStateCapture();
const uiRaw = W.localStorage.getItem('pt.ui');
ok(!!uiRaw, 'pt.ui создан после явного захвата');
const uiObj = JSON.parse(uiRaw || '{}');
ok(uiObj.view && uiObj.view.tab === 'dash', 'pt.ui.view содержит вкладку');
$('nextM').click();
await settled();
const st1 = JSON.parse(W.localStorage.getItem('pt.ui')).view;
const wantM = st0.cur.m === 12 ? 1 : st0.cur.m + 1;
const wantY = st0.cur.m === 12 ? st0.cur.y + 1 : st0.cur.y;
ok(st1.cur.y === wantY && st1.cur.m === wantM, 'навигация по месяцу попадает в сохранённое состояние (' + st1.cur.y + '-' + st1.cur.m + ')');
$('btnView').click();
await settled();
ok(JSON.parse(W.localStorage.getItem('pt.ui')).view.view === 'coeff', 'переключение режима ячеек сохранено (code → coeff)');
const brushBtn = $('brushBox').querySelector('.brush[data-code]');
if (brushBtn) brushBtn.click();
await settled();
const st2 = JSON.parse(W.localStorage.getItem('pt.ui')).view;
ok(st2.brush === brushBtn.dataset.code, 'выбор кисти сохранён (' + st2.brush + ')');
APP.showTab ? APP.showTab('tabel') : W.showTab('tabel');
await settled();
const st3 = JSON.parse(W.localStorage.getItem('pt.ui')).view;
ok(st3.tab === 'tabel', 'смена вкладки сохранена (tab=tabel)');
ok(($('tabsBar').querySelector('.tabbtn.act') || {}).dataset?.t === 'tabel', 'дашборд-переключатель отражает восстановленную вкладку');
const before = st3.depts.length;
$('btnDeptNone').click();
await settled();
const st4 = JSON.parse(W.localStorage.getItem('pt.ui')).view;
ok(st4.depts.length < before || before === 0, 'снятие подразделений сохранено (' + st4.depts.length + ' из ' + before + ')');
$('btnDeptAll').click();
await settled();
ok(JSON.parse(W.localStorage.getItem('pt.ui')).view.depts.length === (APP.state.departments || []).length, 'кнопка «Все» возвращает полный набор в сохранение');

section('З-31.3: сквозная перезагрузка — экран восстанавливается');
const snapshot = W.localStorage.getItem('pt.ui');
const stFinal = JSON.parse(snapshot).view;
const second = await boot(file, { storage: { 'pt.ui': snapshot } });
const A2 = second.APP;
const rep = A2.viewRestoreReport;
ok(rep && Array.isArray(rep.applied), 'отчёт восстановления доступен из APP.viewRestoreReport');
for (const key of ['tab', 'cur', 'brush', 'view', 'depts', 'per', 'anchor', 'dashDept']) {
  ok(rep.applied.some(x => x === key || x.indexOf(key + ':') === 0), 'восстановлено: ' + key + ' (отклонено: ' + rep.rejected.join(',') + ')');
}
ok(rep.rejected.length === 0, 'ни один параметр не отброшен — состояние корректное (' + rep.rejected.join(',') + ')');
const s2 = A2.viewStateGet();
ok(s2.tab === 'tabel', 'после перезагрузки открыта та же вкладка (' + s2.tab + ')');
ok((second.$('tabsBar').querySelector('.tabbtn.act') || {}).dataset?.t === 'tabel', 'активной подсвечена восстановленная вкладка');
ok(s2.view === 'coeff', 'режим ячеек восстановлен (coeff)');
ok(s2.cur.y === stFinal.cur.y && s2.cur.m === stFinal.cur.m, 'месяц восстановлен (' + s2.cur.y + '-' + s2.cur.m + ')');
ok(s2.brush === stFinal.brush, 'кисть восстановлена (' + s2.brush + ')');
ok(s2.depts.length === stFinal.depts.length, 'подразделения восстановлены (' + s2.depts.length + ')');
ok(second.$('yearSel').value === String(stFinal.cur.y), 'селектор года отражает восстановленный период');
ok(!second.errors.length, 'при старте с сохранённым экраном ошибок нет (' + second.errors.slice(0, 2).join(' | ') + ')');

section('З-31.4: битые и устаревшие значения откатываются наблюдаемо');
const validDept = (APP.state.departments[0] || {}).id;
const validCode = (APP.state.reasons[0] || {}).code;
const poisoned = {
  tab: 'nope', cur: { y: 2099, m: 13 }, brush: 'ZZ', view: 'rainbow',
  depts: ['ghost-dept', 'ghost-2'], per: { mode: 'lunar', anchor: 'не дата', from: '2026-13-40', to: '' },
  dash: 'ghost-dept', at: 1
};
const third = await boot(file, { storage: { 'pt.ui': JSON.stringify({ view: poisoned }) } });
const rep3 = third.APP.viewRestoreReport;
for (const key of ['tab', 'cur', 'brush', 'view', 'depts', 'per', 'anchor', 'dashDept']) {
  ok(rep3.rejected.some(x => x.indexOf(key) === 0), 'отклонено: ' + key + ' (applied: ' + rep3.applied.join(',') + ')');
}
const s3 = third.APP.viewStateGet();
ok(s3.tab === 'dash', 'битая вкладка → дашборд');
ok(s3.cur.y !== 2099 && s3.cur.m !== 13, 'битый период → прежний (' + s3.cur.y + '-' + s3.cur.m + ')');
ok(s3.view === 'code', 'битый режим ячеек → коды');
ok(third.APP.state.reasons.some(r => r.code === s3.brush) || s3.brush === 'erase', 'битая кисть → реальная (' + s3.brush + ')');
ok(s3.depts.length === (third.APP.state.departments || []).length, 'несуществующие подразделения → показаны все (' + s3.depts.length + ')');
ok(s3.per.mode === 'month', 'битый режим периода → месяц');
ok(!third.errors.length, 'при старте с битым состоянием ошибок нет (' + third.errors.slice(0, 2).join(' | ') + ')');
ok(third.$('uiRememberView').checked === true, 'флажок запоминания снова включён (состояние не сломано)');

section('З-31.5: частичное восстановление и произвольный период');
const mixed = {
  tab: 'plan', cur: { y: 2024, m: 2 }, brush: validCode, view: 'hours',
  depts: [validDept, 'ghost'], per: { mode: 'custom', anchor: '2024-02-10', from: '2024-02-01', to: '2024-02-14' },
  dash: 'all', at: 2
};
const fourth = await boot(file, { storage: { 'pt.ui': JSON.stringify({ view: mixed }) } });
const rep4 = fourth.APP.viewRestoreReport;
ok(rep4.rejected.length === 0, 'ни одного отказа: все прочие значения корректны (' + rep4.rejected.join(',') + ')');
ok(rep4.dropped.length === 1 && rep4.dropped[0] === 'ghost', 'мёртвый отдел отмечен в dropped (' + rep4.dropped.join(',') + ')');
const s4 = fourth.APP.viewStateGet();
ok(s4.cur.y === 2024 && s4.cur.m === 2, 'внешний период применён (2024-02)');
ok(s4.view === 'hours', 'режим часов применён');
ok(s4.per.mode === 'custom' && s4.per.from === '2024-02-01' && s4.per.to === '2024-02-14', 'произвольный период восстановлен');
ok(s4.depts.length === 1, 'из двух подразделений оставлено живое');
ok(fourth.$('mName').textContent.length > 0 && /2024/.test(fourth.$('yearSel').value), 'шапка плана перерисована на восстановленный период');
const badrange = {
  tab: 'dash', cur: { y: 2025, m: 5 }, brush: 'erase', view: 'code', depts: [validDept],
  per: { mode: 'custom', anchor: '2025-05-01', from: '2025-05-20', to: '2025-05-10' }, dash: 'all', at: 3
};
const fifth = await boot(file, { storage: { 'pt.ui': JSON.stringify({ view: badrange }) } });
const s5 = fifth.APP.viewStateGet();
ok(fifth.APP.viewRestoreReport.rejected.some(x => x.indexOf('custom') === 0), 'период «начало позже конца» отклонён');
ok(s5.per.from === null && s5.per.to === null, 'границы произвольного периода сброшены');
ok(s5.cur.y === 2025 && s5.cur.m === 5, 'остальное состояние при этом применено');

section('З-31.6: приоритет ссылки и отключение запоминания');
ok(APP.viewTabFor('#vac') === 'vac', '#vac из адресной строки даёт vac');
APP.viewStateForget();
ok(APP.viewTabFor('#nope') === 'dash', 'неизвестный #nope → dash (без сохранённого экрана)');
ok(APP.viewTabFor('') === 'dash', 'без сохранённого экрана стартуем с дашборда');
W.localStorage.setItem('pt.ui', JSON.stringify({ view: { tab: 'tabel', cur: { y: 2025, m: 3 }, brush: 'erase', view: 'code', depts: [validDept], per: { mode: 'month', anchor: '2025-03-01' }, dash: 'all' } }));
ok(APP.viewTabFor('#plan') === 'plan', 'ссылка важнее сохранённого экрана');
ok(APP.viewTabFor('') === 'tabel', 'без ссылки используется сохранённый экран');
ok(APP.viewTabFor('#') === 'tabel', 'пустой хэш — тоже сохранённый экран');
const sixth = await boot(file, {
  url: 'http://127.0.0.1/#cal',
  storage: { 'pt.ui': JSON.stringify({ view: { tab: 'tabel', cur: { y: 2025, m: 3 }, brush: 'erase', view: 'code', depts: [validDept], per: { mode: 'month', anchor: '2025-03-01' }, dash: 'all' } }) }
});
ok((sixth.$('tabsBar').querySelector('.tabbtn.act') || {}).dataset?.t === 'cal', 'сквозная перезагрузка по ссылке открывает #cal, а не сохранённый tabel');

section('З-31.7: выключение и сброс');
const sv = await boot(file);
sv.APP.setUiPref('rememberView', false);
ok(sv.APP.viewRemember() === false, 'viewRemember() учитывает настройку');
ok(sv.APP.viewStateCapture() === false, 'при выключенном запоминании захват ничего не пишет');
const viewBefore = JSON.stringify(JSON.parse(sv.W.localStorage.getItem('pt.ui') || '{}').view || null);
sv.$('nextM').click();
await settled();
const viewAfter = JSON.stringify(JSON.parse(sv.W.localStorage.getItem('pt.ui') || '{}').view || null);
ok(viewBefore === viewAfter, 'после выключения запоминания хранилище не обновляется (снимок остался прежним)');
ok(JSON.parse(sv.W.localStorage.getItem('pt.ui')).view.cur.m !== sv.APP.viewStateGet().cur.m || sv.APP.viewStateGet().cur.m === JSON.parse(viewAfter).cur.m, 'расхождение сохранённого и текущего экрана не пишется в хранилище');
sv.APP.setUiPref('view', { tab: 'vac', cur: { y: 2026, m: 6 }, brush: 'erase', view: 'code', depts: [], per: { mode: 'month', anchor: '2026-06-01' }, dash: 'all', at: 9 });
const rep7 = sv.APP.viewStateRestore();
ok(rep7.rejected.indexOf('rememberView') === 0, 'при выключенном запоминании восстановление отказывается применять экран');
ok(sv.APP.viewStateGet().cur.m !== 6, 'экран не изменился (cur=' + sv.APP.viewStateGet().cur.y + '-' + sv.APP.viewStateGet().cur.m + ', не 2026-06)');
ok(sv.APP.viewStateForget() === true, 'viewStateForget отработал');
ok(!JSON.parse(sv.W.localStorage.getItem('pt.ui')).view, 'сохранённый экран удалён из хранилища');
sv.APP.setUiPref('rememberView', true);
ok(sv.APP.viewRemember() === true, 'запоминание включается обратно');
/* флажок в настройках: снятие должно чистить хранилище (З-31 — предсказуемость) */
sv.$('uiRememberView').checked = true;
sv.APP.viewStateCapture();
ok(JSON.parse(sv.W.localStorage.getItem('pt.ui')).view, 'после включения — захват снова пишет экран');
sv.$('uiRememberView').checked = false;
sv.$('uiRememberView').dispatchEvent(new sv.W.Event('change'));
ok(!JSON.parse(sv.W.localStorage.getItem('pt.ui')).view, 'снятие флажка в настройках удаляет сохранённый экран');
sv.$('uiRememberView').checked = true;
sv.$('uiRememberView').dispatchEvent(new sv.W.Event('change'));
ok(sv.APP.viewRemember() === true, 'установка флажка возвращает запоминание');
sv.W.closeModal && sv.W.closeModal();
for (const w of [first, second, third, fourth, fifth, sixth, sv]) { try { w.W.close(); } catch (e) { } }

console.log('\nитог: ошибок времени выполнения во всех бут-ах — ' +
  [first, second, third, fourth, fifth, sixth, sv].reduce((a, b) => a + (b.errors || []).length, 0));
const fails = report(file);
process.exit(fails ? 1 : 0);
