/* WFM · lib-versions — версия-чек библиотек в сборках (R-11/DEP-01/DEP-02, этап 7).
   Проверяет текущую финальную версию (package.json): онлайн-каскад CDN и офлайн-внедрение.
   Политика: SheetJS ≥ 0.20.2 (CVE-2023-30533/22363), pdf.js ≥ 3.11.174 с обязательным
   isEvalSupported:false во всех вызовах getDocument (митигация CVE-2024-4367 до мажора 4.x).
   Запуск: node tests/lib-versions.mjs [файл…]  (без аргументов — финал онлайн+офлайн+зеркало) */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ver = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version.replace(/\.0$/, '');
const files = process.argv.slice(2).length ? process.argv.slice(2)
  : [`План-табель-WFM-${ver}.html`, `План-табель-WFM-${ver}-offline.html`, 'app.html'];

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };
const cmpVer = (a, b) => { const A = a.split('.').map(Number), B = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((A[i] || 0) !== (B[i] || 0)) return (A[i] || 0) - (B[i] || 0); } return 0; };

for (const f of files) {
  const s = readFileSync(path.join(ROOT, f), 'utf8');
  const offline = f.includes('-offline');
  console.log(`--- ${f} ---`);
  /* SheetJS: фактическая версия из кода (e.version="X" в make_xlsx_lib), не только маркер */
  const m = s.match(/make_xlsx_lib\(\w+\)\{\w+\.version="([\d.]+)"/);
  const embedded = s.match(/\/\*! SheetJS xlsx ([\d.]+) \(внедрён\) \*\//);
  if (offline) {
    ok(!!embedded, 'офлайн: маркер внедрённого SheetJS присутствует');
    const v = (m && m[1]) || (embedded && embedded[1]);
    ok(!!v && cmpVer(v, '0.20.2') >= 0, `офлайн: внедрённый SheetJS ${v || '?'} ≥ 0.20.2 (CVE-2023-30533/22363)`);
    ok(!!m && !!embedded && m[1] === embedded[1], 'офлайн: версия в коде совпадает с маркером');
  } else {
    ok(/cdn\.sheetjs\.com\/xlsx-0\.20\.[2-9]|cdn\.sheetjs\.com\/xlsx-0\.2[1-9]/.test(s), 'онлайн: CDN SheetJS ≥ 0.20.2 (cdn.sheetjs.com)');
    ok(!/(?:xlsx|sheetjs)[^'"\s]*?(?:0\.1[0-9]\.|0\.20\.[01]\b)/i.test(s), 'онлайн: нет ссылок на уязвимый SheetJS < 0.20.2 (включая 0.18.5)');
  }
  /* pdf.js: версия + митигация */
  const pv = s.match(/pdf\.js\/([\d.]+)\/pdf\.min\.js/) || s.match(/\/\*! pdf\.js ([\d.]+) \(внедрён\) \*\//);
  ok(!!pv && cmpVer(pv[1], '3.11.174') >= 0, `pdf.js ${pv ? pv[1] : '?'} ≥ 3.11.174`);
  const calls = [...s.matchAll(/getDocument\(\{[^}]*\}\)/g)].map(x => x[0]);
  ok(calls.length > 0 && calls.every(c => /isEvalSupported\s*:\s*false/.test(c)), `все вызовы getDocument (${calls.length}) с isEvalSupported:false (CVE-2024-4367)`);
  if (offline) {
    ok(/\/\*! pdf\.worker [\d.]+ \(внедрён\) \*\//.test(s), 'офлайн: pdf.worker внедрён');
    ok(/\/\*! JSZip ([\d.]+) \(внедрён\) \*\//.test(s), 'офлайн: JSZip внедрён');
    ok(/\/\*! sql\.js ([\d.]+) \(внедрён/.test(s), 'офлайн: sql.js внедрён');
    ok(/\/\*! tesseract\.js ([\d.]+) \(внедрён\) \*\//.test(s), 'офлайн: tesseract.js внедрён');
  }
}
/* зеркало app.html = финальная онлайн-сборка */
if (files.includes('app.html')) {
  ok(readFileSync(path.join(ROOT, 'app.html'), 'utf8') === readFileSync(path.join(ROOT, `План-табель-WFM-${ver}.html`), 'utf8'), `app.html идентичен План-табель-WFM-${ver}.html`);
}
/* функциональный контроль внедрённого SheetJS: round-trip книги в изолированном vm-контексте */
{
  const off = readFileSync(path.join(ROOT, `План-табель-WFM-${ver}-offline.html`), 'utf8');
  const mk = off.match(/\/\*! SheetJS xlsx [\d.]+ \(внедрён\) \*\//);
  if (mk) {
    const st = off.lastIndexOf('<script', mk.index);
    const en = off.indexOf('</script>', mk.index);
    const code = off.slice(off.indexOf('>', st) + 1, en);
    const sandbox = { console };
    sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
    try {
      vm.createContext(sandbox);
      vm.runInContext(code, sandbox, { timeout: 15000 });
      const X = sandbox.XLSX;
      ok(!!X && cmpVer(X.version, '0.20.2') >= 0, 'внедрённый SheetJS исполняется в изоляции, XLSX.version = ' + (X && X.version));
      const wb = X.utils.book_new();
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([['ФИО', 'Часы'], ['Иванов И.И.', 168], ['Петров П.П.', 176]]), 'Табель');
      const buf = X.write(wb, { type: 'array', bookType: 'xlsx' });
      const wb2 = X.read(buf, { type: 'array' });
      const rows = X.utils.sheet_to_json(wb2.Sheets['Табель'], { header: 1 });
      ok(rows.length === 3 && rows[1][0] === 'Иванов И.И.' && rows[2][1] === 176, 'round-trip XLSX: запись→чтение, кириллица и числа сохранены');
    } catch (e) { ok(false, 'внедрённый SheetJS: исполнение/round-trip — ' + (e && e.message || e)); }
  }
}
console.log(`===== lib-versions: ${fail ? 'FAIL' : 'PASS'} ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
