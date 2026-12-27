/* WFM · build-offline — восстановленный билдер офлайн-сборки (R-13, основа R-11).
   Модель (верифицирована побайтово на 3.66): офлайн-сборка = онлайн-сборка + непрерывная
   «область ассетов», вставленная сразу после link шрифтов и перед script CDN-каскада:
     комментарий «WFM 3.19-offline: …»
     script-bootstrap: window.__PT_OFFLINE_BUNDLE=true; window.__PT_SQL_WASM_B64="…"; …
     8 маркированных блоков «(внедрён)»: pdf.js, SheetJS, JSZip, sql.js, tesseract.js,
       pdf.worker (text/plain#ptPdfWorkerSrc), ocr.worker (#ptOcrWorkerSrc),
       ocr.core (#ptOcrCoreSrc)
     комментарий «конец внедрённых ассетов»
   Режимы:
     node tests/build-offline.mjs --online A.html --donor B-offline.html --out C-offline.html
         пересадить область ассетов из донора в онлайн-сборку (цепочка версий);
     node tests/build-offline.mjs --verify
         воспроизводимость: пересобрать 3.66-offline из 3.66 + области самого 3.66-offline
         и сравнить побайтово (эталонная проверка модели билдера);
     node tests/build-offline.mjs --refresh F-offline.html --lib sheetjs --asset assets-cache/xlsx-0.20.2.js --label "SheetJS xlsx 0.20.2"
         заменить внедрённую библиотеку свежим ассетом (R-11), сохранив формат блока.
   Смоук после сборки: node tests/smoke-366.mjs <offline.html>. */
import { readFileSync, writeFileSync } from 'node:fs';

const START = '<!-- ===== WFM 3.19-offline';
const END = '<!-- ===== конец внедрённых ассетов ===== -->';
const ANCHOR = '<script>\n/* WFM 3.1 · офлайн-устойчивость';
const MARK_RE = /\/\*![^*]{0,140}внедрён[^*]{0,60}\*\//g;

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok · ' + n); } else { fail++; console.log('  FAIL · ' + n); } };

function regionOf(offline) {
  const i = offline.indexOf(START);
  if (i < 0) throw new Error('в доноре нет области ассетов (маркер WFM 3.19-offline)');
  let j = offline.indexOf(END, i);
  if (j < 0) throw new Error('в доноре нет закрывающего маркера области ассетов');
  j += END.length;
  if (offline[j] === '\n') j += 1;
  return { region: offline.slice(i, j), start: i, end: j };
}
function anchorOf(online) {
  const k = online.indexOf(ANCHOR);
  if (k < 0) throw new Error('в онлайн-сборке нет якоря CDN-каскада');
  return k;
}
function build(online, donor) {
  const { region } = regionOf(donor);
  const k = anchorOf(online);
  return online.slice(0, k) + region + online.slice(k);
}
function blocks(html) {
  const out = [];
  for (const m of html.matchAll(MARK_RE)) {
    const st = html.lastIndexOf('<script', m.index);
    const en = html.indexOf('</script>', m.index) + '</script>'.length;
    out.push({ label: m[0], st, en, body: html.slice(st, en) });
  }
  return out;
}

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };

if (argv.includes('--verify')) {
  const onlinePath = arg('--online', 'План-табель-WFM-3.69.html');
  const donorPath = arg('--donor', arg('--offline', 'План-табель-WFM-3.69-offline.html'));
  const online = readFileSync(onlinePath, 'utf8');
  const donor = readFileSync(donorPath, 'utf8');
  const rebuilt = build(online, donor);
  ok(rebuilt === donor, `воспроизводимость: ${donorPath} собирается из ${onlinePath} побайтово (${rebuilt.length} симв.)`);
  const bl = blocks(donor);
  ok(bl.length === 8, 'внедрённых блоков: 8 (pdf.js, SheetJS, JSZip, sql.js, tesseract.js, pdf.worker, ocr.worker, ocr.core)');
  ok(donor.includes('window.__PT_OFFLINE_BUNDLE=true'), 'флаг __PT_OFFLINE_BUNDLE=true присутствует');
  ok(donor.includes('__PT_SQL_WASM_B64') && donor.includes('__PT_OCR_FILES_B64'), 'base64-пейлоады wasm/OCR на месте');
  const stripped = donor.slice(0, regionOf(donor).start) + donor.slice(regionOf(donor).end);
  ok(stripped === online, 'обратная операция: удаление области ассетов даёт онлайн-сборку');
} else if (argv.includes('--refresh')) {
  const file = arg('--refresh');
  const lib = (arg('--lib', '') || '').toLowerCase();
  const asset = arg('--asset');
  const label = arg('--label');
  if (!file || !lib || !asset || !label) { console.error('нужны --refresh F --lib K --asset P --label L'); process.exit(2); }
  const html = readFileSync(file, 'utf8');
  const code = readFileSync(asset, 'utf8');
  const bl = blocks(html);
  const target = bl.find(b => b.label.toLowerCase().includes(lib));
  if (!target) { console.error('блок библиотеки не найден: ' + lib); process.exit(2); }
  /* формат блока как в эталоне: script + маркер LABEL (внедрён) + код + закрывающий тег */
  const shim = lib === 'sheetjs' ? '\nif(typeof window!=="undefined"&&!window.XLSX)try{window.XLSX=XLSX}catch(e){}\n' : '';
  const nb = `<script>/*! ${label} (внедрён) */\n${code.replace(/\s+$/, '')}${shim}\n</script>`;
  const out = html.slice(0, target.st) + nb + html.slice(target.en);
  writeFileSync(file, out);
  ok(true, `заменён блок «${target.label.slice(0, 60)}…» → «${label}» (${target.en - target.st} → ${nb.length} симв.)`);
  ok(blocks(out).length === bl.length, 'число внедрённых блоков не изменилось');
  ok(out.includes('window.__PT_OFFLINE_BUNDLE=true'), 'bootstrap не затронут');
} else {
  const onlinePath = arg('--online'), donorPath = arg('--donor'), outPath = arg('--out');
  if (!onlinePath || !donorPath || !outPath) {
    console.error('режимы: --verify | --online A --donor B --out C | --refresh F --lib K --asset P --label L');
    process.exit(2);
  }
  const online = readFileSync(onlinePath, 'utf8');
  const donor = readFileSync(donorPath, 'utf8');
  const out = build(online, donor);
  writeFileSync(outPath, out);
  ok(true, `собрано ${outPath} (${out.length} симв.) из ${onlinePath} + область ассетов ${donorPath}`);
  ok(blocks(out).length === 8, 'внедрённых блоков: 8');
}

console.log(`===== build-offline: ${fail ? 'FAIL' : 'PASS'} ${pass} · FAIL ${fail} =====`);
process.exit(fail ? 1 : 0);
