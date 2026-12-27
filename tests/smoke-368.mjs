/* WFM 3.68 · smoke — клиентский контур PIN/WS-входа + якоря аудита (З-01…З-26).
   Повторяет живой контур smoke-367 (challenge → CR-ответ → auth, need-legacy) на сборке 3.68
   и добавляет статические проверки того, что вошло в 3.68: attr() для data-*, отсутствие легаси-ветви
   fb$, подпись полосы ДИ, границы scrypt и локальная часовая квота на сервере.
   Запуск: node tests/smoke-368.mjs [file] */
import { boot, mkOk } from './harness.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { WebSocketServer } from 'ws';
const file = process.argv[2] || 'План-табель-WFM-3.68.html';
const { APP, W, $, errors } = await boot(file);
const { ok, section, report } = mkOk();
const sha256 = s => createHash('sha256').update(s).digest('hex');
const s2 = pin => 's2$' + sha256('planTabel$' + pin);
const sleep = ms => new Promise(r => setTimeout(r, ms));

section('Версия и загрузка');
ok(APP.ver === '3.68', 'версия 3.68');
ok(errors.length === 0, 'нет рантайм-ошибок при загрузке' + (errors.length ? ': ' + errors.slice(0, 2).join('|') : ''));

section('R-07: helpers challenge-response (клиентский фолбэк для старых серверов)');
ok(typeof W.crStoredKey === 'function' && typeof W.crResponse === 'function', 'crStoredKey/crResponse экспортированы');
const ph = s2('editor123');
ok(await W.crStoredKey(ph) === sha256('wfm-cr$' + ph), 'crStoredKey = SHA256("wfm-cr$"+s2$) — формула клиента сохранена');
/* NEW-02 (волна владельца): сервер больше не рассылает authChallenge и не принимает crv.
   Клиентские helpers остаются только для совместимости со старыми серверами. */
const SRV = readFileSync(new URL('../server/sync-server.mjs', import.meta.url), 'utf8');
ok(!/type:\s*'authChallenge'/.test(SRV) && !/crvOf/.test(SRV),
  'сервер не рассылает authChallenge и не хранит crv (crv удалён, NEW-02)');
const nonce = 'a'.repeat(32);
ok(await W.crResponse(nonce, ph) === sha256(nonce + ':' + sha256('wfm-cr$' + ph)), 'crResponse = SHA256(nonce+":"+StoredKey)');
/* http-контекст ЛВС: без crypto.subtle работает JS-фолбэк */
const savedSubtle = W.crypto && W.crypto.subtle;
try {
  Object.defineProperty(W.crypto, 'subtle', { value: undefined, configurable: true });
  ok(await W.crResponse(nonce, ph) === sha256(nonce + ':' + sha256('wfm-cr$' + ph)), 'без crypto.subtle crResponse корректен (JS SHA-256, R-04)');
  ok(await W.hashPin('123456') === s2('123456'), 'hashPin по-прежнему s2$ (регресс R-04)');
} finally {
  try { Object.defineProperty(W.crypto, 'subtle', { value: savedSubtle, configurable: true }); } catch (e) {}
}

section('R-07: статические якоря протокола');
const src = readFileSync(file, 'utf8');
ok(src.includes("if(m.type==='authChallenge'){PT_CR_NONCE=String(m.nonce||'');return}"), 'приём authChallenge сохраняет nonce');
ok(src.includes("if(PT_CR_NONCE){const resp=await crResponse(PT_CR_NONCE,pinHash);PT_WS&&PT_WS.send(JSON.stringify({type:'login',login,cr:1,resp}))}"), 'вход отправляет cr:1+resp при наличии nonce');
ok(src.includes("m.code==='need-legacy'&&PT_LAST_LOGIN"), 'одноразовый легаси-повтор при need-legacy');
ok(src.includes("PT_LAST_LOGIN=null;   /* R-07 */"), 'успешный вход сбрасывает одноразовое состояние');

section('R-07: живой протокол против локального WS-сервера');
/* settle-пауза: после тяжёлого jsdom-бута офлайн-сборки подключение сразу после
   синхронных операций иногда гонится с внутренними таймерами приложения (close 1006);
   1,5 с достаточны для стабилизации (проверено повторными прогонами). */
await sleep(1500);
const PORT = 18918;
const wss = new WebSocketServer({ host: '127.0.0.1', port: PORT });
const seen = { cr: null, legacy: null, hello: 0 };
let phase = 'cr';   /* cr → успех; legacy → need-legacy затем легаси-повтор */
wss.on('connection', ws => {
  const n = createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 32);
  ws.send(JSON.stringify({ type: 'authChallenge', nonce: n }));
  ws.on('message', d => {
    let m; try { m = JSON.parse(d.toString()); } catch (e) { return; }
    if (m.type === 'hello') {
      seen.hello++;
      if (!m.token) ws.send(JSON.stringify({ type: 'state', canon: null, authRequired: true, tokenOk: false }));
      else ws.send(JSON.stringify({ type: 'state', canon: null, authRequired: true, tokenOk: true, login: m.login || 'editor', role: 'editor' }));
      return;
    }
    if (m.type === 'login') {
      if (m.cr && m.resp) {
        seen.cr = { ok: m.resp === sha256(n + ':' + sha256('wfm-cr$' + s2('editor123'))), login: m.login };
        if (phase === 'cr') ws.send(JSON.stringify({ type: 'auth', token: 'tok-cr', login: m.login, role: 'editor', emp: null, mods: [], perms: { allow: [], deny: [] } }));
        else ws.send(JSON.stringify({ type: 'authfail', code: 'need-legacy', text: 'учётка ещё не мигрирована' }));
      } else if (m.pinHash) {
        seen.legacy = { ok: m.pinHash === s2('editor123'), login: m.login };
        ws.send(JSON.stringify({ type: 'auth', token: 'tok-legacy', login: m.login, role: 'editor', emp: null, mods: [], perms: { allow: [], deny: [] } }));
      }
      return;
    }
  });
});
/* фаза A: CR-вход через UI-оверлей */
W.wsConnect('ws://127.0.0.1:' + PORT);
let ov = null; for (let i = 0; i < 100; i++) { ov = $('wsLogin'); if (ov) break; await sleep(100); }
ok(!!ov, 'оверлей входа показан после state authRequired (challenge принят)');
if (ov) {
  $('wsLog').value = 'editor'; $('wsPin').value = 'editor123';
  $('wsLogGo').click();
  let authed = false; for (let i = 0; i < 60; i++) { if (W.__ptServerAuth && W.__ptServerAuth.login === 'editor') { authed = true; break; } await sleep(100); }
  ok(seen.cr && seen.cr.ok, 'сервер получил cr:1 и криптографически верный resp (привязан к nonce)');
  ok(authed, 'вход выполнен: __ptServerAuth=editor, оверлей закрыт');
  ok(!$('wsLogin'), 'оверлей входа скрыт после успешного CR-входа');
  /* фаза B: need-legacy → автоматический легаси-повтор (имитация свежей сессии без токена) */
  phase = 'legacy'; seen.cr = null; seen.legacy = null;
  W.wsDisconnect(); await sleep(300);
  W.sessionStorage.removeItem('pt.wsToken'); W.sessionStorage.removeItem('pt.wsLogin');
  W.__ptServerAuth = null;
  W.wsConnect('ws://127.0.0.1:' + PORT);
  let ov2 = null; for (let i = 0; i < 100; i++) { ov2 = $('wsLogin'); if (ov2) break; await sleep(100); }
  ok(!!ov2, 'повторное подключение: оверлей входа снова показан');
  if (ov2) {
    $('wsLog').value = 'editor'; $('wsPin').value = 'editor123';
    $('wsLogGo').click();
    let legacyDone = false; for (let i = 0; i < 60; i++) { if (seen.legacy && W.__ptServerAuth) { legacyDone = true; break; } await sleep(100); }
    ok(seen.cr && seen.cr.ok, 'фаза B: клиент снова отправил CR-ответ с новым nonce');
    ok(legacyDone && seen.legacy && seen.legacy.ok, 'need-legacy → автоматический легаси-повтор с верным s2$ (без участия пользователя)');
    ok(W.__ptServerAuth && W.__ptServerAuth.login === 'editor', 'легаси-повтор завершился успешным входом');
  }
  W.wsDisconnect();
}
wss.close();
await sleep(200);

section('3.68: якоря контура аудита (З-20, З-22, З-23, З-24, З-03)');
ok(src.includes('const attr=s=>esc(s);'), 'клиентский хелпер attr() на месте (З-23 / SEC-10)');
ok(/data-[a-zA-Z]+="\$\{attr\(/.test(src), 'значения data-* подставляются через attr() (З-23)');
ok(!/fbHash\s*\(/.test(src), 'легаси-хэш fb$ в клиенте не вызывается (З-22 / CLI-10)');
ok(src.includes("if(pinLegacyFmt(stored))return false;"), 'формат fb$ отвергается офлайн-проверкой (З-22)');
ok(src.includes("const legacyFmt=pinLegacyFmt(state.settings.pin);"), 'замок различает легаси-формат и просит новый PIN (З-22)');
ok(src.includes("bandTitle:'ДИ 95 %'"), 'полоса ДИ подписана «ДИ 95 %» (З-24 / VIS-01)');
ok(/PT_SCRYPT_MIN_N/.test(SRV) && /PT_SCRYPT_MAX_N/.test(SRV), 'сервер ограничивает диапазон N scrypt (З-03 / SEC-01)');
ok(/SCRYPT_OK=N=>Number\.isInteger\(N\)/.test(SRV), 'N проверяется как степень двойки в диапазоне (З-03)');
ok(/import \{hourKey\} from/.test(SRV) && /brigHourKey=\(\)=>hourKey\(new Date\(now\(\)\)\)/.test(SRV),
  'часовая квота считается по локальному часу, не по UTC (З-20 / PERF-02)');

section('Справка');
ok(src.includes('Новое в версии 3.68 — контур исправлений аудита (З-01…З-26)'), 'справка: блок 3.68');
ok(src.includes('Новое в версии 3.67 — защищённый вход (R-07)'), 'справка: блок 3.67 сохранён');

console.log('');
process.exit(report(file));
