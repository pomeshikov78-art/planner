#!/usr/bin/env node
/* tests/load-clients.mjs — R-12/R-18: измерение рассылки и базовая нагрузка (nightly, не в ci-all).
   PT_LOAD_N (по умолчанию 50) WS-клиентов, PT_LOAD_BATCHES (20) REST-операций.
   Проверяет полноту доставки update всем клиентам (без потерь) и меряет задержку fan-out (p50/p95).
   Запуск: HOME=/tmp node tests/load-clients.mjs */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { WebSocket } from 'ws';

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };
const section = t => console.log('\n== ' + t + ' ==');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hashPin = pin => 's2$' + createHash('sha256').update('planTabel$' + pin).digest('hex');
const PORT = +(process.env.PT_LOAD_PORT || 18834);
const N = +(process.env.PT_LOAD_N || 50);
const BATCHES = +(process.env.PT_LOAD_BATCHES || 20);
const BASE = 'http://127.0.0.1:' + PORT;
const dir = mkdtempSync(path.join(tmpdir(), 'wfm-load-'));
const usersFile = path.join(dir, 'users.json');
writeFileSync(usersFile, JSON.stringify({ users: [{ login: 'admin', pinHash: hashPin('admin123'), role: 'admin', emp: null, allow: [], deny: [], modsOff: [], blocked: false }] }));
const env = { ...process.env, PT_PORT: String(PORT), PT_HOST: '127.0.0.1', PT_USERS_FILE: usersFile,
  PT_CANON: path.join(dir, 'canon.json'), PT_HIST_DIR: path.join(dir, 'hist'), PT_AUDIT: path.join(dir, 'audit.jsonl'),
  PT_SIG_FILE: path.join(dir, 'sigs.json'), PT_CHAT_FILE: path.join(dir, 'chat.json'), PT_XCHG_FILE: path.join(dir, 'xchg.json'),
  PT_MAP_FILE: path.join(dir, 'map.json'), PT_BRIG_FILE: path.join(dir, 'brig.json'), PT_BUDGET_FILE: path.join(dir, 'budg.json'),
  PT_BACKUP_DIR: path.join(dir, 'backups'), PT_FILE: path.resolve('План-табель-WFM-3.66.html') };
const srv = spawn(process.execPath, ['server/sync-server.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let serr=''; srv.stdout.on('data', () => {}); srv.stderr.on('data', d => serr += d);
async function waitPort() { for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/health')).ok) return true; } catch (e) {} await sleep(150); } return false; }
async function req(method, p, body, headers = {}) { const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body == null ? undefined : JSON.stringify(body) }); const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (e) {} return { status: r.status, j }; }
const ws = () => new WebSocket('ws://127.0.0.1:' + PORT);
const wsOpen = w => new Promise((res, rej) => { w.on('open', res); w.on('error', rej); });
const send = (w, m) => w.send(JSON.stringify(m));
function wsMsg(w, pred, timeout = 8000) { return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('ws timeout')), timeout); const h = d => { let m; try { m = JSON.parse(d.toString()); } catch (e) { return; } if (pred(m)) { clearTimeout(t); w.off('message', h); res(m); } }; w.on('message', h); }); }
function mkState() { const employees = []; for (let i = 0; i < 3; i++) employees.push({ id: 'e' + i, name: 'Сотрудник ' + i, deptId: 'd0', tab: '10' + i }); return { version: 2, org: 'load', employees, departments: [{ id: 'd0', name: 'Отдел', minDuty: 1 }], reasons: [{ code: 'Я', name: 'Явка', cat: 'work', coeff: 1 }], plan: { '2026-12': {} }, fact: {}, settings: { hoursWeek: 40, hoursDay: 8 }, locks: {} }; }

if(!(await waitPort())){console.error('SERVER FAILED TO START:\n'+serr.slice(-2000));process.exit(2)}
const tok = (await req('POST', '/api/v1/login', { login: 'admin', pin: 'admin123' })).j.token;
const AH = { Authorization: 'Bearer ' + tok };
await req('POST', '/api/v1/push', { state: mkState(), force: true, by: 'admin' }, AH);

section(`подключение ${N} WS-клиентов`);
const clients = [];
for (let i = 0; i < N; i++) { const w = ws(); await wsOpen(w); send(w, { type: 'hello', token: tok, by: 'admin' }); await wsMsg(w, m => m.type === 'state'); clients.push(w); }
ok(clients.length === N, `подключено ${N} клиентов`);

section(`${BATCHES} REST-операций: полнота доставки и задержка fan-out`);
const latencies = []; let lost = 0;
for (let b = 0; b < BATCHES; b++) {
  const t0 = Date.now(); const got = new Array(N).fill(0);
  const handlers = clients.map((w, i) => { const h = d => { let m; try { m = JSON.parse(d.toString()); } catch (e) { return; } if (m.type === 'update' && !got[i]) got[i] = Date.now() - t0; }; w.on('message', h); return h; });
  await req('POST', '/api/v1/ops', { cid: 'load' + b, ops: [{ k: 'plan', y: 2026, m: 12, eid: 'e' + (b % 3), d: (b % 28) + 1, code: 'Я' }] }, AH);
  const deadline = Date.now() + 8000;
  while (got.some(x => !x) && Date.now() < deadline) await sleep(20);
  clients.forEach((w, i) => w.off('message', handlers[i]));
  const delivered = got.filter(x => x).length;
  if (delivered !== N) lost++;
  got.filter(x => x).forEach(x => latencies.push(x));
}
latencies.sort((a, b) => a - b);
const p = q => latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(q * latencies.length))] : 0;
console.log(`  · доставка: ${BATCHES - lost}/${BATCHES} батчей без потерь; fan-out p50=${p(0.5)}ms p95=${p(0.95)}ms max=${latencies[latencies.length - 1] || 0}ms`);
ok(lost === 0, 'все батчи доставлены всем клиентам (без потерь рассылки)');
ok(p(0.95) < 3000, 'p95 задержка fan-out < 3000 мс (мягкий порог)');

clients.forEach(w => { try { w.close(); } catch (e) {} });
srv.kill('SIGTERM'); await sleep(300);
console.log(`\n===== load-clients: PASS ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
