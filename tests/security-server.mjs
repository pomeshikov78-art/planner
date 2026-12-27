/* WFM · security-server — регрессионные проверки безопасности/устойчивости сервера.
   Покрывает доказанные дефекты аудита: SRV-01/02/03/05/06/07/08/10/11/12/14/17/28, R-01…R-08/R-16.
   Запуск: node tests/security-server.mjs  (полностью изолированное состояние во временном каталоге) */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { WebSocket } from 'ws';

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };
const section = t => console.log('\n== ' + t + ' ==');
const hashPin = pin => 's2$' + createHash('sha256').update('planTabel$' + pin).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const PORT = 18830;
const BASE = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(path.join(tmpdir(), 'wfm-sec-'));
const usersFile = path.join(dir, 'users.json');
writeFileSync(usersFile, JSON.stringify({ users: [
  { login: 'admin', pinHash: hashPin('admin123'), role: 'admin', emp: null, allow: [], deny: [], modsOff: [], blocked: false },
  { login: 'editor', pinHash: hashPin('editor123'), role: 'editor', emp: 'e0', allow: [], deny: [], modsOff: [], blocked: false },
] }));

function startServer(extra = {}) {
  const env = { ...process.env,
    PT_PORT: String(PORT), PT_HOST: '127.0.0.1', PT_USERS_FILE: usersFile,
    PT_CANON: path.join(dir, 'canon.json'), PT_HIST_DIR: path.join(dir, 'hist'),
    PT_AUDIT: path.join(dir, 'audit.jsonl'), PT_SIG_FILE: path.join(dir, 'sigs.json'),
    PT_CHAT_FILE: path.join(dir, 'chat.json'), PT_XCHG_FILE: path.join(dir, 'xchg.json'),
    PT_MAP_FILE: path.join(dir, 'map.json'), PT_BRIG_FILE: path.join(dir, 'brig.json'),
    PT_BUDGET_FILE: path.join(dir, 'budg.json'), PT_BACKUP_DIR: path.join(dir, 'backups'),
    PT_FILE: path.resolve('План-табель-WFM-3.68.html'),
    PT_SSO_HEADER: 'x-forwarded-user', PT_BODY_MAX_MB: '2', ...extra };
  const p = spawn(process.execPath, ['server/sync-server.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = ''; p.stdout.on('data', () => {}); p.stderr.on('data', d => err += d);
  p._err = () => err; return p;
}
async function waitPort() {
  for (let i = 0; i < 80; i++) { try { const r = await fetch(BASE + '/health'); if (r.ok) return true; } catch (e) {} await sleep(150); }
  return false;
}
async function req(method, p, body, headers = {}) {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body == null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (e) {}
  return { status: r.status, text, j };
}
const login = async (l, pin) => (await req('POST', '/api/v1/login', { login: l, pin })).j;
function ws(headers = {}) { return new WebSocket(`ws://127.0.0.1:${PORT}`, { headers }); }
const wsOpen = w => new Promise((res, rej) => { w.on('open', res); w.on('error', rej); });
function wsMsg(w, pred, timeout = 5000) { return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('ws timeout')), timeout); const h = d => { let m; try { m = JSON.parse(d.toString()); } catch (e) { return; } if (!pred || pred(m)) { clearTimeout(t); w.off('message', h); res(m); } }; w.on('message', h); }); }
const send = (w, m) => w.send(JSON.stringify(m));
function mkState(n = 3) {
  const employees = []; for (let i = 0; i < n; i++) employees.push({ id: 'e' + i, name: 'Сотрудник ' + i, deptId: 'd0', tab: '10' + i });
  return { version: 2, org: 'sec-тест', employees, departments: [{ id: 'd0', name: 'Отдел', minDuty: 1 }],
    reasons: [{ code: 'Я', name: 'Явка', cat: 'work', coeff: 1 }, { code: 'Д1', name: 'Суточное', cat: 'duty', coeff: 1 }],
    plan: { '2026-12': {} }, fact: {}, settings: { hoursWeek: 40, hoursDay: 8 }, locks: {} };
}

let srv = startServer();
ok(await waitPort(), 'сервер поднялся (аутентификация вкл)');
const adminTok = (await login('admin', 'admin123')).token;
const editorTok = (await login('editor', 'editor123')).token;
ok(!!adminTok && !!editorTok, 'вход admin/editor с верным PIN');
const AH = { Authorization: 'Bearer ' + adminTok }, EH = { Authorization: 'Bearer ' + editorTok };
ok((await req('POST', '/api/v1/push', { state: mkState(), force: true, by: 'admin' }, AH)).j.ok === 1, 'исходная публикация канона admin');

section('R-01/SRV-01/02: отказоустойчивость к мусорным входам');
let r = await req('POST', '/api/v1/login', { login: { toString: null, valueOf: null }, pin: 'x' });
ok(r.status >= 400 && r.status < 500, 'объектный login → 4xx, не падение (' + r.status + ')');
r = await req('POST', '/admin/login', '{broken json');
ok(r.status >= 400 && r.status < 500, 'битый JSON /admin/login → 4xx (' + r.status + ')');
ok((await fetch(BASE + '/health')).ok, 'сервер жив после мусорных запросов');

section('R-01/SRV-10: лимит тела запроса');
let bigRejected = false, bigStatus = 0;
try { r = await req('POST', '/api/v1/ops', { ops: [], pad: 'x'.repeat(3 * 1024 * 1024) }, AH); bigStatus = r.status; bigRejected = r.status === 413; }
catch (e) { bigRejected = true; bigStatus = 'reset'; }
ok(bigRejected, 'тело > 2 MB отклонено (413/сброс, статус ' + bigStatus + ')');
ok((await fetch(BASE + '/health')).ok, 'сервер жив после большого тела');

section('R-02/SRV-03: прототипное загрязнение через ops');
const protoBefore = {}.polluted;
r = await req('POST', '/api/v1/ops', { cid: 'poll', ops: [{ k: 'plan', y: 2026, m: 12, eid: '__proto__', d: 1, code: 'Я' }] }, AH);
ok(r.status === 409, 'ops eid=__proto__ отклонены (409)');
ok({}.polluted === protoBefore && Object.prototype.polluted === undefined, 'Object.prototype не загрязнён');
ok((await fetch(BASE + '/health')).ok, 'сервер жив после попытки загрязнения');

section('R-02/SRV-12: валидация операций');
r = await req('POST', '/api/v1/ops', { cid: 'ghost', ops: [{ k: 'plan', y: 2026, m: 12, eid: 'ghost999', d: 1, code: 'Я' }] }, AH);
ok(r.status === 409, 'призрачный eid отклонён');
r = await req('POST', '/api/v1/ops', { cid: 'feb31', ops: [{ k: 'plan', y: 2026, m: 2, eid: 'e0', d: 31, code: 'Я' }] }, AH);
ok(r.status === 409, '31 февраля отклонено');
r = await req('POST', '/api/v1/ops', { cid: 'badkey', ops: [{ k: 'plan', y: 2026, m: 12, eid: 'e0', d: 'abc', code: 'Я' }] }, AH);
ok(r.status === 409, 'мусорный день отклонён');
r = await req('POST', '/api/v1/ops', { cid: 'good', ops: [{ k: 'plan', y: 2026, m: 12, eid: 'e0', d: 5, code: 'Я' }] }, AH);
ok(r.status === 200 && r.j.applied === 1, 'валидная операция применена');

section('R-05/SRV-05: отзыв прав действует немедленно');
ok((await req('POST', '/api/v1/ops', { cid: 'e1', ops: [{ k: 'plan', y: 2026, m: 12, eid: 'e0', d: 6, code: 'Я' }] }, EH)).status === 200, 'editor до отзыва может править');
await req('POST', '/api/v1/users', { user: { login: 'editor', deny: ['edit'] } }, AH);
r = await req('POST', '/api/v1/ops', { cid: 'e2', ops: [{ k: 'plan', y: 2026, m: 12, eid: 'e0', d: 7, code: 'Я' }] }, EH);
ok([401,403,409].includes(r.status), 'после deny:edit тот же токен editor отклонён (живая авторизация, ' + r.status + ')');
await req('POST', '/api/v1/users', { user: { login: 'editor', deny: [] } }, AH);
const editorTok2 = (await login('editor', 'editor123')).token;   /* токен инвалидирован при userSave — перевход */
const EH2 = { Authorization: 'Bearer ' + editorTok2 };

section('R-05/SRV-14: закрытые периоды и force только admin/hr');
await req('POST', '/api/v1/push', { state: { ...mkState(), locks: { '2026-12': { mode: 'closed' } } }, force: true, by: 'admin' }, AH);
r = await req('POST', '/api/v1/push', { state: { ...mkState(), locks: {} }, force: true, by: 'editor' }, EH2);
ok(r.status === 409, 'editor force-публикация отклонена (только admin/hr)');
r = await req('POST', '/api/v1/push', { state: { ...mkState(), locks: {} }, base: 999, by: 'editor' }, EH2);
ok(r.status === 409, 'editor не может снять locks обычной публикацией');

section('R-06/SRV-06: SSO-заголовок без доверия не даёт вход');
r = await req('GET', '/api/v1/canon', null, { 'X-Forwarded-User': 'admin' });
ok(r.status === 401, 'SSO-заголовок без секрета/доверенного IP → 401');

section('R-05/SRV-07: replicaHello требует секрет при аутентификации');
{ const w = ws(); await wsOpen(w); send(w, { type: 'replicaHello' });
  const m = await wsMsg(w, x => x.type === 'err' || x.type === 'state');
  ok(m.type === 'err', 'replicaHello без секрета отклонён'); w.close(); }

section('R-07/SRV-08: защита от перебора PIN');
let got429 = false;
for (let i = 0; i < 12; i++) { const rr = await req('POST', '/api/v1/login', { login: 'admin', pin: 'wrong' + i }); if (rr.status === 429) { got429 = true; break; } }
ok(got429, 'после серии неверных PIN → 429 (rate-limit)');

section('R-07: дефолтный PIN запрещён');
r = await req('POST', '/api/v1/users', { user: { login: 'newbie', role: 'viewer' } }, AH);
ok(r.status === 400 && /PIN/.test(r.j.err || ''), 'создание пользователя без PIN отклонено');

section('R-08/SRV-11: REST-операции рассылаются WS-клиентам');
{ const w = ws(); await wsOpen(w); send(w, { type: 'hello', token: adminTok, by: 'admin' });
  await wsMsg(w, x => x.type === 'state');
  const upd = wsMsg(w, x => x.type === 'update', 6000);
  await req('POST', '/api/v1/ops', { cid: 'bc', ops: [{ k: 'plan', y: 2026, m: 11, eid: 'e1', d: 8, code: 'Я' }] }, AH);
  let got = false; try { const m = await upd; got = m.type === 'update' && !!m.canon; } catch (e) {}
  ok(got, 'WS-клиент получил update после REST-операции'); w.close(); }

section('R-16/SRV-17: cross-origin WS отклоняется');
{ const w = ws({ Origin: 'http://evil.example' });
  let closed = false; w.on('close', () => closed = true);
  try { await wsOpen(w); } catch (e) { closed = true; }
  await sleep(300); ok(closed || w.readyState !== 1, 'WS с чужим Origin закрыт'); try { w.close(); } catch (e) {} }

section('R-16/SRV-28: /ocr/ traversal заблокирован');
for (const p of ['/ocr/..%2f..%2fpackage.json', '/ocr/%2e%2e/%2e%2e/package.json', '/ocr/..\\..\\package.json']) {
  const rr = await fetch(BASE + p); ok(rr.status === 404, 'traversal ' + p + ' → 404');
}

section('R-09/SRV-19: CSV-формульная инъекция экранирована');
await req('POST', '/api/v1/push', { state: { ...mkState(), employees: [{ id: 'e0', name: '=CMD()', deptId: 'd0', tab: '100' }], plan: { '2026-12': { e0: { 1: 'Я' } } } }, force: true, by: 'admin' }, AH);
const csvR = await fetch(BASE + '/api/v1/tabel?y=2026&m=12&fmt=csv', { headers: AH });
const csvTxt = await csvR.text();
ok(csvTxt.includes("'=CMD()"), 'CSV-ячейка с = префиксована апострофом (формула не исполнится)');

section('SRV-27: кэш HTML и ETag/304');
const h1 = await fetch(BASE + '/'); const et = h1.headers.get('etag');
ok(h1.status === 200 && !!et, 'GET / отдаёт ETag');
const h2 = await fetch(BASE + '/', { headers: { 'If-None-Match': et } });
ok(h2.status === 304, 'повторный GET / с If-None-Match → 304');

srv.kill('SIGTERM'); await sleep(400);

/* отдельный экземпляр: metrics-токен + SSO с секретом */
section('R-16/R-06: metrics-токен и доверенный SSO');
const PORT2 = 18831; const dir2 = mkdtempSync(path.join(tmpdir(), 'wfm-sec2-'));
const uf2 = path.join(dir2, 'users.json');
writeFileSync(uf2, JSON.stringify({ users: [{ login: 'admin', pinHash: hashPin('admin123'), role: 'admin', allow: [], deny: [], blocked: false }] }));
const env2 = { ...process.env, PT_PORT: String(PORT2), PT_HOST: '127.0.0.1', PT_USERS_FILE: uf2,
  PT_CANON: path.join(dir2, 'canon.json'), PT_HIST_DIR: path.join(dir2, 'hist'), PT_AUDIT: path.join(dir2, 'a.jsonl'),
  PT_SIG_FILE: path.join(dir2, 's.json'), PT_CHAT_FILE: path.join(dir2, 'c.json'), PT_XCHG_FILE: path.join(dir2, 'x.json'),
  PT_MAP_FILE: path.join(dir2, 'm.json'), PT_BRIG_FILE: path.join(dir2, 'b.json'), PT_BUDGET_FILE: path.join(dir2, 'bu.json'),
  PT_BACKUP_DIR: path.join(dir2, 'bk'), PT_FILE: path.resolve('План-табель-WFM-3.68.html'),
  PT_METRICS_TOKEN: 'mtok', PT_SSO_HEADER: 'x-forwarded-user', PT_SSO_SECRET: 'sso-secret' };
const srv2 = spawn(process.execPath, ['server/sync-server.mjs'], { env: env2, stdio: ['ignore', 'pipe', 'pipe'] });
srv2.stdout.on('data', () => {}); srv2.stderr.on('data', () => {});
let up2 = false; for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT2}/health`)).ok) { up2 = true; break; } } catch (e) {} await sleep(150); }
ok(up2, 'второй экземпляр поднялся');
ok((await fetch(`http://127.0.0.1:${PORT2}/metrics`)).status === 401, '/metrics без токена → 401');
ok((await fetch(`http://127.0.0.1:${PORT2}/metrics?token=mtok`)).status === 200, '/metrics с токеном → 200');
const ssoNo = await fetch(`http://127.0.0.1:${PORT2}/api/v1/canon`, { headers: { 'X-Forwarded-User': 'admin' } });
ok(ssoNo.status === 401, 'SSO без секрета → 401');
const ssoYes = await fetch(`http://127.0.0.1:${PORT2}/api/v1/canon`, { headers: { 'X-Forwarded-User': 'ssoviewer', 'x-pt-sso-secret': 'sso-secret' } });
ok(ssoYes.status === 200, 'SSO с верным секретом (новый viewer) → 200');
const ssoAdmin = await fetch(`http://127.0.0.1:${PORT2}/api/v1/canon`, { headers: { 'X-Forwarded-User': 'admin', 'x-pt-sso-secret': 'sso-secret' } });
ok(ssoAdmin.status === 401, 'SSO не выдаёт себя за существующего admin без PT_SSO_ALLOW_ADMIN');
srv2.kill('SIGTERM'); await sleep(300);

/* отдельный экземпляр: at-rest шифрование журнала обмена (SRV-23) */
section('R-06/SRV-23: журнал обмена шифруется at-rest (PT_CANON_KEY)');
const PORT3 = 18832; const dir3 = mkdtempSync(path.join(tmpdir(), 'wfm-sec3-'));
const uf3 = path.join(dir3, 'users.json');
writeFileSync(uf3, JSON.stringify({ users: [{ login: 'admin', pinHash: hashPin('admin123'), role: 'admin', allow: [], deny: [], blocked: false }] }));
const x3 = path.join(dir3, 'x.json');
const env3 = { ...process.env, PT_PORT: String(PORT3), PT_HOST: '127.0.0.1', PT_USERS_FILE: uf3,
  PT_CANON: path.join(dir3, 'canon.json'), PT_HIST_DIR: path.join(dir3, 'hist'), PT_AUDIT: path.join(dir3, 'a.jsonl'),
  PT_SIG_FILE: path.join(dir3, 's.json'), PT_CHAT_FILE: path.join(dir3, 'c.json'), PT_XCHG_FILE: x3,
  PT_MAP_FILE: path.join(dir3, 'm.json'), PT_BRIG_FILE: path.join(dir3, 'b.json'), PT_BUDGET_FILE: path.join(dir3, 'bu.json'),
  PT_BACKUP_DIR: path.join(dir3, 'bk'), PT_FILE: path.resolve('План-табель-WFM-3.66.html'), PT_CANON_KEY: 'test-canon-key-123' };
const srv3 = spawn(process.execPath, ['server/sync-server.mjs'], { env: env3, stdio: ['ignore', 'pipe', 'pipe'] });
srv3.stdout.on('data', () => {}); srv3.stderr.on('data', () => {});
let up3 = false; for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT3}/health`)).ok) { up3 = true; break; } } catch (e) {} await sleep(150); }
ok(up3, 'третий экземпляр (с PT_CANON_KEY) поднялся');
const B3 = `http://127.0.0.1:${PORT3}`;
const tok3 = (await (await fetch(B3 + '/api/v1/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'admin', pin: 'admin123' }) })).json()).token;
const AH3 = { Authorization: 'Bearer ' + tok3, 'Content-Type': 'application/json' };
await fetch(B3 + '/api/v1/push', { method: 'POST', headers: AH3, body: JSON.stringify({ state: mkState(), force: true, by: 'admin' }) });
await fetch(B3 + '/api/v1/tabel?y=2026&m=12&fmt=csv', { headers: AH3 });
await sleep(250);
const xraw = readFileSync(x3, 'utf8');
ok(xraw.includes('aes-256-gcm'), 'журнал обмена на диске зашифрован (aes-256-gcm)');
ok(!xraw.includes('sec-тест'), 'содержимое журнала не в открытом виде');
const xl = await (await fetch(B3 + '/api/v1/xchg/log', { headers: AH3 })).json();
ok(xl && (xl.items || []).length >= 1, 'журнал обмена читается расшифрованным через API');
srv3.kill('SIGTERM'); await sleep(300);

console.log(`\n===== security-server: PASS ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
