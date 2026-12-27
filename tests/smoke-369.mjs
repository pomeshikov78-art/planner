/* ============================================================================
   WFM 3.69 · smoke — релизный смоук на финальных сборках (онлайн и офлайн).
   ----------------------------------------------------------------------------
   Проверяет, что в сборку 3.69 вошёл контур З-31 (состояние представления) и
   З-42 (бэкапы/восстановление/реплика), что номер версии согласован на всех
   артефактах и что живой серверный контур восстановления работает именно с этой
   сборкой (PT_FILE указывает на проверяемый файл).
   Запуск: node tests/smoke-369.mjs [file]
   ============================================================================ */
import { boot, mkOk } from './harness.mjs';
import { readFileSync, mkdtempSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const file = process.argv[2] || 'План-табель-WFM-3.69.html';
const src = readFileSync(path.resolve(process.cwd(), file), 'utf8');
const SRV = readFileSync(new URL('../server/sync-server.mjs', import.meta.url), 'utf8');
const isOffline = src.includes('__PT_OFFLINE_BUNDLE');
const { ok, section, report } = mkOk();
const sleep = ms => new Promise(r => setTimeout(r, ms));

const { APP, W, $, errors } = await boot(file);
const { viewRemember, viewStateGet, viewStateCapture, viewStateRestore, viewStateForget, viewTabFor } = APP;

section('Версия и загрузка');
ok(APP.ver === '3.69', 'версия 3.69');
ok(src.includes('<title>План-табель служебной деятельности · WFM 3.69</title>'), 'title содержит 3.69');
ok(errors.length === 0, 'нет рантайм-ошибок при загрузке' + (errors.length ? ': ' + errors.slice(0, 2).join(' | ') : ''));
ok(isOffline ? true : !src.includes('window.__PT_OFFLINE_BUNDLE=true'), isOffline ? 'офлайн-сборка: флаг __PT_OFFLINE_BUNDLE' : 'онлайн-сборка: внедрённых ассетов нет');

section('З-31: состояние представления в сборке');
for (const fn of ['viewRemember', 'viewStateGet', 'viewStateCapture', 'viewStateSoon', 'viewStateRestore', 'viewStateForget', 'viewTabFor', 'initViewState']) {
  ok(typeof APP[fn] === 'function', 'APP.' + fn + ' доступна');
}
ok(src.includes('const VS_TABS='), 'список экранов VS_TABS объявлен');
ok(/setUiPref\('view',viewStateGet\(\)\)/.test(src), 'захват пишет экран в pt.ui под ключом view');
ok(src.includes("showTab(viewTabFor(h),true)"), 'стартует восстановленный экран (или #hash)');
ok(src.includes('id="uiRememberView"') && src.includes('id="uiForgetView"'), 'в настройках есть флажок и кнопка сброса');
ok(src.includes('function initViewState()'), 'обработчики pagehide/visibilitychange объявлены');
ok(viewRemember() === true, 'запоминание включено по умолчанию');
ok(viewStateCapture() === true, 'захват работает на этой сборке');
const saved = JSON.parse(W.localStorage.getItem('pt.ui') || '{}');
ok(saved.view && saved.view.tab === 'dash', 'pt.ui.view содержит стартовый экран');
W.localStorage.setItem('pt.ui', JSON.stringify({ view: { tab: 'plan', cur: { y: 2024, m: 5 }, brush: 'erase', view: 'hours', depts: (APP.state.departments || []).map(d => d.id), per: { mode: 'month', anchor: '2024-05-05' }, dash: 'all', at: 1 } }));
const rep = viewStateRestore();
ok(rep.applied.length >= 7 && rep.rejected.length === 0, 'восстановление применило весь экран (' + rep.applied.join(',') + ')');
const now = viewStateGet();
ok(now.cur.y === 2024 && now.cur.m === 5, 'период применён (' + now.cur.y + '-' + now.cur.m + ')');
/* вкладку применяет стартовый showTab(viewTabFor(hash)) — сама restore только валидирует значение,
   чтобы не перерисовывать экран посреди сессии */
ok(viewTabFor('') === 'plan', 'вкладка plan будет открыта при старте (viewTabFor без ссылки)');
ok(viewStateGet().tab === 'dash', 'до перезагрузки активный экран не переключается насильно');
ok(now.view === 'hours', 'режим ячеек применён');
ok(now.brush === 'erase', 'ластик применён');
ok(viewTabFor('#cal') === 'cal' && viewTabFor('#нет-такого') === 'plan', 'ссылка приоритетна, иначе — сохранённый экран');
ok(viewStateForget() === true && !JSON.parse(W.localStorage.getItem('pt.ui')).view, 'сброс состояния работает');
W.closeModal && W.closeModal();

section('З-42: якоря серверного контура восстановления');
ok(/function bkNo\(f\)/.test(SRV) && /function bkDesc\(files\)/.test(SRV) && /function bkAsc\(files\)/.test(SRV), 'сортировка копий по номеру канона (bkNo/bkDesc/bkAsc)');
ok(SRV.includes("if(!fn||fn==='.')return{ok:0,err:'не указан файл копии'}"), 'backupRestore отклоняет пустое имя (З-42)');
ok(SRV.includes("if(!fn||fn==='.')return{ok:0,err:'не указан файл истории'}"), 'rollback отклоняет пустое имя (З-42)');
ok(/const files=bkAsc\(/.test(SRV) && /const files=bkDesc\(/.test(SRV), 'ротация и чтение списка копий используют числовой порядок');
ok(SRV.includes("const VER='3.69'"), 'узел синхронизации сообщает версию 3.69');
ok(existsSync(path.resolve('tests/backup-restore.mjs')), 'сквозной тест бэкап-контура лежит в репозитории');
ok(existsSync(path.resolve('tests/view-state.mjs')), 'тест состояния экрана лежит в репозитории');
const ciAll = readFileSync(new URL('ci-all.sh', import.meta.url), 'utf8');
ok(/backup-restore\.mjs/.test(ciAll) && /view-state\.mjs/.test(ciAll), 'оба теста включены в tests/ci-all.sh');

section('З-42: живой контур восстановления на этой сборке');
const PORT = 18940, BASE = 'http://127.0.0.1:' + PORT;
const dir = mkdtempSync(path.join(tmpdir(), 'wfm-s369-'));
const srv = spawn(process.execPath, ['server/sync-server.mjs'], {
  env: {
    ...process.env, PT_PORT: String(PORT), PT_HOST: '127.0.0.1',
    PT_CANON: path.join(dir, 'canon.json'), PT_HIST_DIR: path.join(dir, 'hist'),
    PT_AUDIT: path.join(dir, 'a.jsonl'), PT_BACKUP_DIR: path.join(dir, 'bk'),
    PT_SIG_FILE: path.join(dir, 's.json'), PT_CHAT_FILE: path.join(dir, 'c.json'),
    PT_XCHG_FILE: path.join(dir, 'x.json'), PT_MAP_FILE: path.join(dir, 'm.json'),
    PT_BRIG_FILE: path.join(dir, 'b.json'), PT_BUDGET_FILE: path.join(dir, 'bu.json'),
    PT_FILE: path.resolve(file)
  }, stdio: ['ignore', 'pipe', 'pipe']
});
srv.stdout.resume(); srv.stderr.resume();
try {
  let up = false;
  for (let i = 0; i < 90 && !up; i++) { try { up = (await fetch(BASE + '/health')).ok; } catch (e) { } if (!up) await sleep(120); }
  ok(up, 'узел синхронизации поднялся вместе со сборкой');
  const st = (org, n) => {
    const employees = [];
    for (let i = 0; i < n; i++) employees.push({ id: 'e' + i, name: 'С' + i, deptId: 'd0', tab: '0' + i });
    return { version: 2, org, employees, departments: [{ id: 'd0', name: 'О', minDuty: 1 }], reasons: [{ code: 'Я', name: 'Явка', cat: 'work', coeff: 1 }], plan: {}, fact: {}, settings: {}, locks: {} };
  };
  const post = async (u, b) => { const r = await fetch(BASE + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, j: await r.json().catch(() => null) }; };
  const get = async u => { const r = await fetch(BASE + u); return await r.json().catch(() => null); };
  const p1 = await post('/api/v1/push', { state: st('Смоук-до', 3), force: true, by: 'smoke' });
  ok(p1.status === 200 && p1.j.ok, 'публикация принята (counter=' + p1.j.counter + ')');
  const bk = await post('/admin/api', { action: 'backupNow' });
  ok(bk.j && bk.j.ok === 1 && /^backup-\d{8}-\d{6}-c\d+\.json$/.test(bk.j.file), 'копия создана: ' + (bk.j && bk.j.file));
  ok(existsSync(path.join(dir, 'bk', bk.j.file)), 'копия лежит в PT_BACKUP_DIR');
  await post('/api/v1/push', { state: st('Смоук-после', 9), force: true, by: 'smoke' });
  ok((await get('/api/v1/canon')).state.org === 'Смоук-после', 'канон изменён после копирования');
  const rs = await post('/admin/api', { action: 'backupRestore', file: bk.j.file });
  ok(rs.j && rs.j.ok === 1, 'backupRestore ok (counter=' + (rs.j && rs.j.counter) + ')');
  const ca = await get('/api/v1/canon');
  ok(ca.state.org === 'Смоук-до' && ca.state.employees.length === 3, 'содержимое вернулось к снимку');
  ok(/^restore:/.test(String(ca.by)), 'пометка by=' + ca.by);
  const bl = await post('/admin/api', { action: 'backups' });
  ok(bl.j.ok === 1 && bl.j.items.length === 1 && bl.j.items[0].counter === 1, 'backups читает номер канона из имени (' + JSON.stringify(bl.j.items[0]) + ')');
  const badName = await post('/admin/api', { action: 'backupRestore' });
  ok(badName.j.ok === 0 && badName.j.err === 'не указан файл копии', 'пустое имя отклонено явно (' + badName.j.err + ')');
  const met = await (await fetch(BASE + '/metrics')).text();
  ok(/wfm_backups_total 1\b/.test(met), 'метрика wfm_backups_total = 1');
  const stat = await get('/status?json=1');
  ok(stat && stat.ver === '3.69', 'узел сообщает ver=3.69');
  ok(stat && stat.node === 'primary', 'узел в режиме primary');
} catch (e) {
  ok(false, 'исключение живого контура: ' + (e && e.message));
} finally {
  try { srv.kill('SIGKILL'); } catch (e) { }
  await sleep(200);
  try { rmSync(dir, { recursive: true, force: true }); } catch (e) { }
}

section('Справка и преемственность');
ok(src.includes('Новое в версии 3.69 — экран переживает перезагрузку и контур восстановления под тестами (З-31, З-42)'), 'справка: блок 3.69');
ok(src.includes('Новое в версии 3.68 — контур исправлений аудита (З-01…З-26)'), 'справка: блок 3.68 сохранён');
ok(src.includes('Новое в версии 3.67 — защищённый вход (R-07)'), 'справка: блок 3.67 сохранён');
ok(/fbHash\s*\(/.test(src) === false, 'легаси-хэш fb$ по-прежнему отсутствует (регресс З-22)');
ok(src.includes("const attr=s=>esc(s);"), 'attr() на месте (регресс З-23)');
ok(src.includes("bandTitle:'ДИ 95 %'"), 'подпись полосы ДИ на месте (регресс З-24)');

console.log('');
process.exit(report(file));
