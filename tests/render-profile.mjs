#!/usr/bin/env node
/* tests/render-profile.mjs — R-18: базовое измерение времени рендера (nightly, не в ci-all).
   Реальный Chromium: загрузка 3.66, синтетический штат N сотрудников × месяц, замер refreshAll/renderPlanTable.
   Запуск: HOME=/tmp node tests/render-profile.mjs   (PT_RENDER_N="100,300,500" по умолчанию) */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PORT = 18835, BASE = `http://127.0.0.1:${PORT}`;
const NS = (process.env.PT_RENDER_N || '100,300,500').split(',').map(x => +x.trim()).filter(Boolean);
const dir = mkdtempSync(path.join(tmpdir(), 'wfm-render-'));
const env = { ...process.env, PT_PORT: String(PORT), PT_HOST: '127.0.0.1',
  PT_CANON: path.join(dir, 'canon.json'), PT_HIST_DIR: path.join(dir, 'hist'), PT_AUDIT: path.join(dir, 'a.jsonl'),
  PT_SIG_FILE: path.join(dir, 's.json'), PT_CHAT_FILE: path.join(dir, 'c.json'), PT_XCHG_FILE: path.join(dir, 'x.json'),
  PT_MAP_FILE: path.join(dir, 'm.json'), PT_BRIG_FILE: path.join(dir, 'b.json'), PT_BUDGET_FILE: path.join(dir, 'bu.json'),
  PT_BACKUP_DIR: path.join(dir, 'bk'), PT_FILE: path.resolve('План-табель-WFM-3.66.html') };
const srv = spawn(process.execPath, ['server/sync-server.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', () => {}); srv.stderr.on('data', () => {});
let up = false; for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/health')).ok) { up = true; break; } } catch (e) {} await sleep(150); }
ok(up, 'сервер с 3.66 поднялся');

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await sleep(2000);
ok(await page.evaluate(() => typeof refreshAll === 'function' && typeof seedState === 'function'), 'приложение загружено, refreshAll/seedState доступны');

const results = [];
for (const N of NS) {
  const r = await page.evaluate((N) => {
    try {
      const st = seedState();
      st.departments = [{ id: 'd0', name: 'Отдел', minDuty: 1 }];
      st.employees = [];
      const mk = cur.y + '-' + String(cur.m).padStart(2, '0');
      st.plan = { [mk]: {} }; st.fact = {};
      for (let i = 0; i < N; i++) {
        st.employees.push({ id: 'e' + i, name: 'Сотрудник ' + i, deptId: 'd0', tab: '10' + i });
        const row = {}; for (let d = 1; d <= 28; d++) row[d] = 'Я';
        st.plan[mk]['e' + i] = row;
      }
      state = st;
      const t0 = performance.now(); refreshAll(); const t1 = performance.now();
      const t2 = performance.now(); renderPlanTable(); const t3 = performance.now();
      return { ok: true, n: N, refreshMs: Math.round(t1 - t0), planMs: Math.round(t3 - t2), perf: perfReport() };
    } catch (e) { return { ok: false, n: N, err: String(e && e.message || e) }; }
  }, N);
  results.push(r);
  if (r.ok) {
    console.log(`  · N=${r.n}: refreshAll=${r.refreshMs}ms renderPlanTable=${r.planMs}ms (spanCount=${r.perf.spanCount})`);
    ok(r.refreshMs < 8000, `N=${r.n}: refreshAll < 8000 мс (мягкий порог)`);
  } else {
    ok(false, `N=${r.n}: рендер без ошибок (${r.err})`);
  }
}
const boot = await page.evaluate(() => perfReport().marks);
console.log('  · boot marks:', JSON.stringify(boot));
await browser.close();
srv.kill('SIGTERM'); await sleep(300);
console.log(`\n===== render-profile: PASS ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
