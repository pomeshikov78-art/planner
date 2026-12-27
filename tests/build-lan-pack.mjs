/* WFM · build-lan-pack — сборка комплекта переноса в изолированную сеть (R-13/OPS-01).
   Источник истины — текущее дерево: server/ (3.66), финальные сборки, Docker-контур,
   OCR-ассеты и runtime-зависимости из LAN-пака/ node_modules.
   Режимы:
     node tests/build-lan-pack.mjs            → dist/WFM-<ver>-LAN-pack.zip (рабочий артефакт, вне git)
     node tests/build-lan-pack.mjs --sync     → дополнительно синхронизировать распакованный
                                                WFM-3.35-LAN-pack/ (server + финальные сборки)
   Проверка: node tests/verify-lan-pack.mjs */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PACK = path.join(ROOT, 'WFM-3.35-LAN-pack');
const ver = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version.replace(/\.0$/, '');
const BUILD = `План-табель-WFM-${ver}.html`;
const BUILD_OFF = `План-табель-WFM-${ver}-offline.html`;

function walk(dir, base, out = []) {
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e), rel = base ? base + '/' + e : e;
    if (statSync(p).isDirectory()) walk(p, rel, out); else out.push([p, rel]);
  }
  return out;
}

/* --sync: распакованный пак в дереве получает актуальный сервер (сборки текущей версии
   добавляются в zip из корня при упаковке — не дублируются в дереве) */
if (process.argv.includes('--sync')) {
  /* серверное окружение пака обязано совпадать с деревом: иначе офлайн-развёртывание
     получает старый systemd-unit/инсталлятор без актуальных настроек (данные вне каталога
     приложения, PT_HOST=127.0.0.1 за TLS-прокси, ProtectSystem=strict). */
  for (const f of ['sync-server.mjs', 'make-user.mjs', 'hour-key.mjs', 'install-service.sh', 'plan-tabel.service']) {
    copyFileSync(path.join(ROOT, 'server', f), path.join(PACK, 'server', f));
    console.log('  ok · пак синхронизирован: server/' + f);
  }
}

const zip = new JSZip();
let n = 0;
const add = (abs, rel) => { zip.file(rel, readFileSync(abs)); n++; };
/* сервер из текущего дерева (не из пака) */
for (const f of ['sync-server.mjs', 'make-user.mjs', 'hour-key.mjs', 'plan-tabel.service', 'install-service.sh']) {
  const src = existsSync(path.join(ROOT, 'server', f)) ? path.join(ROOT, 'server', f) : path.join(PACK, 'server', f);
  add(src, 'server/' + f);
}
/* OCR-ассеты и runtime-зависимости — из пака (вендор релиза) */
for (const [abs, rel] of walk(path.join(PACK, 'server', 'ocr'), 'server/ocr')) add(abs, rel);
for (const [abs, rel] of walk(path.join(PACK, 'node_modules'), 'node_modules')) add(abs, rel);
/* финальные сборки: текущая версия + историческая 3.35 из пака */
add(path.join(ROOT, BUILD), BUILD);
add(path.join(ROOT, BUILD_OFF), BUILD_OFF);
for (const f of readdirSync(PACK)) if (/^План-табель-WFM-3\.35(-offline)?\.html$/.test(f)) add(path.join(PACK, f), f);
/* Docker-контур и инструкции */
for (const f of ['Dockerfile', 'docker-compose.yml', 'README-ЛВС.md', 'package.json']) {
  const src = existsSync(path.join(ROOT, f)) && f !== 'package.json' ? path.join(ROOT, f) : path.join(PACK, f);
  add(src, f);
}
mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
const out = path.join(ROOT, 'dist', `WFM-${ver}-LAN-pack.zip`);
const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
writeFileSync(out, buf);
console.log(`===== build-lan-pack: PASS ${n} файлов → dist/WFM-${ver}-LAN-pack.zip (${(buf.length / 1048576).toFixed(1)} МБ) =====`);
