/* WFM · fetch-assets — загрузка пинованных версий библиотек для офлайн-пересборки (R-13/R-11).
   Ассеты — рабочий артефакт (assets-cache/, вне git), не дерево репозитория.
   Запуск: node tests/fetch-assets.mjs [имя…]   (без аргументов — весь манифест)
   Манифест пинованных версий соответствует CDN-каскаду онлайн-сборки 3.66. */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const MANIFEST = [
  { name: 'pdfjs',     ver: '3.11.174', file: 'pdf-3.11.174.min.js',
    urls: ['https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
           'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js'] },
  { name: 'pdfworker', ver: '3.11.174', file: 'pdf.worker-3.11.174.min.js',
    urls: ['https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
           'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js'] },
  { name: 'sheetjs',   ver: '0.20.2',   file: 'xlsx-0.20.2.full.min.js',
    urls: ['https://cdn.sheetjs.com/xlsx-0.20.2/package/dist/xlsx.full.min.js'] },
  { name: 'jszip',     ver: '3.10.1',   file: 'jszip-3.10.1.min.js',
    urls: ['https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
           'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'] },
];

const DIR = path.resolve('assets-cache');
mkdirSync(DIR, { recursive: true });
const wanted = process.argv.slice(2);
const list = wanted.length ? MANIFEST.filter(m => wanted.includes(m.name)) : MANIFEST;
const manifest = [];
let fail = 0;
for (const m of list) {
  const out = path.join(DIR, m.file);
  let buf = null, from = null;
  for (const u of m.urls) {
    try {
      const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(60000) });
      if (!r.ok) { console.log(`  · ${m.name}: ${u} → HTTP ${r.status}`); continue; }
      buf = Buffer.from(await r.arrayBuffer()); from = u; break;
    } catch (e) { console.log(`  · ${m.name}: ${u} → ${e.message}`); }
  }
  if (!buf) { console.log(`  FAIL · ${m.name}: все зеркала недоступны`); fail++; continue; }
  const sha = createHash('sha256').update(buf).digest('hex');
  writeFileSync(out, buf);
  manifest.push({ name: m.name, ver: m.ver, file: m.file, bytes: buf.length, sha256: sha, url: from });
  console.log(`  ok · ${m.name} ${m.ver} → assets-cache/${m.file} (${buf.length} Б, sha256 ${sha.slice(0, 12)}…)`);
}
/* манифест с контрольными суммами (для аудита и повторной верификации) */
const mf = path.join(DIR, 'manifest.json');
let prev = [];
if (existsSync(mf)) { try { prev = JSON.parse(readFileSync(mf, 'utf8')).items || []; } catch (e) {} }
const merged = [...prev.filter(p => !manifest.some(m => m.name === p.name)), ...manifest];
writeFileSync(mf, JSON.stringify({ fetchedAt: new Date().toISOString(), items: merged }, null, 2));
console.log(`===== fetch-assets: ${fail ? 'FAIL' : 'PASS'} ${manifest.length}/${list.length} =====`);
process.exit(fail ? 1 : 0);
