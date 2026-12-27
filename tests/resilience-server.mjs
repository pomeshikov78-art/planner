/* WFM · resilience-server — проверки хранения/восстановления/устойчивости (R-03, SRV-04/22).
   Запуск: node tests/resilience-server.mjs  (изолированное состояние во временном каталоге) */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };
const section = t => console.log('\n== ' + t + ' ==');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PORT = 18832, BASE = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(path.join(tmpdir(), 'wfm-res-'));
const canonFile = path.join(dir, 'canon.json'), histDir = path.join(dir, 'hist');

function env() {
  return { ...process.env, PT_PORT: String(PORT), PT_HOST: '127.0.0.1',
    PT_CANON: canonFile, PT_HIST_DIR: histDir, PT_AUDIT: path.join(dir, 'a.jsonl'),
    PT_SIG_FILE: path.join(dir, 's.json'), PT_CHAT_FILE: path.join(dir, 'c.json'),
    PT_XCHG_FILE: path.join(dir, 'x.json'), PT_MAP_FILE: path.join(dir, 'm.json'),
    PT_BRIG_FILE: path.join(dir, 'b.json'), PT_BUDGET_FILE: path.join(dir, 'bu.json'),
    PT_BACKUP_DIR: path.join(dir, 'bk'), PT_FILE: path.resolve('План-табель-WFM-3.69.html') };
}
function start() { const p = spawn(process.execPath, ['server/sync-server.mjs'], { env: env(), stdio: ['ignore', 'pipe', 'pipe'] }); p.stdout.on('data', () => {}); p.stderr.on('data', () => {}); return p; }
async function wait() { for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/health')).ok) return true; } catch (e) {} await sleep(150); } return false; }
async function req(method, p, body) { const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json' }, body: body == null ? undefined : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {} return { status: r.status, j }; }
function mkState(n = 3) { const employees = []; for (let i = 0; i < n; i++) employees.push({ id: 'e' + i, name: 'С' + i, deptId: 'd0', tab: '10' + i }); return { version: 2, org: 'res', employees, departments: [{ id: 'd0', name: 'О', minDuty: 1 }], reasons: [{ code: 'Я', name: 'Явка', cat: 'work', coeff: 1 }], plan: { '2026-12': {} }, fact: {}, settings: {}, locks: {} }; }
const counter = async () => (await req('GET', '/api/v1/canon')).j.counter;

let srv = start();
ok(await wait(), 'сервер поднялся');
section('R-03: атомарная запись и история');
for (let i = 0; i < 5; i++) await req('POST', '/api/v1/push', { state: mkState(), force: true, by: 't' + i });
ok(await counter() === 5, 'после 5 публикаций counter=5');
ok(existsSync(canonFile), 'канон-файл существует');
ok(existsSync(canonFile + '.sha256'), 'контрольная сумма записана рядом');
const histFiles = readdirSync(histDir).filter(f => f.endsWith('.json'));
ok(histFiles.length >= 5, 'история содержит ≥5 записей (' + histFiles.length + ')');
/* файл канона валиден (не «рваный») */
let canonValid = false; try { const o = JSON.parse(readFileSync(canonFile, 'utf8')); canonValid = o.counter === 5 && !!o.gz; } catch (e) {}
ok(canonValid, 'канон-файл — валидный JSON с counter=5');

section('R-03/SRV-04: восстановление из истории при повреждении');
srv.kill('SIGKILL'); await sleep(300);
writeFileSync(canonFile, '{"counter":999,"gz":"ОБРЕЗАНО');   /* повреждённый канон */
srv = start(); ok(await wait(), 'сервер перезапустился с повреждённым каноном');
const cAfter = await counter();
ok(cAfter > 0 && cAfter !== 999, 'канон восстановлен из истории (counter=' + cAfter + ', не 999 и не 0)');
const auditTxt = readFileSync(path.join(dir, 'a.jsonl'), 'utf8');
ok(/canon-recover|canon-corrupt/.test(auditTxt), 'в аудите зафиксировано повреждение/восстановление');

section('R-03: контроль суммы — несовпадение вызывает восстановление');
srv.kill('SIGKILL'); await sleep(300);
writeFileSync(canonFile + '.sha256', 'deadbeef');   /* поддельная сумма */
srv = start(); ok(await wait(), 'перезапуск с несовпадающей суммой');
ok(await counter() > 0, 'при несовпадении суммы канон восстановлен (counter>0)');

section('R-03/SRV-22: graceful shutdown сохраняет канон');
await req('POST', '/api/v1/push', { state: mkState(), force: true, by: 'final' });
const cFinal = await counter();
srv.kill('SIGTERM'); await sleep(600);
let stopped = false; try { await fetch(BASE + '/health'); } catch (e) { stopped = true; }
ok(stopped, 'после SIGTERM сервер остановился (graceful)');
let persisted = 0; try { persisted = JSON.parse(readFileSync(canonFile, 'utf8')).counter; } catch (e) {}
ok(persisted === cFinal, 'после SIGTERM канон сохранён (counter=' + persisted + ')');

section('R-03: конкурентные публикации не оставляют битый файл');
srv = start(); ok(await wait(), 'перезапуск для конкурентного теста');
await Promise.all(Array.from({ length: 8 }, (_, i) => req('POST', '/api/v1/push', { state: mkState(), force: true, by: 'c' + i })));
await sleep(400);
let okFile = false; try { const o = JSON.parse(readFileSync(canonFile, 'utf8')); okFile = typeof o.counter === 'number' && !!o.gz; } catch (e) {}
ok(okFile, 'после 8 конкурентных публикаций файл валиден');
srv.kill('SIGTERM'); await sleep(300);

console.log(`\n===== resilience-server: PASS ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
