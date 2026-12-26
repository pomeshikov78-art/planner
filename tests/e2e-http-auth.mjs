/* WFM · e2e-http-auth — R-04/CLI-01: PIN-аутентификация по http:// с не-loopback адреса ЛВС
   в реальном Chromium (не-secure контекст, crypto.subtle недоступен).
   Запуск: node tests/e2e-http-auth.mjs  (требует chromium playwright-core) */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir, networkInterfaces } from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { chromium } from 'playwright-core';

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hashPin = pin => 's2$' + createHash('sha256').update('planTabel$' + pin).digest('hex');

let ip = null;
for (const [, addrs] of Object.entries(networkInterfaces())) for (const a of addrs || []) if (a.family === 'IPv4' && !a.internal) ip = a.address;
if (!ip) { console.log('===== e2e-http-auth: SKIP (нет не-loopback IPv4) ====='); process.exit(0); }

const PORT = 18833, BASE = `http://${ip}:${PORT}`;
const dir = mkdtempSync(path.join(tmpdir(), 'wfm-e2e-'));
const uf = path.join(dir, 'users.json');
writeFileSync(uf, JSON.stringify({ users: [{ login: 'editor', pinHash: hashPin('editor123'), role: 'editor', emp: 'e0', allow: [], deny: [], modsOff: [], blocked: false }] }));
const env = { ...process.env, PT_PORT: String(PORT), PT_HOST: '0.0.0.0', PT_USERS_FILE: uf,
  PT_CANON: path.join(dir, 'canon.json'), PT_HIST_DIR: path.join(dir, 'hist'), PT_AUDIT: path.join(dir, 'a.jsonl'),
  PT_SIG_FILE: path.join(dir, 's.json'), PT_CHAT_FILE: path.join(dir, 'c.json'), PT_XCHG_FILE: path.join(dir, 'x.json'),
  PT_MAP_FILE: path.join(dir, 'm.json'), PT_BRIG_FILE: path.join(dir, 'b.json'), PT_BUDGET_FILE: path.join(dir, 'bu.json'),
  PT_BACKUP_DIR: path.join(dir, 'bk'), PT_FILE: path.resolve('План-табель-WFM-3.66.html') };
const srv = spawn(process.execPath, ['server/sync-server.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', () => {}); srv.stderr.on('data', () => {});
let up = false; for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/health`)).ok) { up = true; break; } } catch (e) {} await sleep(150); }
ok(up, 'сервер с аутентификацией поднялся на ' + BASE);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await sleep(1500);

const ctx = await page.evaluate(() => ({
  protocol: location.protocol,
  subtle: !!(window.crypto && window.crypto.subtle),
  hashPinType: typeof window.hashPin,
}));
ok(ctx.protocol === 'http:' && !ctx.subtle, 'http не-loopback → не-secure контекст, crypto.subtle недоступен');
ok(ctx.hashPinType === 'function', 'hashPin доступен в странице');

const h = await page.evaluate(async () => await window.hashPin('editor123'));
ok(h === hashPin('editor123'), 'в реальном браузере по http hashPin = корректный s2$ (R-04)');

/* реальный WS-вход с вычисленным в браузере хэшем */
const authRes = await page.evaluate(async (pinHash) => {
  return await new Promise((resolve) => {
    const w = new WebSocket(`ws://${location.host}`);
    const t = setTimeout(() => resolve({ timeout: true }), 6000);
    w.onopen = () => w.send(JSON.stringify({ type: 'login', login: 'editor', pinHash }));
    w.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } if (m.type === 'auth' || m.type === 'authfail') { clearTimeout(t); resolve(m); w.close(); } };
    w.onerror = () => { clearTimeout(t); resolve({ error: true }); };
  });
}, h);
ok(authRes.type === 'auth' && authRes.login === 'editor', 'WS-вход с верным PIN по http успешен (R-04/CLI-01 исправлен)');

const badRes = await page.evaluate(async () => {
  const bad = await window.hashPin('wrong-pin');
  return await new Promise((resolve) => {
    const w = new WebSocket(`ws://${location.host}`);
    const t = setTimeout(() => resolve({ timeout: true }), 6000);
    w.onopen = () => w.send(JSON.stringify({ type: 'login', login: 'editor', pinHash: bad }));
    w.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } if (m.type === 'auth' || m.type === 'authfail') { clearTimeout(t); resolve(m); w.close(); } };
    w.onerror = () => { clearTimeout(t); resolve({ error: true }); };
  });
});
ok(badRes.type === 'authfail', 'неверный PIN по http отклонён');

await browser.close();
srv.kill('SIGTERM'); await sleep(300);
console.log(`\n===== e2e-http-auth: PASS ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
