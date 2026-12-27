/* WFM · verify-lan-pack — верификация LAN-комплекта из собранного zip (R-13/R-14).
   Распаковывает dist/WFM-<ver>-LAN-pack.zip во временный каталог, поднимает сервер
   ОТТУДА (изолированное состояние), проверяет: /health, REST-вход, эндпоинты 3.49+
   (/api/v1/brigades), раздачу финальной сборки, OCR-ассеты, runtime-зависимости.
   Запуск: node tests/verify-lan-pack.mjs  (zip собирается автоматически при отсутствии) */
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import JSZip from 'jszip';

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ver = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version.replace(/\.0$/, '');
const zipPath = path.join(ROOT, 'dist', `WFM-${ver}-LAN-pack.zip`);
if (!existsSync(zipPath)) execFileSync(process.execPath, ['tests/build-lan-pack.mjs'], { cwd: ROOT, stdio: 'inherit' });

const dir = mkdtempSync(path.join(tmpdir(), 'wfm-lanpack-'));
const zip = await JSZip.loadAsync(readFileSync(zipPath));
const names = Object.keys(zip.files);
for (const [rel, entry] of Object.entries(zip.files)) {
  if (entry.dir) continue;
  const p = path.join(dir, rel);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, await entry.async('nodebuffer'));
}
ok(names.some(n => n === 'server/sync-server.mjs'), 'zip: server/sync-server.mjs');
ok(names.some(n => n === 'server/hour-key.mjs'), 'zip: server/hour-key.mjs (SRV-25)');
ok(names.some(n => n.startsWith('server/ocr/tessdata/')), 'zip: OCR-модели tessdata');
ok(names.some(n => n.startsWith('node_modules/ws/')), 'zip: runtime ws (npm на цели не нужен)');
ok(names.some(n => n.startsWith('node_modules/tesseract.js/')), 'zip: runtime tesseract.js');
ok(names.includes(`План-табель-WFM-${ver}.html`) && names.includes(`План-табель-WFM-${ver}-offline.html`), `zip: финальные сборки ${ver} (онлайн+офлайн)`);
ok(names.includes('Dockerfile') && names.includes('docker-compose.yml'), 'zip: Docker-контур');
ok(names.includes('README-ЛВС.md'), 'zip: инструкция README-ЛВС.md');
/* сервер пака должен совпадать с текущим деревом */
ok(readFileSync(path.join(dir, 'server/sync-server.mjs'), 'utf8') === readFileSync(path.join(ROOT, 'server/sync-server.mjs'), 'utf8'), 'zip: сервер идентичен текущему дереву');
ok(readFileSync(path.join(dir, 'server/hour-key.mjs'), 'utf8') === readFileSync(path.join(ROOT, 'server/hour-key.mjs'), 'utf8'), 'zip: hour-key.mjs идентичен текущему дереву');

/* распакованный пак в git (развёртывание с сетевого диска без zip) обязан нести актуальное
   серверное окружение: иначе офлайн-установка получает старый systemd-unit и инсталлятор */
const PACK = path.join(ROOT, 'WFM-3.35-LAN-pack');
for (const f of ['sync-server.mjs', 'hour-key.mjs', 'make-user.mjs', 'install-service.sh', 'plan-tabel.service']) {
  const a = path.join(PACK, 'server', f), b = path.join(ROOT, 'server', f);
  ok(existsSync(a) && readFileSync(a, 'utf8') === readFileSync(b, 'utf8'), `пак в дереве: server/${f} синхронизирован с репозиторием`);
}

const PORT = 18877;
const uf = path.join(dir, 'users.json');
writeFileSync(uf, JSON.stringify({ users: [{ login: 'admin', pinHash: '', role: 'admin', emp: null, allow: [], deny: [], modsOff: [], blocked: false }] }));
/* PIN создаётся make-user.mjs из распакованного пака */
execFileSync(process.execPath, ['server/make-user.mjs', 'admin', '123456', 'admin', uf], { cwd: dir, stdio: 'pipe' });
const state = path.join(dir, 'state'); mkdirSync(state, { recursive: true });
const env = { ...process.env, PT_PORT: String(PORT), PT_HOST: '127.0.0.1', PT_USERS_FILE: uf,
  PT_CANON: path.join(state, 'canon.json'), PT_HIST_DIR: path.join(state, 'hist'), PT_AUDIT: path.join(state, 'a.jsonl'),
  PT_SIG_FILE: path.join(state, 's.json'), PT_CHAT_FILE: path.join(state, 'c.json'), PT_XCHG_FILE: path.join(state, 'x.json'),
  PT_MAP_FILE: path.join(state, 'm.json'), PT_BRIG_FILE: path.join(state, 'b.json'), PT_BUDGET_FILE: path.join(state, 'bu.json'),
  PT_BACKUP_DIR: path.join(state, 'bk'), PT_FILE: path.join(dir, `План-табель-WFM-${ver}.html`) };
const srv = spawn(process.execPath, ['server/sync-server.mjs'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
let up = false;
for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/health`)).ok) { up = true; break; } } catch (e) {} await sleep(150); }
ok(up, 'сервер из распакованного пака поднялся (/health)');
try {
  const html = await (await fetch(`http://127.0.0.1:${PORT}/`)).text();
  ok(html.includes(`WFM ${ver}`) || html.includes(ver), 'раздача финальной сборки по HTTP');
  const lr = await fetch(`http://127.0.0.1:${PORT}/api/v1/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'admin', pin: '123456' }) });
  const lj = await lr.json();
  ok(lr.status === 200 && !!lj.token, 'REST-вход (make-user из пака → /api/v1/login)');
  const br = await fetch(`http://127.0.0.1:${PORT}/api/v1/brigades`, { headers: { authorization: 'Bearer ' + lj.token } });
  ok(br.status === 200, 'эндпоинт 3.49+ /api/v1/brigades отвечает 200');
  const ocr = await fetch(`http://127.0.0.1:${PORT}/ocr/tesseract.min.js`);
  ok(ocr.status === 200, 'раздача /ocr/* из ассетов пака');
} finally { srv.kill('SIGTERM'); await sleep(300); try { srv.kill('SIGKILL'); } catch (e) {} }
console.log(`===== verify-lan-pack: ${fail ? 'FAIL' : 'PASS'} ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
