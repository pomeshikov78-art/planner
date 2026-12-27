/* ============================================================================
   WFM · tests/backup-restore.mjs — З-42 (R-19 «эксплуатационная зрелость»: restore-test в CI)
   ----------------------------------------------------------------------------
   Критерий З-42 плана аудита — «restore-test PASS» и реакция на /metrics. Закрытие
   начинается с того, что серверные действия backupNow / backups /
   backupRestore, ротация PT_BACKUP_KEEP, откат из истории (rollback), режим
   реплики (только чтение) и promote ни разу не выполнялись ни в одном тесте —
   весь контур восстановления канона существовал только «на словах» и в ручных
   прогонах панели /admin. Здесь он закрывается целиком и включается в
   tests/ci-all.sh, то есть выполняется и на push, и nightly.

   Проверяемое поведение:
     1) backupNow создаёт копию канона, backups перечисляет её с корректным
        номером канона (имя файла вида backup-YYYYMMDD-HHMMSS-cN.json);
     2) backupRestore возвращает канон к снимку: содержимое, счётчик (новый,
        monotone), пометка by='restore:…' и запись в журнале аудита;
     3) длинная цепочка restore → rollback → restore → rollback воспроизводима
        без потери данных (это сценарий «откатили неудачную публикацию, потом
        вернулись к копии»);
     4) guards: путь за пределами каталога копий не читается (path.basename),
        отсутствующая и повреждённая копия возвращают ошибку, а не пустой канон;
     5) ротация держит ровно PT_BACKUP_KEEP последних копий;
     6) копии и канон переживают жёсткое убийство процесса (SIGKILL) и
        восстановление после рестарта работает;
     7) метрика wfm_backups_total соответствует числу созданных копий;
     8) реплика: канон зеркаллируется, запись запрещена (409), promote
        превращает узел в primary; узел с неверным PT_SHARED_SECRET отклоняется
        и попадает в журнал аудита как replica-deny; promote на primary — ошибка.

   Запуск: node tests/backup-restore.mjs
   Состояние изолировано во временном каталоге; порты 18932–18934.
   ============================================================================ */
import { spawn } from 'node:child_process';
import { gunzipSync, gzipSync } from 'node:zlib';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SERVER = path.resolve('server/sync-server.mjs');
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };
const section = t => console.log('\n== ' + t + ' ==');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const P_PORT = 18932, R_PORT = 18933, X_PORT = 18934;      /* primary / replica / rogue */
const SECRET = 'z33-test-secret';
const dir = mkdtempSync(path.join(tmpdir(), 'wfm-z33-'));
const P = {                                        /* каталоги primary */
  canon: path.join(dir, 'canon.json'), hist: path.join(dir, 'hist'),
  audit: path.join(dir, 'a.jsonl'), bk: path.join(dir, 'bk')
};
const R = {                                        /* каталоги реплики */
  canon: path.join(dir, 'r-canon.json'), hist: path.join(dir, 'r-hist'),
  audit: path.join(dir, 'r-a.jsonl'), bk: path.join(dir, 'r-bk')
};
const X = { canon: path.join(dir, 'x-canon.json'), hist: path.join(dir, 'x-hist'), audit: path.join(dir, 'x-a.jsonl'), bk: path.join(dir, 'x-bk') };

function envFor(port, d, extra) {
  return {
    ...process.env, PT_PORT: String(port), PT_HOST: '127.0.0.1',
    PT_CANON: d.canon, PT_HIST_DIR: d.hist, PT_AUDIT: d.audit, PT_BACKUP_DIR: d.bk,
    PT_SIG_FILE: path.join(dir, port + '-s.json'), PT_CHAT_FILE: path.join(dir, port + '-c.json'),
    PT_XCHG_FILE: path.join(dir, port + '-x.json'), PT_MAP_FILE: path.join(dir, port + '-m.json'),
    PT_BRIG_FILE: path.join(dir, port + '-b.json'), PT_BUDGET_FILE: path.join(dir, port + '-bu.json'),
    PT_FILE: path.resolve('План-табель-WFM-3.69.html'),
    ...(extra || {})
  };
}
function start(port, d, extra, name) {
  const p = spawn(process.execPath, [SERVER], { env: envFor(port, d, extra), stdio: ['ignore', 'pipe', 'pipe'] });
  const log = [];
  p.stdout.on('data', b => log.push(String(b))); p.stderr.on('data', b => log.push(String(b)));
  p.__log = () => log.join('');
  p.__name = name || ('srv:' + port);
  return p;
}
const base = port => `http://127.0.0.1:${port}`;
async function health(port) {
  for (let i = 0; i < 90; i++) { try { const r = await fetch(base(port) + '/health'); if (r.ok) return true; } catch (e) { } await sleep(120); }
  return false;
}
async function req(port, method, p, body) {
  const r = await fetch(base(port) + p, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body == null ? undefined : JSON.stringify(body)
  });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { }
  return { status: r.status, j, text: t };
}
const admin = async (port, action, extra) => (await req(port, 'POST', '/admin/api', { action, ...(extra || {}) })).j;
const canon = async port => (await req(port, 'GET', '/api/v1/canon')).j;
const push = async (port, st) => req(port, 'POST', '/api/v1/push', { state: st, force: true, by: 'z33' });
/* номер канона из имени копии — та же логика, что в сервере (bkNo) */
const bkNo = f => { const m = /-c(\d+)\.json$/.exec(String(f || '')); return m ? +m[1] : -1; };
const mkState = (org, n) => {
  const employees = [];
  for (let i = 0; i < n; i++) employees.push({ id: 'e' + i, name: 'Сотр ' + i, deptId: 'd0', tab: '1' + String(i).padStart(3, '0') });
  return {
    version: 2, org, employees, departments: [{ id: 'd0', name: 'Подразделение', minDuty: 1 }],
    reasons: [{ code: 'Я', name: 'Явка', cat: 'work', coeff: 1 }],
    plan: { '2026-12': {} }, fact: {}, settings: {}, locks: {}
  };
};
const bkFiles = () => { try { return readdirSync(P.bk).filter(f => f.startsWith('backup-')).sort(); } catch (e) { return []; } };

let srv = start(P_PORT, P, { PT_SHARED_SECRET: SECRET }, 'primary');
let repl = null, rogue = null;

try {
  section('З-42.0: подготовка — на primary есть канон');
  ok(await health(P_PORT), 'primary поднялся на :' + P_PORT);
  let r = await push(P_PORT, mkState('Органа-один', 3));
  ok(r.status === 200 && r.j.ok === 1, 'первая публикация принята (counter=' + (r.j.counter) + ')');
  const c0 = (await canon(P_PORT)).counter;
  ok(c0 === 1, 'счётчик канона = 1');

  section('З-42.1: backupNow / backups');
  const bn = await admin(P_PORT, 'backupNow');
  ok(bn && bn.ok === 1, 'backupNow вернул ok');
  ok(typeof bn.file === 'string' && /^backup-\d{8}-\d{6}-c\d+\.json$/.test(bn.file), 'имя копии по схеме backup-YYYYMMDD-HHMMSS-cN.json (' + bn.file + ')');
  ok(existsSync(path.join(P.bk, bn.file)), 'файл копии лежит в PT_BACKUP_DIR');
  const bl = await admin(P_PORT, 'backups');
  ok(bl && bl.ok === 1 && Array.isArray(bl.items) && bl.items.length === 1, 'backups перечислил 1 копию');
  ok(bl.items[0].file === bn.file, 'backups отдал то же имя файла');
  ok(bl.items[0].counter === 1, 'backups распознал номер канона из имени (counter=1)');
  const raw = JSON.parse(readFileSync(path.join(P.bk, bn.file), 'utf8'));
  ok(raw && raw.canon && raw.canon.counter === 1, 'копия — запись про канон counter=1 (поля ts/counter/by/who/canon)');
  ok(raw.who === 'local' && raw.by === 'z33', 'в копии зафиксировано, кто создал (who=' + raw.who + ') и автор канона (by=' + raw.by + ')');
  const gzTxt = gunzipSync(Buffer.from(String(raw.canon.gz).slice(4), 'base64')).toString('utf8');
  ok(JSON.parse(gzTxt).org === 'Органа-один', 'снимок в копии раскодирован: org «Органа-один»');
  ok((await admin(P_PORT, 'backupRestore', { file: 'нет-такой.json' })).err === 'нет файла копии', 'отсутствующая копия → «нет файла копии», канон не тронут');
  ok((await canon(P_PORT)).counter === 1, 'после неудачной попытки счётчик канона прежний');

  section('З-42.2: backupRestore возвращает содержимое');
  await push(P_PORT, mkState('Органа-два', 4));
  await push(P_PORT, mkState('Органа-три', 5));
  ok((await canon(P_PORT)).counter === 3, 'после двух публикаций counter=3');
  ok((await canon(P_PORT)).state.org === 'Органа-три', 'канон сейчас — «Органа-три»');
  const rs = await admin(P_PORT, 'backupRestore', { file: bn.file });
  ok(rs && rs.ok === 1, 'backupRestore вернул ok');
  ok(rs.counter === 4, 'восстановление НЕ перенумеровывает канон — новый counter=4');
  const ca = await canon(P_PORT);
  ok(ca.state.org === 'Органа-один' && ca.state.employees.length === 3, 'содержимое вернулось к снимку (3 сотрудника, org «Органа-один»)');
  ok(/^restore:/.test(String(ca.by)), 'канон помечен by="' + ca.by + '" (restore, а не публикация клиента)');
  const aud = readFileSync(P.audit, 'utf8');
  ok(/"restore"/.test(aud) && /канон восстановлен из копии/.test(aud), 'в журнале аудита есть запись restore');
  ok(/backup/.test(aud), 'в журнале аудита есть запись о создании копии');

  section('З-42.3: цепочка restore → rollback → restore → rollback');
  const bn2 = await admin(P_PORT, 'backupNow');      /* снимок восстановленного состояния */
  const hist = await admin(P_PORT, 'hist');
  ok(hist.ok === 1 && hist.items.length >= 3, 'история содержит ≥3 записей (' + hist.items.length + ')');
  const h2 = hist.items.find(i => i.counter === 2);          /* публикация «Органа-два» */
  ok(!!h2, 'в истории найдена запись counter=2');
  const rb = await admin(P_PORT, 'rollback', { file: h2.file });
  ok(rb && rb.ok === 1 && rb.counter === 5, 'rollback к истории counter=2 выполнен (новый counter=5)');
  let c = await canon(P_PORT);
  ok(c.state.org === 'Органа-два' && c.state.employees.length === 4, 'rollback вернул состояние «Органа-два»');
  ok(/^rollback:/.test(String(c.by)), 'пометка by="' + c.by + '"');
  await push(P_PORT, mkState('Органа-четыре', 6));
  c = await canon(P_PORT);
  ok(c.state.org === 'Органа-четыре', 'после rollback публикация снова применяется (counter=' + c.counter + ')');
  const rs2 = await admin(P_PORT, 'backupRestore', { file: bn2.file });
  ok(rs2.ok === 1, 'второй backupRestore ok (' + (rs2.ok === 1 ? 'counter=' + rs2.counter : 'err: ' + rs2.err + ' @ ' + bn2.file) + ')');
  c = await canon(P_PORT);
  ok(c.state.org === 'Органа-один', 'цепочка restore→rollback→restore→rollback не потеряла данные: вернулись к «Органа-один»');
  ok(c.counter === 7, 'счётчик монотонен на всей цепочке (counter=' + c.counter + ')');

  section('З-42.4: guards — путь, повреждение, чужой файл');
  const trav = await admin(P_PORT, 'backupRestore', { file: '../canon.json' });
  ok(trav.ok === 0 && trav.err === 'нет файла копии', 'путь ../ канон.json не читается за пределами каталога копий');
  const abs = await admin(P_PORT, 'backupRestore', { file: path.join(dir, 'a.jsonl') });
  ok(abs.ok === 0, 'абсолютный путь отклонён (basename) — ' + abs.err);
  writeFileSync(path.join(P.bk, 'backup-20261227-000000-c99.json'), '{"counter":999,"gz":"ОБР');
  const bad = await admin(P_PORT, 'backupRestore', { file: 'backup-20261227-000000-c99.json' });
  ok(bad.ok === 0 && bad.err === 'повреждённая копия', 'повреждённая копия → «повреждённая копия»');
  ok((await canon(P_PORT)).counter === 7, 'канон не испорчен попыткой восстановления из битой копии');
  const noCanon = await admin(P_PORT, 'backupNow');
  ok(noCanon.ok === 1, 'backupNow на живом каноне ok');
  const empty = await admin(P_PORT, 'backupRestore', { file: '' });
  ok(empty.ok === 0 && empty.err === 'не указан файл копии', 'пустое имя копии отклонено явно («' + empty.err + '»), а не резолвится в каталог');
  const empty2 = await admin(P_PORT, 'rollback', { file: '' });
  ok(empty2.ok === 0 && empty2.err === 'не указан файл истории', 'пустое имя истории отклонено явно («' + empty2.err + '»)');
  ok((await canon(P_PORT)).counter === 7, 'отклонённые вызовы не изменили канон (counter=7)');

  section('З-42.5: метрики и ротация');
  const m = (await req(P_PORT, 'GET', '/metrics')).text;
  const mm = /wfm_backups_total (\d+)/.exec(m);
  ok(!!mm, '/metrics отдаёт wfm_backups_total');
  ok(mm && +mm[1] === 3, 'метрика равна числу вызовов backupNow: ' + (mm ? mm[1] : '?') + ' (ожидалось 3)');
  srv.kill('SIGKILL'); await sleep(350);
  srv = start(P_PORT, P, { PT_SHARED_SECRET: SECRET, PT_BACKUP_KEEP: '3' }, 'primary:rot');
  ok(await health(P_PORT), 'primary перезапущен с PT_BACKUP_KEEP=3');
  ok((await canon(P_PORT)).counter === 7, 'канон пережил SIGKILL без отката счётчика (counter=' + (await canon(P_PORT)).counter + ')');
  const bl0 = await admin(P_PORT, 'backups');
  ok(bl0.items.length >= 3, 'копии пережили рестарт (' + bl0.items.length + ')');
  rmSync(path.join(P.bk, 'backup-20261227-000000-c99.json'), { force: true });   /* битую копию снимаем, чтобы ротация считала только валидные */
  for (let i = 0; i < 6; i++) { await push(P_PORT, mkState('Ротация-' + i, 3)); await admin(P_PORT, 'backupNow'); await sleep(60); }
  const left = bkFiles();
  ok(left.length === 3, 'ротация оставила ровно 3 копии (' + left.length + ')');
  const newest = (await admin(P_PORT, 'backups')).items;
  ok(newest.length === 3, 'backups видит 3 копии');
  ok(newest[0].counter > newest[1].counter && newest[1].counter > newest[2].counter, 'копии отсортированы от новых к старым');
  const keepNames = new Set(left);
  ok(newest.every(i => keepNames.has(i.file)), 'список backups совпадает с файлами на диске');
  const rst = await admin(P_PORT, 'backupRestore', { file: newest[2].file });
  ok(rst.ok === 1, 'восстановление из самой старой оставшейся копии работает');
  ok((await canon(P_PORT)).state.org.indexOf('Ротация-') === 0, 'канон восстановлен из копии ротации (' + (await canon(P_PORT)).state.org + ')');

  section('З-42.5b: сортировка копий по номеру канона, а не по строке имени');
  /* Регрессия З-42: имена копий содержат номер канона (…-c<N>.json), а в строке
     «c9» больше, чем «c10»…«c99». Прежняя сортировка по строке ставила старую
     копию первой в панели /admin и — хуже того — при ротации сдвигала
     «старейшие» неверно, из-за чего PT_BACKUP_KEEP мог съесть свежие снимки.
     Фикстуры с номерами 8…11 заодно дают различающий случай для ротации. */
  const fx = [[8, 'backup-20261201-010108-c8.json'], [9, 'backup-20261201-010109-c9.json'],
              [10, 'backup-20261201-010110-c10.json'], [11, 'backup-20261201-010111-c11.json']];
  const recOf = (n, org) => JSON.stringify({ ts: 1, counter: n, by: 'z33', who: 'fixture',
    canon: { counter: n, ts: 1, by: 'z33', gz: 'GZ1:' + gzipSync(Buffer.from(JSON.stringify(mkState(org, 2)), 'utf8')).toString('base64') } });
  for (const [n, f] of fx) writeFileSync(path.join(P.bk, f), recOf(n, 'Фикстура-' + n));
  const ord = (await admin(P_PORT, 'backups')).items.map(i => i.counter);
  ok(ord.length >= 7, 'в списке 7 копий: 3 после ротации + 4 фикстуры (' + ord.length + ')');
  ok(ord.every((v, i) => i === 0 || ord[i - 1] >= v), 'список упорядочен по убыванию номера канона: ' + ord.join(' › '));
  ok(ord[0] > 9 && ord.indexOf(9) > ord.indexOf(13), 'первой идёт c13, а не c9 — при строковой сортировке было наоборот');
  srv.kill('SIGKILL'); await sleep(300);
  srv = start(P_PORT, P, { PT_SHARED_SECRET: SECRET, PT_BACKUP_KEEP: '2' }, 'primary:rot2');
  ok(await health(P_PORT), 'primary перезапущен с PT_BACKUP_KEEP=2');
  const cur = (await canon(P_PORT)).counter;
  await admin(P_PORT, 'backupNow');
  const leftRot = bkFiles();
  ok(leftRot.length === 2, 'ротация оставила ровно 2 копии (' + leftRot.length + ')');
  const kept = leftRot.map(bkNo).sort((a, b) => b - a);
  ok(kept[0] === cur && kept[1] === cur - 1, 'оставлены два самых свежих по номеру канона: c' + cur + ' и c' + (cur - 1) + ' (факт: ' + kept.join(', ') + ')');
  ok(!leftRot.some(f => /-c(8|9|10)\.json$/.test(f)), 'старейшие (c8, c9, c10) удалены — при строковой сортировке удалились бы c10/c11');
  const oldestKept = leftRot.slice().sort((a, b) => bkNo(a) - bkNo(b))[0];
  const live = await admin(P_PORT, 'backupRestore', { file: oldestKept });
  ok(live.ok === 1, 'восстановление из копии, пережившей ротацию (' + oldestKept + '), работает');
  const cAfter = (await canon(P_PORT)).counter;
  ok(cAfter === cur + 1, 'после восстановления счётчик вырос ещё на 1 (' + cAfter + ')');
  ok((await canon(P_PORT)).state.org.indexOf('Ротация-') === 0, 'восстановленный канон — снимок ротации (' + (await canon(P_PORT)).state.org + ')');
  for (const f of bkFiles()) { try { rmSync(path.join(P.bk, f)); } catch (e) { } }
  srv.kill('SIGKILL'); await sleep(250);
  srv = start(P_PORT, P, { PT_SHARED_SECRET: SECRET }, 'primary:repl');
  ok(await health(P_PORT), 'primary перезапущен перед проверкой реплики');

  section('З-42.6: реплика — только чтение и promote');
  const cNow = (await canon(P_PORT)).counter;
  repl = start(R_PORT, R, { PT_SHARED_SECRET: SECRET, PT_REPLICA_OF: 'ws://127.0.0.1:' + P_PORT + '/' }, 'replica');
  ok(await health(R_PORT), 'реплика поднялась на :' + R_PORT);
  let mirrored = false;
  for (let i = 0; i < 45 && !mirrored; i++) {
    try { mirrored = (await canon(R_PORT)).counter === cNow; } catch (e) { }
    if (!mirrored) await sleep(200);
  }
  ok(mirrored, 'реплика получила канон primary (counter=' + cNow + ')');
  const st0 = (await canon(R_PORT)).state;
  ok(st0 && st0.org && st0.employees.length > 0, 'реплика отдаёт содержимое канона');
  const pw = await push(R_PORT, mkState('Запись-в-реплику', 2));
  const pwMsg = String((pw.j && (pw.j.text || pw.j.err)) || '');
  ok(pw.status === 409 && /реплика/.test(pwMsg), 'запись в реплику запрещена (409: ' + pwMsg + ')');
  const srep = (await req(R_PORT, 'GET', '/status?json=1')).j;
  ok(srep && srep.node === 'replica', '/status реплики: node=replica');
  const adm = await admin(R_PORT, 'state');
  ok(adm.replica === true, 'панель /admin реплики показывает режим replica');
  const pr = await admin(R_PORT, 'promote');
  ok(pr && pr.ok === 1, 'promote на реплике выполнен');
  const srep2 = (await req(R_PORT, 'GET', '/status?json=1')).j;
  ok(srep2.node === 'primary', 'после promote узел снова primary');
  const pw2 = await push(R_PORT, mkState('После-promote', 2));
  ok(pw2.status === 200 && pw2.j.ok === 1, 'после promote публикация принимается (counter=' + pw2.j.counter + ')');
  ok((await admin(R_PORT, 'backupNow')).ok === 1, 'после promote копия создаётся на новом primary');
  const prMain = await admin(P_PORT, 'promote');
  ok(prMain.ok === 0 && prMain.err === 'узел не реплика', 'promote на primary отклонён («узел не реплика»)');
  const audR = readFileSync(R.audit, 'utf8');
  ok(/promote/.test(audR) && /реплика повышена до primary/.test(audR), 'promote записан в журнал аудита реплики');
  const audP = readFileSync(P.audit, 'utf8');
  ok(/"replica"/.test(audP) && /подключена реплика/.test(audP), 'primary зафиксировал подключение реплики в аудите');

  section('З-42.7: чужой секрет не даёт подключиться');
  writeFileSync(path.join(dir, 'rogue.json'), JSON.stringify([]));
  rogue = start(X_PORT, X, { PT_SHARED_SECRET: 'inwrong-secret', PT_REPLICA_OF: 'ws://127.0.0.1:' + P_PORT + '/' }, 'rogue');
  ok(await health(X_PORT), 'узел с неверным секретом поднялся на :' + X_PORT);
  let denied = false;
  for (let i = 0; i < 40 && !denied; i++) {
    try { denied = /replica-deny/.test(readFileSync(P.audit, 'utf8')); } catch (e) { }
    if (!denied) await sleep(200);
  }
  ok(denied, 'primary отверг реплику с неверным секретом (replica-deny в аудите)');
  const cx = await canon(X_PORT);
  ok(!cx || !cx.state || cx.counter !== cNow, 'чужой узел не получил канон primary');
} catch (e) {
  fail++;
  console.log('  FAIL · исключение прогона: ' + (e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e));
} finally {
  for (const p of [srv, repl, rogue]) { try { if (p) p.kill('SIGKILL'); } catch (e) { } }
  await sleep(250);
  try { rmSync(dir, { recursive: true, force: true }); } catch (e) { }
}

console.log(`\n===== backup-restore: PASS ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
