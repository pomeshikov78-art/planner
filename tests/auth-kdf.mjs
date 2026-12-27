/* WFM · auth-kdf — Wave 1 P0 (NEW-02/NEW-03) + R-07: salted-KDF s3$ без бессольного crv.
   Проверяет: make-user пишет ТОЛЬКО s3$ (без crv, права 0600, PIN >= 6),
   CR-вход (pass-the-hash через crv) отклонён, legacy s2$+crv автоматически
   мигрирует в s3$ с удалением crv, неверный PIN → 401/429, rate-limit за
   доверенным прокси разделён по X-Forwarded-For.
   Запуск: node tests/auth-kdf.mjs */
import './integ-env.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

/* короткий PIN (< 6) должен отклоняться */
let shortRejected = false;
try {
  execFileSync(process.execPath, ['server/make-user.mjs', 'shortu', '1234', 'viewer', uf], { cwd: ROOT, stdio: 'pipe' });
} catch (e) { shortRejected = true; }
ok(shortRejected, 'make-user: PIN короче 6 символов отклонён');

/* alice создаётся через --stdin (без PIN в argv) */
execFileSync(process.execPath, ['server/make-user.mjs', 'alice', '--stdin', 'admin', uf],
  { cwd: ROOT, input: 'alice123\n', stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PT_SCRYPT_N: '1024' } });
const ufMode = statSync(uf).mode & 0o777;
ok((ufMode & 0o077) === 0, 'make-user: users.json без прав для группы/прочих (0600)');

const seeded = JSON.parse(readFileSync(uf, 'utf8'));
seeded.users.push({ login: 'bob', pinHash: s2('bob12345'), crv: sha256('wfm-cr$' + s2('bob12345')), role: 'editor', emp: null, allow: [], deny: [], modsOff: [], blocked: false });
seeded.users.push({ login: 'carol', pinHash: s2('carol123'), role: 'viewer', emp: null, allow: [], deny: [], modsOff: [], blocked: false });
writeFileSync(uf, JSON.stringify(seeded), { mode: 0o600 });

const PORT = 18890;
const env = { ...process.env, PT_PORT: String(PORT), PT_HOST: '127.0.0.1', PT_USERS_FILE: uf, PT_SCRYPT_N: '1024',
  PT_TRUSTED_PROXY_IPS: '127.0.0.1',
  PT_CANON: path.join(dir, 'canon.json'), PT_HIST_DIR: path.join(dir, 'hist'), PT_AUDIT: path.join(dir, 'a.jsonl'),
  PT_SIG_FILE: path.join(dir, 's.json'), PT_CHAT_FILE: path.join(dir, 'c.json'), PT_XCHG_FILE: path.join(dir, 'x.json'),
  PT_MAP_FILE: path.join(dir, 'm.json'), PT_BRIG_FILE: path.join(dir, 'b.json'), PT_BUDGET_FILE: path.join(dir, 'bu.json'),
  PT_BACKUP_DIR: path.join(dir, 'bk') };
const srv = spawn(process.execPath, ['server/sync-server.mjs'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', () => {}); srv.stderr.on('data', d => process.stderr.write('[srv] ' + d));
const BASE = `http://127.0.0.1:${PORT}`;
let up = false; for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/health')).ok) { up = true; break; } } catch (e) {} await sleep(150); }
ok(up, 'сервер поднялся (s3$-only контур)');

const rest = async (p, body, hdr = {}) => {
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', ...hdr }, body: JSON.stringify(body) });
  return { status: r.status, j: await r.json().catch(() => ({})) };
};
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
  return { w, next, open, send: m => w.send(JSON.stringify(m)), queue: q };
}

try {
  /* 1. make-user: только s3$, без бессольного crv */
  const u0 = JSON.parse(readFileSync(uf, 'utf8')).users;
  const alice0 = u0.find(x => x.login === 'alice');
  ok(alice0.pinHash.startsWith('s3$1024$') && alice0.pinHash.split('$').length === 4, 'make-user: pinHash формата s3$N$salt$scrypt');
  ok(!('crv' in alice0), 'make-user: бессольное поле crv отсутствует (NEW-02 закрыт)');

  /* 2. REST-вход alice */
  const lr = await rest('/api/v1/login', { login: 'alice', pin: 'alice123' }, { 'x-forwarded-for': '203.0.113.1' });
  ok(lr.status === 200 && !!lr.j.token, 'REST: вход alice против s3$ успешен');
  const lw = await rest('/api/v1/login', { login: 'alice', pin: 'wrong-pin' }, { 'x-forwarded-for': '203.0.113.2' });
  ok(lw.status === 401, 'REST: неверный PIN отклонён (401)');
  const lrl = await rest('/api/v1/login', { login: 'alice', pin: 'wrong-pin2' }, { 'x-forwarded-for': '203.0.113.2' });
  ok(lrl.status === 429, 'REST: повторный неверный PIN с того же XFF → 429');
  const lokOther = await rest('/api/v1/login', { login: 'alice', pin: 'alice123' }, { 'x-forwarded-for': '203.0.113.3' });
  ok(lokOther.status === 200, 'REST: другой клиент за доверенным прокси НЕ заблокирован (NEW-03)');

  /* 3. WS: нет authChallenge; CR-вход (crv) отклонён */
  const c1 = wsClient(); await c1.open;
  await sleep(250);
  ok(!c1.queue.some(m => m.type === 'authChallenge'), 'WS: authChallenge больше не отправляется');
  c1.send({ type: 'login', login: 'bob', cr: 1, resp: sha256('deadbeef:' + sha256('wfm-cr$' + s2('bob12345'))) });
  const crFail = await c1.next('authfail');
  ok(crFail.type === 'authfail', 'WS: попытка CR-входа через crv отклонена (NEW-02)');
  c1.w.close();

  /* 4. Автомиграция bob (s2$+crv → s3$ без crv) и carol (s2$ → s3$) */
  const rBob = await rest('/api/v1/login', { login: 'bob', pin: 'bob12345' });
  ok(rBob.status === 200 && !!rBob.j.token, 'bob (legacy s2$+crv): вход через REST успешен');
  const c2 = wsClient(); await c2.open;
  c2.send({ type: 'login', login: 'carol', pinHash: s2('carol123') });
  const aCarol = await c2.next('auth');
  ok(!!aCarol.token && aCarol.login === 'carol', 'carol (legacy s2$): WS-вход успешен');
  c2.w.close();

  const u1 = JSON.parse(readFileSync(uf, 'utf8')).users;
  const bob1 = u1.find(x => x.login === 'bob');
  const carol1 = u1.find(x => x.login === 'carol');
  ok(bob1.pinHash.startsWith('s3$1024$') && !('crv' in bob1), 'bob: мигрирован в s3$ и crv удалён из users.json');
  ok(carol1.pinHash.startsWith('s3$1024$') && !('crv' in carol1), 'carol: мигрирована в s3$ без crv');

  /* 5. После миграции ни в одном user-объекте нет s2$ или crv */
  ok(u1.every(u => u.pinHash.startsWith('s3$') && !('crv' in u)), 'users.json: только salted scrypt s3$, ни одного crv/s2$');

  /* 6. Unauth WS не получает broadcast */
  const unauth = wsClient(); await unauth.open;
  const rPush = await rest('/api/v1/push', { base: 0, force: true, state: { org: 'SECRET', employees: [{ id: 'e1', name: 'Секрет' }] } }, { authorization: 'Bearer ' + lr.j.token });
  ok(rPush.status === 200, 'admin push успешен');
  await sleep(300);
  ok(unauth.queue.length === 0, 'unauth WS не получил broadcast update (NEW-01 закрыт)');
  unauth.w.close();
} finally {
  srv.kill('SIGTERM');
  await sleep(250);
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

console.log(`\n===== auth-kdf: ${fail ? 'FAIL' : 'PASS'} ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
