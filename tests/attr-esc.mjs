/* WFM · attr-esc — CLI-04 (З-23): идентификаторы в атрибутах data-* и id экранируются
   helper'ом attr(). Проверка негативная: id, содержащий кавычку и «>», не должен
   «выходить» из атрибута в разметку; при этом значение обязано читаться обратно
   через dataset без искажений (браузер сам разэкранирует атрибут).
   Запуск: node tests/attr-esc.mjs [файл] */
import { boot, mkOk } from './harness.mjs';

const FILE = process.argv[2] || 'План-табель-WFM-3.67.html';
const { ok, section, report } = mkOk();
const { APP, W, errors } = await boot(FILE);
const doc = W.document;

const EVIL_EMP = 'e1"><img src=x onerror=alert(1)>';
const EVIL_DEPT = 'd1" onmouseover="alert(2)';

section('CLI-04: враждебные id в каноне');
{
  const e0 = APP.state.employees[0];
  ok(!!e0, 'есть сотрудник для подмены id');
  const oldId = e0.id;
  e0.id = EVIL_EMP;
  Object.values(APP.state.plan || {}).forEach(month => { if (month[oldId]) { month[EVIL_EMP] = month[oldId]; delete month[oldId]; } });
  const d0 = APP.state.departments[0];
  ok(!!d0, 'есть подразделение для подмены id');
  const oldDept = d0.id;
  d0.id = EVIL_DEPT;
  APP.state.employees.forEach(e => { if (e.deptId === oldDept) e.deptId = EVIL_DEPT; });
}

section('CLI-04: рендер вкладок с враждебными id');
{
  const tabs = ['dash', 'plan', 'tabel', 'analytics', 'settings'];
  const done = [];
  for (const t of tabs) { try { APP.showTab(t); done.push(t); } catch (e) { console.log('  · исключение на вкладке ' + t + ': ' + String(e.message).slice(0, 80)); } }
  ok(done.length === tabs.length, `вкладки отрисованы без исключений (${done.length}/${tabs.length})`);
  const nodes = doc.querySelectorAll('[data-empcard],[data-id],[data-dep],[data-e]').length;
  ok(nodes > 0, `узлов с data-* в DOM: ${nodes}`);
}

section('CLI-04: выход из атрибута невозможен');
{
  const imgs = doc.querySelectorAll('img[src="x"]');
  ok(imgs.length === 0, `внедрённых <img src=x> нет (${imgs.length})`);
  /* сериализованный HTML: экранированный атрибут никогда не содержит «"><img» —
     если экранирования нет, фрагмент разметки появляется в innerHTML как есть */
  const raw = doc.body.innerHTML;
  ok(!raw.includes('"><img src=x'), 'в сериализованном HTML нет «"><img src=x»');
  ok(raw.includes('&quot;&gt;&lt;img src=x'), 'id присутствует в escape-форме (&quot;&gt;&lt;) — экранирование сработало');
  const handlers = [...doc.querySelectorAll('[onerror],[onmouseover]')]
    .filter(el => /alert\(1\)|alert\(2\)/.test(el.getAttribute('onerror') || el.getAttribute('onmouseover') || ''));
  ok(handlers.length === 0, `обработчиков, рождённых из id, нет (${handlers.length})`);
  const runtimeErrs = (errors || []).filter(m => !/Not implemented|Could not parse CSS|getContext/i.test(m));
  ok(runtimeErrs.length === 0, `нет рантайм-ошибок (${runtimeErrs.length ? runtimeErrs[0].slice(0, 90) : 0})`);
}

section('CLI-04: round-trip через dataset');
{
  const cards = [...doc.querySelectorAll('[data-empcard]')].map(el => el.dataset.empcard);
  const attrs = [...doc.querySelectorAll('[data-dep]')].map(el => el.dataset.dep);
  const empOk = cards.length === 0 ? true : cards.includes(EVIL_EMP);
  ok(empOk, `data-empcard читается без искажений${cards.length ? ' (' + cards.length + ' узл.)' : ' (узлов нет)'}`);
  ok(attrs.length === 0 ? true : attrs.includes(EVIL_DEPT), `data-dep читается без искажений${attrs.length ? ' (' + attrs.length + ' узл.)' : ' (узлов нет)'}`);
  const ids = [...doc.querySelectorAll('[id]')].map(el => el.id);
  ok(!ids.some(v => v.includes('<') || v.includes('"')), 'в DOM нет id с «<» или кавычкой (структура id цела)');
}

process.exit(report(FILE));
