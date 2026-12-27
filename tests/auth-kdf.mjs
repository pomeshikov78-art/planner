/* WFM · auth-kdf — R-07 (3.67): salted-KDF s3$, миграция s2$, challenge-response WS.
   Критерии дорожной карты: users.json без бессольных хэшей после миграции; вход с
   перехваченным хэшем/ответом невозможен (удалённо); брутфорс → 429; обратная совместимость.
   Запуск: node tests/auth-kdf.mjs */
import './integ-env.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir, networkInterfaces } from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';
import WebSocket from 'ws';

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha256 = s => createHash('sha256').update(s).digest('hex');
const s2 = pin => 's2$' + sha256('planTabel$' + pin);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const dir = mkdtempSync(path.join(tmpdir(), 'wfm-kdf-'));
const uf = path.join(dir, 'users.json');
/* alice — создаётся make-user (сразу s3$+crv); bob/carol — легаси s2$ без crv */
execFileSync(process.execPath, ['server/make-user.mjs', 'alice', 'alice123', 'admin', uf], { cwd: ROOT, stdio: 'pipe', env: { ...process.env, PT_SCRYPT_N: '1024' } });
const seeded = JSON.parse(readFileSync(uf, 'utf8'));
seeded.users.push({ login: 'bob', pinHash: s2('bob12345'), role: 'editor', emp: null, allow: [], deny: [], modsOff: [], blocked: false });
seeded.users.push({ login: 'carol', pinHash: s2('carol123'), role: 'viewer', emp: null, allow: [], deny: [], modsOff: [], blocked: false });
writeFileSync(uf, JSON.stringify(seeded));

const PORT = 18890;
const env = { ...process.env, PT_PORT: String(PORT), PT_HOST: '127.0.0.1', PT_USERS_FILE: uf, PT_SCRYPT_N: '1024',
  PT_CANON: path.join(dir, 'canon.json'), PT_HIST_DIR: path.join(dir, 'hist'), PT_AUDIT: path.join(dir, 'a.jsonl'),
  PT_SIG_FILE: path.join(dir, 's.json'), PT_CHAT_FILE: path.join(dir, 'c.json'), PT_XCHG_FILE: path.join(dir, 'x.json'),
  PT_MAP_FILE: path.join(dir, 'm.json'), PT_BRIG_FILE: path.join(dir, 'b.json'), PT_BUDGET_FILE: path.join(dir, 'bu.json'),
  PT_BACKUP_DIR: path.join(dir, 'bk') };
const srv = spawn(process.execPath, ['server/sync-server.mjs'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', () => {}); srv.stderr.on('data', d => process.stderr.write('[srv] ' + d));
const BASE = `http://127.0.0.1:${PORT}`;
let up = false; for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/health')).ok) { up = true; break; } } catch (e) {} await sleep(150); }
ok(up, 'сервер поднялся (R-07 контур)');

const rest = async (p, body) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, j: await r.json().catch(() => ({})) }; };
/* WS-клиент с очередью сообщений */
function wsClient(url = `ws://127.0.0.1:${PORT}`) {
  const w = new WebSocket(url);
  const q = []; const waiters = [];
  w.on('message', d => { const m = JSON.parse(d.toString()); const i = waiters.findIndex(x => x.type === m.type); if (i >= 0) { const x = waiters.splice(i, 1)[0]; x.res(m); } else q.push(m); });
  const next = (type, ms = 6000) => new Promise((res, rej) => {
    const i = q.findIndex(m => m.type === type); if (i >= 0) return res(q.splice(i, 1)[0]);
    const t = setTimeout(() => { const k = waiters.findIndex(x => x.res === res); if (k >= 0) waiters.splice(k, 1); rej(new Error('timeout ' + type)); }, ms);
    waiters.push({ type, res: m => { clearTimeout(t); res(m); } });
  });
  const open = new Promise((res, rej) => { w.on('open', res); w.on('error', rej); });
  return { w, next, open, send: m => w.send(JSON.stringify(m)) };
}
const crResp = (nonce, pin) => sha256(nonce + ':' + sha256('wfm-cr$' + s2(pin)));

try {
  /* 1. make-user: s3$+crv, без бессольного хэша */
  const u0 = JSON.parse(readFileSync(uf, 'utf8')).users;
  const alice0 = u0.find(x => x.login === 'alice');
  ok(alice0.pinHash.startsWith('s3$1024$') && alice0.pinHash.split('$').length === 4, 'make-user: pinHash формата s3$N$salt$scrypt');
  ok(/^[0-9a-f]{64}$/.test(alice0.crv || ''), 'make-user: crv (StoredKey) присутствует');

  /* 2-3. REST-вход с сырым PIN */
  const lr = await rest('/api/v1/login', { login: 'alice', pin: 'alice123' });
  ok(lr.status === 200 && !!lr.j.token, 'REST: вход alice с сырым PIN против s3$ успешен');
  const lw = await rest('/api/v1/login', { login: 'alice', pin: 'wrong-pin' });
  ok(lw.status === 401, 'REST: неверный PIN отклонён (401)');

  /* 4-5. challenge-response */
  const c1 = wsClient(); await c1.open;
  const ch = await c1.next('authChallenge');
  ok(/^[0-9a-f]{32}$/.test(ch.nonce || ''), 'WS: при подключении выдан authChallenge nonce');
  c1.send({ type: 'login', login: 'alice', cr: 1, resp: crResp(ch.nonce, 'alice123') });
  const a1 = await c1.next('auth');
  ok(!!a1.token && a1.login === 'alice', 'WS: CR-вход alice успешен (resp вычислен из PIN, как это делает клиент)');
  const ch2 = await c1.next('authChallenge');
  ok(!!ch2.nonce && ch2.nonce !== ch.nonce, 'WS: после попытки входа nonce ротирован (свежий challenge)');
  c1.w.close();

  /* 6. replay перехваченного ответа на новом подключении */
  const c2 = wsClient(); await c2.open;
  const chB = await c2.next('authChallenge');
  c2.send({ type: 'login', login: 'alice', cr: 1, resp: crResp(ch.nonce, 'alice123') });
  const f2 = await c2.next('authfail');
  ok(f2.type === 'authfail', 'replay перехваченного resp отклонён (nonce одноразовый)');
  /* 7. неверный resp */
  c2.send({ type: 'login', login: 'alice', cr: 1, resp: crResp(chB.nonce, 'wrong-pin') });
  const f3 = await c2.next('authfail');
  ok(f3.type === 'authfail', 'CR с неверным PIN отклонён');
  c2.w.close();

  /* 8. легаси-вход немигрированного bob → успех + миграция */
  const c3 = wsClient(); await c3.open; await c3.next('authChallenge');
  c3.send({ type: 'login', login: 'bob', pinHash: s2('bob12345') });
  const a3 = await c3.next('auth');
  ok(!!a3.token, 'легаси-клиент (pinHash s2$, учётка без crv) входит — обратная совместимость');
  await sleep(300);
  const u1 = JSON.parse(readFileSync(uf, 'utf8')).users.find(x => x.login === 'bob');
  ok(u1.pinHash.startsWith('s3$') && /^[0-9a-f]{64}$/.test(u1.crv || ''), 'миграция s2$→s3$+crv при первом успешном входе (users.json без бессольных хэшей)');
  c3.w.close();

  /* 9. need-legacy для немигрированной учётки при CR-попытке (без штрафа rate-limit) */
  const c4 = wsClient(); await c4.open;
  const ch4 = await c4.next('authChallenge');
  c4.send({ type: 'login', login: 'carol', cr: 1, resp: crResp(ch4.nonce, 'carol123') });
  const f4 = await c4.next('authfail');
  ok(f4.code === 'need-legacy', 'CR для немигрированной учётки → код need-legacy (клиент повторит легаси)');
  const ch4b = await c4.next('authChallenge');
  c4.send({ type: 'login', login: 'carol', pinHash: s2('carol123') });
  const a4 = await c4.next('auth');
  ok(!!a4.token, 'повтор легаси после need-legacy успешен (без блокировки перебора)');
  c4.w.close();

  /* 10. loopback-исключение для мигрированной учётки (локальные инструменты) */
  await sleep(2300);   /* дождаться истечения rate-limit после негативных CR-тестов 6-7 */
  const c5 = wsClient(); await c5.open; await c5.next('authChallenge');
  c5.send({ type: 'login', login: 'alice', pinHash: s2('alice123') });
  const a5 = await c5.next('auth');
  ok(!!a5.token, 'легаси с loopback для мигрированной учётки разрешён (локальные инструменты)');
  c5.w.close();

  /* 11. маскировка crv в /admin/api users */
  const adm = await fetch(BASE + '/admin/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'login=alice&pin=alice123', redirect: 'manual' });
  const cookie = (adm.headers.get('set-cookie') || '').split(';')[0];
  const ul = await (await fetch(BASE + '/admin/api', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ action: 'users' }) })).json();
  ok(ul.ok === 1 && ul.users.every(x => x.crv === '***' || x.crv === undefined) && ul.users.every(x => x.pinHash === '***' || x.pinHash === ''), '/admin/api users: pinHash и crv маскированы');

  /* 12. resetPin → s3$+crv, старый PIN недействителен */
  const rp = await (await fetch(BASE + '/admin/api', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ action: 'resetPin', login: 'bob', pin: 'newpin99' }) })).json();
  ok(rp.ok === 1, 'resetPin выполнен');
  const u2 = JSON.parse(readFileSync(uf, 'utf8')).users.find(x => x.login === 'bob');
  ok(u2.pinHash.startsWith('s3$') && u2.crv === sha256('wfm-cr$' + s2('newpin99')), 'resetPin: новый s3$+crv соответствуют новому PIN');
  ok((await rest('/api/v1/login', { login: 'bob', pin: 'bob12345' })).status === 401, 'старый PIN после сброса недействителен');
  await sleep(1200);   /* rate-limit после негативной попытки */
  ok((await rest('/api/v1/login', { login: 'bob', pin: 'newpin99' })).status === 200, 'новый PIN после сброса работает');

  /* 13. брутфорс → 429 (регресс rate-limit поверх нового KDF) */
  let got429 = false;
  for (let i = 0; i < 14; i++) { const rr = await rest('/api/v1/login', { login: 'alice', pin: 'wrong' + i }); if (rr.status === 429) { got429 = true; break; } }
  ok(got429, 'брутфорс PIN: экспоненциальный rate-limit даёт 429');
} finally { srv.kill('SIGTERM'); await sleep(400); try { srv.kill('SIGKILL'); } catch (e) {} }

/* 14. удалённый (не-loopback) легаси-вход мигрированной учётки отклонён; CR работает */
let ip = null;
for (const [, addrs] of Object.entries(networkInterfaces())) for (const a of addrs || []) if (a.family === 'IPv4' && !a.internal) ip = a.address;
if (!ip) { console.log('  · SKIP: нет не-loopback IPv4 — удалённый legacy-тест пропущен'); }
else {
  const PORT2 = 18891;
  const env2 = { ...env, PT_PORT: String(PORT2), PT_HOST: '0.0.0.0' };
  const srv2 = spawn(process.execPath, ['server/sync-server.mjs'], { cwd: ROOT, env: env2, stdio: ['ignore', 'pipe', 'pipe'] });
  srv2.stdout.on('data', () => {}); srv2.stderr.on('data', () => {});
  let up2 = false; for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT2}/health`)).ok) { up2 = true; break; } } catch (e) {} await sleep(150); }
  ok(up2, 'второй сервер на 0.0.0.0 поднялся');
  try {
    const c6 = wsClient(`ws://${ip}:${PORT2}`); await c6.open; await c6.next('authChallenge');
    c6.send({ type: 'login', login: 'alice', pinHash: s2('alice123') });
    const f6 = await c6.next('authfail');
    ok(/challenge-response/.test(f6.text || ''), 'удалённый легаси-вход мигрированной учётки отклонён (pass-the-hash закрыт)');
    const ch6 = await c6.next('authChallenge');
    await sleep(1200);   /* rate-limit после отклонённой легаси-попытки */
    c6.send({ type: 'login', login: 'alice', cr: 1, resp: crResp(ch6.nonce, 'alice123') });
    const a6 = await c6.next('auth');
    ok(!!a6.token, 'удалённый CR-вход успешен (http-контекст ЛВС)');
    c6.w.close();
  } finally { srv2.kill('SIGTERM'); await sleep(300); try { srv2.kill('SIGKILL'); } catch (e) {} }
}

/* 15. истёкший challenge */
{
  const PORT3 = 18892;
  const env3 = { ...env, PT_PORT: String(PORT3), PT_CR_TTL_S: '1' };
  const srv3 = spawn(process.execPath, ['server/sync-server.mjs'], { cwd: ROOT, env: env3, stdio: ['ignore', 'pipe', 'pipe'] });
  srv3.stdout.on('data', () => {}); srv3.stderr.on('data', () => {});
  let up3 = false; for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT3}/health`)).ok) { up3 = true; break; } } catch (e) {} await sleep(150); }
  try {
    const c7 = wsClient(`ws://127.0.0.1:${PORT3}`); await c7.open;
    const ch7 = await c7.next('authChallenge');
    await sleep(1200);
    c7.send({ type: 'login', login: 'alice', cr: 1, resp: crResp(ch7.nonce, 'alice123') });
    const f7 = await c7.next('authfail');
    ok(/истёк/.test(f7.text || ''), 'истёкший challenge отклонён (TTL)');
    c7.w.close();
  } finally { srv3.kill('SIGTERM'); await sleep(300); try { srv3.kill('SIGKILL'); } catch (e) {} }
}

/* 16. SEC-01: ограничение N и формата в s3Verify (DoS-защита при модификации users.json) */
{
  const PORT4 = 18893;
  const dir4 = mkdtempSync(path.join(tmpdir(), 'wfm-kdf-sec-'));
  const uf4 = path.join(dir4, 'users.json');
  const salt = 'a'.repeat(32), ref = 'b'.repeat(64);
  writeFileSync(uf4, JSON.stringify({ users: [
    { login: 'dave', pinHash: `s3$1073741824$${salt}$${ref}`, role: 'editor', emp: null, allow: [], deny: [], modsOff: [], blocked: false },
    { login: 'erin', pinHash: `s3$1000$${salt}$${ref}`, role: 'editor', emp: null, allow: [], deny: [], modsOff: [], blocked: false },
    { login: 'frank', pinHash: `s3$16384$${'c'.repeat(31)}$$ref`, role: 'editor', emp: null, allow: [], deny: [], modsOff: [], blocked: false },
  ] }));
  const env4 = { ...env, PT_PORT: String(PORT4), PT_USERS_FILE: uf4,
    PT_CANON: path.join(dir4, 'canon.json'), PT_HIST_DIR: path.join(dir4, 'hist'), PT_AUDIT: path.join(dir4, 'a.jsonl'),
    PT_SIG_FILE: path.join(dir4, 's.json'), PT_CHAT_FILE: path.join(dir4, 'c.json'), PT_XCHG_FILE: path.join(dir4, 'x.json'),
    PT_MAP_FILE: path.join(dir4, 'm.json'), PT_BRIG_FILE: path.join(dir4, 'b.json'), PT_BUDGET_FILE: path.join(dir4, 'bu.json'),
    PT_BACKUP_DIR: path.join(dir4, 'bk') };
  const srv4 = spawn(process.execPath, ['server/sync-server.mjs'], { cwd: ROOT, env: env4, stdio: ['ignore', 'pipe', 'pipe'] });
  srv4.stdout.on('data', () => {}); srv4.stderr.on('data', () => {});
  let up4 = false; for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT4}/health`)).ok) { up4 = true; break; } } catch (e) {} await sleep(150); }
  const rest4 = async login => { const t0 = Date.now(); const r = await fetch(`http://127.0.0.1:${PORT4}/api/v1/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, pin: 'whatever1' }) }); return { status: r.status, ms: Date.now() - t0 }; };
  try {
    ok(up4, 'SEC-01: сервер поднялся');
    const d = await rest4('dave');
    ok(d.status === 401 && d.ms < 2000, `SEC-01: N=2^30 отклоняется без тяжёлого scrypt (401 за ${d.ms} мс)`);
    const e = await rest4('erin');
    ok(e.status === 401 && e.ms < 2000, `SEC-01: недопустимый N=1000 (не степень двойки) отклонён (401 за ${e.ms} мс)`);
    const f = await rest4('frank');
    ok(f.status === 401 && f.ms < 2000, `SEC-01: соль неверной длины отклонена (401 за ${f.ms} мс)`);
  } finally { srv4.kill('SIGTERM'); await sleep(300); try { srv4.kill('SIGKILL'); } catch (e) {} }
}

console.log(`===== auth-kdf: ${fail ? 'FAIL' : 'PASS'} ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
