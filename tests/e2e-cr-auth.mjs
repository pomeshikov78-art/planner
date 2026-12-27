/* WFM · e2e-cr-auth — Wave 1 P0 (NEW-02): вход через UI приложения
   в реальном Chromium по http:// с не-loopback адреса ЛВС (JS SHA-256 фолбэк)
   против hardened сервера s3$-only (без бессольного crv и authChallenge).
   Запуск: HOME=/tmp node tests/e2e-cr-auth.mjs */
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir, networkInterfaces } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

let ip = null;
for (const [, addrs] of Object.entries(networkInterfaces())) for (const a of addrs || []) if (a.family === 'IPv4' && !a.internal) ip = a.address;
if (!ip) { console.log('===== e2e-cr-auth: SKIP (нет не-loopback IPv4) ====='); process.exit(0); }

const PORT = 18899, BASE = `http://${ip}:${PORT}`;
const dir = mkdtempSync(path.join(tmpdir(), 'wfm-cr-e2e-'));
const uf = path.join(dir, 'users.json');
execFileSync(process.execPath, ['server/make-user.mjs', 'editor', '--stdin', 'editor', uf, 'e0'],
  { cwd: ROOT, input: 'editor123\n', stdio: ['pipe', 'pipe', 'pipe'] });
const auditFile = path.join(dir, 'a.jsonl');
const env = { ...process.env, PT_PORT: String(PORT), PT_HOST: '0.0.0.0', PT_USERS_FILE: uf,
  PT_CANON: path.join(dir, 'canon.json'), PT_HIST_DIR: path.join(dir, 'hist'), PT_AUDIT: auditFile,
  PT_SIG_FILE: path.join(dir, 's.json'), PT_CHAT_FILE: path.join(dir, 'c.json'), PT_XCHG_FILE: path.join(dir, 'x.json'),
  PT_MAP_FILE: path.join(dir, 'm.json'), PT_BRIG_FILE: path.join(dir, 'b.json'), PT_BUDGET_FILE: path.join(dir, 'bu.json'),
  PT_BACKUP_DIR: path.join(dir, 'bk'), PT_FILE: path.join(ROOT, 'План-табель-WFM-3.69.html') };
const srv = spawn(process.execPath, ['server/sync-server.mjs'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', () => {}); srv.stderr.on('data', () => {});
let up = false; for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/health`)).ok) { up = true; break; } } catch (e) {} await sleep(150); }
ok(up, 'сервер с s3$-учёткой поднялся на ' + BASE);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await sleep(2500);
const ctx = await page.evaluate(() => ({ subtle: !!(window.crypto && window.crypto.subtle), wsConnect: typeof window.wsConnect }));
ok(!ctx.subtle, 'http не-loopback → crypto.subtle недоступен (s2$ считается JS-фолбэком)');
ok(ctx.wsConnect === 'function', 'wsConnect доступен в странице');

/* вход через UI против s3$-only сервера (без authChallenge/crv) */
await page.evaluate((u) => window.wsConnect(u), `ws://${ip}:${PORT}`);
let hasOv = false;
for (let i = 0; i < 60; i++) { hasOv = await page.evaluate(() => !!document.getElementById('wsLogin')); if (hasOv) break; await sleep(250); }
ok(hasOv, 'оверлей входа показан (state authRequired)');
await page.fill('#wsLog', 'editor');
await page.fill('#wsPin', 'editor123');
await page.click('#wsLogGo');
let authed = false;
for (let i = 0; i < 60; i++) { authed = await page.evaluate(() => !!(window.__ptServerAuth && window.__ptServerAuth.login === 'editor')); if (authed) break; await sleep(250); }
ok(authed, 'вход через UI успешен: __ptServerAuth=editor (s3$-only, без crv)');
ok(await page.evaluate(() => !document.getElementById('wsLogin')), 'оверлей входа закрыт после успеха');
await sleep(400);
const audit = readFileSync(auditFile, 'utf8').trim().split('\n').map(l => { try { return JSON.parse(l); } catch (e) { return {}; } });
ok(audit.some(r => r.ev === 'auth-ok' && (r.method === 's2-to-s3' || r.method === 'pin-s3')), 'серверный аудит: auth-ok против s3$ (без небезопасного crv)');
ok(audit.some(r => r.ev === 'pin-migrate') === false, 's3$-учётка не требует миграции');

/* негатив: неверный PIN через UI */
await page.evaluate(() => { window.wsDisconnect(); sessionStorage.removeItem('pt.wsToken'); sessionStorage.removeItem('pt.wsLogin'); window.__ptServerAuth = null; });
await sleep(400);
await page.evaluate((u) => window.wsConnect(u), `ws://${ip}:${PORT}`);
let hasOv2 = false;
for (let i = 0; i < 60; i++) { hasOv2 = await page.evaluate(() => !!document.getElementById('wsLogin')); if (hasOv2) break; await sleep(250); }
ok(hasOv2, 'повторное подключение без токена: оверлей снова показан');
await page.fill('#wsLog', 'editor');
await page.fill('#wsPin', 'wrong-pin');
await page.click('#wsLogGo');
let rejected = false;
for (let i = 0; i < 40; i++) { rejected = await page.evaluate(() => { const e = document.getElementById('wsLogErr'); return !!(e && e.textContent && /Неверная|Слишком/i.test(e.textContent)) && !!document.getElementById('wsLogin'); }); if (rejected) break; await sleep(250); }
ok(rejected, 'неверный PIN через UI отклонён, оверлей остался с ошибкой');
ok(errors.length === 0, 'нет pageerror за прогон' + (errors.length ? ': ' + errors.slice(0, 2).join(' | ') : ''));

await browser.close();
srv.kill('SIGTERM'); await sleep(300);
console.log(`\n===== e2e-cr-auth: ${fail ? 'FAIL' : 'PASS'} ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
