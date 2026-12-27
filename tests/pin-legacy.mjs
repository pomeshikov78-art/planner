/* WFM · pin-legacy — CLI-10 (З-22): некриптографическая легаси-ветвь fb$ удалена из клиента.
   Проверяем: (1) кода fbHash в сборке нет; (2) значение fb$ не принимается как PIN;
   (3) штатный вход s2$ работает; (4) при устаревшем формате PIN-замок предлагает задать
   новый PIN и действительно переводит хранение в s2$; (5) дайджест приказа — чистый hex.
   Запуск: node tests/pin-legacy.mjs [файл] */
import { readFileSync } from 'node:fs';
import { boot, mkOk } from './harness.mjs';

const FILE = process.argv[2] || 'План-табель-WFM-3.67.html';
const { ok, section, report } = mkOk();
const src = readFileSync(FILE, 'utf8');

section('CLI-10: легаси-код удалён из сборки');
{
  ok(!/function\s+fbHash\s*\(/.test(src), 'в файле нет определения fbHash()');
  ok(!/'fb\$'\s*\+\s*fbHash/.test(src), 'нет построений вида "fb$"+fbHash(...)');
  ok(/pinLegacyFmt/.test(src), 'есть распознаватель устаревшего формата pinLegacyFmt');
}

const { APP, W, errors } = await boot(FILE);
const doc = W.document;
const settle = () => new Promise(r => setTimeout(r, 60));

section('CLI-10: fb$ не принимается как аутентификатор');
{
  ok(APP.pinLegacyFmt('fb$1kq-2m') === true, 'pinLegacyFmt("fb$…") → true');
  ok(APP.pinLegacyFmt('s2$' + 'a'.repeat(64)) === false, 'pinLegacyFmt("s2$…") → false');
  ok(APP.pinLegacyFmt('') === false && APP.pinLegacyFmt(null) === false, 'пустое значение — не легаси');
  const r = await APP.verifyPin('fb$abc123', '1234');
  ok(r === false, 'verifyPin("fb$…", любой PIN) → false');
  const r2 = await APP.verifyPin('fb$' + '0'.repeat(40), '0000');
  ok(r2 === false, 'второе fb$-значение тоже отклонено');
}

section('CLI-10: штатный вход s2$ сохранён');
{
  const h = await APP.hashPin('4321');
  ok(String(h).startsWith('s2$'), 'hashPin даёт s2$-формат');
  ok(String(h).length === 67, `длина хэша 3+64 (${String(h).length})`);
  ok(await APP.verifyPin(h, '4321') === true, 'верный PIN принят');
  ok(await APP.verifyPin(h, '9999') === false, 'неверный PIN отклонён');
  ok(await APP.verifyPin('', 'что угодно') === true, 'PIN не задан → вход не требуется (прежнее поведение)');
}

section('CLI-10: замок с устаревшим форматом → установка нового PIN');
{
  try { W.sessionStorage.removeItem('pt.pinOk'); } catch (e) {}
  APP.state.settings.pin = 'fb$stale-legacy-value';
  let ov = doc.getElementById('pinLock'); if (ov) ov.remove();
  APP.initPinLock();
  ov = doc.getElementById('pinLock');
  ok(!!ov, 'замок показан');
  ok(/Требуется новый PIN/.test(ov.textContent), 'заголовок объясняет переустановку');
  ok(/fb\$/.test(ov.textContent), 'в тексте назван устаревший формат');
  doc.getElementById('pinTry').value = '7788';
  doc.getElementById('pinGo').click();
  await settle();
  ok(!doc.getElementById('pinLock'), 'замок закрыт после задания нового PIN');
  ok(String(APP.state.settings.pin).startsWith('s2$'), `хранение переведено в s2$ (${String(APP.state.settings.pin).slice(0, 6)}…)`);
  ok(await APP.verifyPin(APP.state.settings.pin, '7788') === true, 'новый PIN работает');
  ok(await APP.verifyPin(APP.state.settings.pin, '1234') === false, 'старое fb$-значение больше не входит');
  ok((APP.state.log || []).some(l => /CLI-10/.test(String(l.detail))), 'событие записано в журнал');
  let st = ''; try { st = W.sessionStorage.getItem('pt.pinOk'); } catch (e) {}
  ok(st === '1', 'сессия разблокирована (pt.pinOk)');
}

section('CLI-10: короткий PIN не принимается при переустановке');
{
  try { W.sessionStorage.removeItem('pt.pinOk'); } catch (e) {}
  APP.state.settings.pin = 'fb$stale-2';
  let ov = doc.getElementById('pinLock'); if (ov) ov.remove();
  APP.initPinLock();
  doc.getElementById('pinTry').value = '12';
  doc.getElementById('pinGo').click();
  await settle();
  ok(!!doc.getElementById('pinLock'), 'замок остался (слишком короткий PIN)');
  ok(/коротк/i.test(doc.getElementById('pinErr').textContent), 'выдано объяснение');
  ov = doc.getElementById('pinLock'); if (ov) ov.remove();
  APP.state.settings.pin = '';
}

section('CLI-10: дайджест приказа — SHA-256 hex, без fb$');
{
  const d = await APP.vacOrderDigest(new Date().getFullYear());
  ok(/^[0-9a-f]{64}$/.test(String(d)), `digest — 64 hex-символа (${String(d).slice(0, 12)}…)`);
  ok(!String(d).startsWith('fb$'), 'префикс fb$ не используется');
  const runtimeErrs = (errors || []).filter(m => !/Not implemented|Could not parse CSS|getContext/i.test(m));
  ok(runtimeErrs.length === 0, `нет рантайм-ошибок (${runtimeErrs.length ? runtimeErrs[0].slice(0, 90) : 0})`);
}

process.exit(report(FILE));
