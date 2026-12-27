/* WFM · doc-refs — сверка ссылок README.md с фактическим деревом (R-13/DOC-01).
   Кандидаты — обратные кавычки с путями/файлами; диапазоны «3.38…3.41» и списки
   «349/353/355» раскрываются; «…»-префикс = План-табель-WFM. Разрешение: дерево
   репозитория → LAN-пак → известные переносы (tests/, server/). Исторические
   артефакты (примечание DOC-01 в README) и генерируемые каталоги (.gitignore)
   учитываются отдельными категориями. FAIL — только новые неразрешимые ссылки.
   Запуск: node tests/doc-refs.mjs */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const PACK = 'WFM-3.35-LAN-pack';

/* Исторические артефакты: явно помечены в примечании DOC-01 README. */
const HISTORICAL = [
  [/^План-табель-WFM-3\.([1-9]|1[0-9]|2[0-9]|3[0-5])(-offline)?\.html$/, 'сборки < 3.36 (DOC-01)'],
  [/^План-табель-WFM-3\.18-offline\.html$/, 'сборки < 3.36 (DOC-01)'],
  [/^РЕЛИЗ-WFM-3\.([2-9]|1[0-8])\.md$/, 'релиз-ноты < 3.19 (DOC-01)'],
  [/^ИЗМЕНЕНИЯ-WFM-3\.1\.md$/, 'релиз-ноты < 3.19 (DOC-01)'],
  [/^tests\/(smoke|browser|tabs|offline|lan|shots)-(319|320)\.mjs$/, 'тесты < 3.36 (DOC-01)'],
  [/^tests\/(audit-ui-326|verify-chat-close|load-330|viz-332|viz-333|integ-334|integ-335|load-500-334|ux-335)\.mjs$/, 'тесты < 3.36 (DOC-01)'],
  [/^tests\/shots-(332|333|334|335)\.mjs$/, 'тесты < 3.36 (DOC-01)'],
  [/^tests\/ci\.sh$/, 'тесты < 3.36 (DOC-01): заменён tests/ci-all.sh'],
  [/^tests\/fixtures\/ocr-sample\.png$/, 'тесты < 3.36 (DOC-01)'],
  [/^original_backup\.html$/, 'эталон 3.0 (DOC-01)'],
  [/^ВИЗ-СТАНДАРТ-3\.24\.md$/, 'документы < 3.36 (DOC-01)'],
  [/^ОТВЕТ-НА-АУДИТ-3\.30\.md$/, 'документы < 3.36 (DOC-01)'],
  [/^WFM-3\.35-LAN-pack\.zip$/, 'в дереве распакованный каталог WFM-3.35-LAN-pack/'],
];
/* Генерируемые/рабочие артефакты (.gitignore) — не обязаны присутствовать в свежем клоне. */
const GENERATED = [
  [/^shots(-\d+)?\/$/, 'скриншоты генерируются тестами (.gitignore)'],
  [/^server\/plan-tabel-server-audit\.jsonl$/, 'рабочий файл сервера (.gitignore)'],
  [/^assets-cache\/$/, 'кэш ассетов fetch-assets (.gitignore)'],
  [/^dist\/$/, 'артефакты сборки (.gitignore)'],
  [/^users\.json$/, 'учётные записи: создаёт make-user.mjs при развёртывании, хэши PIN в git не версионируются (.gitignore)'],
];
/* Известные переносы: короткое имя → фактический путь. */
const ALIASES = {
  'build-offline.mjs': 'tests/build-offline.mjs',
  'fetch-assets.mjs': 'tests/fetch-assets.mjs',
  'build-lan-pack.mjs': 'tests/build-lan-pack.mjs',
  'verify-lan-pack.mjs': 'tests/verify-lan-pack.mjs',
  'make-user.mjs': 'server/make-user.mjs',
  'doc-refs.mjs': 'tests/doc-refs.mjs',
};

function expand(tok) {
  /* списки через слэш: patch-server-349/353/355.py, tests/integ-353/355.mjs */
  let m = tok.match(/^(.*?)(\d{3})((?:\/\d{3})+)(\.\w+)$/);
  if (m) return m[3].slice(1).split('/').map(n => m[1] + m[2] + m[4]).concat([]).length
    ? [m[1] + m[2] + m[4], ...m[3].slice(1).split('/').map(n => m[1] + n + m[4])] : [tok];
  /* диапазоны версий: X-3.38…3.41.html, …-3.59…3.62-offline.html */
  m = tok.match(/^(.*)3\.(\d+)…3\.(\d+)(.*)$/);
  if (m) {
    const out = [];
    for (let v = +m[2]; v <= +m[3]; v++) out.push(`${m[1]}3.${v}${m[4]}`);
    return out;
  }
  /* диапазоны без «3.»: tests/smoke-338…341.mjs */
  m = tok.match(/^(.*?)(\d{3})…(\d{3})(\.\w+)$/);
  if (m) {
    const out = [];
    for (let v = +m[2]; v <= +m[3]; v++) out.push(`${m[1]}${v}${m[4]}`);
    return out;
  }
  /* одиночный «…»-префикс: …-3.66-offline.html; «…-offline.html» — общая маска, не файл */
  if (tok === '…-offline.html') return [];
  if (tok.startsWith('…')) return [tok.replace(/^…/, 'План-табель-WFM')];
  return [tok];
}
const exists = rel => existsSync(path.join(ROOT, rel)) || existsSync(path.join(ROOT, PACK, rel));

const toks = [...readme.matchAll(/`([^`\n]+)`/g)].map(m => m[1].trim());
const seen = new Set();
let resolved = 0, historical = 0, generated = 0; const unresolved = [];
for (const t of toks) {
  if (!/\.(html|md|mjs|py|sh|json|yml|zip|js|wasm|png|service)\b/.test(t) && !t.endsWith('/')) continue;
  if (/^(https?:|\/|PT_|application\/)/.test(t) || t.includes('=') || t.includes(' ')) continue;
  for (const raw of expand(t)) {
    const rel = raw.replace(/^…/, 'План-табель-WFM');
    if (seen.has(rel)) continue; seen.add(rel);
    const target = ALIASES[rel] || rel;
    if (exists(target) || exists(rel)) { resolved++; continue; }
    const h = HISTORICAL.find(([re]) => re.test(rel));
    if (h) { historical++; continue; }
    const g = GENERATED.find(([re]) => re.test(rel));
    if (g) { generated++; continue; }
    unresolved.push(rel);
  }
}
console.log(`doc-refs: ссылок проверено ${seen.size} · разрешимых ${resolved} · исторических (DOC-01) ${historical} · генерируемых ${generated}`);
if (unresolved.length) {
  console.log('FAIL · новые неразрешимые ссылки:');
  for (const u of unresolved) console.log('  ✗ ' + u);
} else console.log('ok · новых неразрешимых ссылок нет (исторические помечены DOC-01, генерируемые — .gitignore)');
console.log(`===== doc-refs: ${unresolved.length ? 'FAIL' : 'PASS'} =====`);
process.exit(unresolved.length ? 1 : 0);
