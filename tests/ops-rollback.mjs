/* WFM · ops-rollback — CLI-06: откат неудачного батча не затирает правки,
   сделанные пользователем во время обработки батча.
   Сценарий: снапшот S → правка A (пользователь, с сервера) → пользователь правит B →
   opsRollback(S) → в очереди должна быть обратная операция, возвращающая B, а не стирающая ячейку.
   Запуск: node tests/ops-rollback.mjs [file] */
import { boot, mkOk } from './harness.mjs';

const file = process.argv[2] || 'План-табель-WFM-3.69.html';
const { APP, W, $, errors } = await boot(file);
const { ok, section, report } = mkOk();

const Y = APP.state.cur ? APP.state.cur.y : 2026;
const M = APP.state.cur ? APP.state.cur.m : 1;
const eid = (APP.state.employees[0] || {}).id || 'e1';
const DIM = 31;

section('CLI-06: opsRollbackInverse');
ok(typeof W.opsRollbackInverse === 'function', 'opsRollbackInverse экспортирована');
ok(typeof W.opsRollback === 'function' && typeof W.opsEnqueue === 'function', 'opsRollback/opsEnqueue экспортированы');

const mk = `${Y}-${String(M).padStart(2, '0')}`;   /* как mkOf(): pad2 месяца */
const snap = { plan: {}, fact: {}, vac: [], swaps: [] };
snap.plan[mk] = { [eid]: { 1: 'A', 2: 'B' } };
snap.fact[mk] = { [eid]: { 3: 'F1' } };
const inv = W.opsRollbackInverse(snap);
ok(Array.isArray(inv) && inv.length === 3, `обратный пакет: 3 операции (фактически ${inv.length})`);
ok(inv.every(o => o.k === 'plan' || o.k === 'fact'), 'все операции — plan/fact');
ok(inv.some(o => o.k === 'plan' && +o.d === 1 && o.code === 'A') &&
   inv.some(o => o.k === 'plan' && +o.d === 2 && o.code === 'B') &&
   inv.some(o => o.k === 'fact' && +o.d === 3 && o.code === 'F1'), 'обратные операции несут прежние значения');
ok(W.opsRollbackInverse(null).length === 0, 'null-снапшот → пустой пакет');
ok(W.opsRollbackInverse({ plan: { 'не-месяц': {} } }).length === 0, 'не-месячный ключ игнорируется');

/* В jsdom нет живого WS → opsActive()=false, обратные операции уходят в офлайн-кэш (3.51).
   Собираем оба контура, чтобы проверять поведение независимо от транспорта. */
const allOps = () => [...APP.OPS.q, ...(APP.opsCacheLoad() || [])];

section('CLI-06: очередь получает обратную операцию, а не потерю правки');
APP.OPS.q.length = 0;
APP.opsCacheClear();
W.opsRollback(snap);
const ops1 = allOps();
ok(ops1.length === 3, `в контуре 3 обратные операции (фактически ${ops1.length})`);
const q = ops1.find(o => o.k === 'plan' && +o.d === 2);
ok(!!q && q.code === 'B', 'контур вернёт ячейку 2 к значению «B» (правка пользователя сохранена)');
ok(!ops1.some(o => o.code === null && +o.d === 2), 'нет операции, стирающей ячейку 2');

section('CLI-06: откат не затирает значение, появившееся после снапшота');
APP.OPS.q.length = 0;
APP.opsCacheClear();
const snap2 = JSON.parse(JSON.stringify(snap));       /* снапшот не должен мутировать состояние */
APP.state.plan[mk] = APP.state.plan[mk] || {};
APP.state.plan[mk][eid] = APP.state.plan[mk][eid] || {};
APP.state.plan[mk][eid][2] = 'C';                       /* пользователь успел отредактировать */
W.opsRollback(snap2);
ok(APP.state.plan[mk][eid][2] === 'B', 'состояние откачено к снапшоту (B)');
const ops2 = allOps();
const q2 = ops2.find(o => o.k === 'plan' && +o.d === 2);
ok(!!q2 && q2.code === 'B', 'контур содержит корректную обратную операцию (B)');
APP.OPS.q.length = 0;
APP.opsCacheClear();

section('Загрузка');
ok(errors.length === 0, 'нет рантайм-ошибок при загрузке' + (errors.length ? ': ' + errors.slice(0, 2).join('|') : ''));

const fail = report('tests/ops-rollback.mjs');
process.exit(fail ? 1 : 0);
