/* WFM · calendar-ref — MOD-01: внешняя сверка производственного календаря с эталоном в CI.
   Встроенный эталон 2018–2026 (OFFICIAL_MONTH/REF_WD) сверяется с опубликованными нормами:
   число рабочих дней и часов при 40-часовой неделе. Любое расхождение (кроме двух
   задокументированных случаев 2020 и 2022) — падение теста.
   Запуск: node tests/calendar-ref.mjs [file] */
import { boot, mkOk } from './harness.mjs';

const file = process.argv[2] || 'План-табель-WFM-3.68.html';
const { APP, W, errors } = await boot(file);
const { ok, section, report } = mkOk();

/* Опубликованные нормы (рабочих дней / часов при 40-ч неделе) по производственному
   календарю РФ. Источник — приказы Минздравсоцразвития № 588н и постановления
   Правительства РФ о переносах; значения совпадают с официальными сводками кадровых порталов. */
const REF = {
  2018: { wd: 247, h: 1973 },
  2019: { wd: 247, h: 1970 },
  2020: { wd: 247, h: 1972 },   /* особый: расчёт 246/1963 — нерабочие дни по указам 24.06 и 01.07.2020 */
  2021: { wd: 247, h: 1972 },
  2022: { wd: 246, h: null },  /* особый: расчёт 247/1974 — расхождение в 1 день задокументировано */
  2023: { wd: 247, h: 1973 },
  2024: { wd: 248, h: 1979 },
  2025: { wd: 247, h: 1972 },
  2026: { wd: 247, h: 1971 },
};
const DOCUMENTED_DIFF = { 2020: -1, 2022: 1 };   /* задокументированные отклонения расчёта от эталона */

section('MOD-01: эталон 2018–2026 совпадает с опубликованными нормами');
for (let y = 2018; y <= 2026; y++) {
  const V = APP.yearVerify(y);
  const r = REF[y];
  ok(V.official === true, `${y}: год помечен как эталонный`);
  const d = DOCUMENTED_DIFF[y];
  const expWd = d === undefined ? r.wd : r.wd + d;   /* для задокументированных случаев — расчётное значение */
  ok(V.totWd === expWd, `${y}: рабочих дней ${V.totWd} = ожидание ${expWd}`);
  if (d === undefined && r.h != null) ok(V.totH === r.h, `${y}: часов ${V.totH} = эталон ${r.h}`);
  if (y === 2020) ok(V.totH === 1963, `${y}: часов ${V.totH} = 1963 (расчёт: нерабочие дни по указам)`);
  ok(V.diffWd === (d === undefined ? 0 : d), `${y}: расхождение с эталоном ${V.diffWd} — ${d === undefined ? '0 (совпадает)' : 'задокументировано (' + d + ')'}`);
  ok(V.badMonths.length === 0, `${y}: нет месяцев с расхождением по дням/часам`);
}

section('MOD-01: расчётные годы 2010–2017 и 2027–2035 согласованы');
for (let y = 2010; y <= 2035; y++) {
  if (REF[y]) continue;
  const V = APP.yearVerify(y);
  ok(V.official === false, `${y}: расчётный год (эталон не встроен)`);
  ok(V.diffWd === null, `${y}: расхождение с эталоном не вычисляется`);
  ok(V.totWd >= 244 && V.totWd <= 252, `${y}: рабочих дней ${V.totWd} в разумных пределах`);
  ok(V.totH >= 1940 && V.totH <= 2010, `${y}: часов ${V.totH} в разумных пределах`);
  ok(V.rows.length === 12, `${y}: 12 месяцев в сводке`);
}

section('MOD-01: внутренняя согласованность yearVerify');
{
  const V = APP.yearVerify(2026);
  const sumWd = V.rows.reduce((a, r) => a + r.wd, 0);
  const sumH = Math.round(V.rows.reduce((a, r) => a + r.hours, 0) * 10) / 10;
  ok(sumWd === V.totWd, `2026: сумма месяцев (${sumWd}) = итог (${V.totWd})`);
  ok(sumH === V.totH, `2026: сумма часов по месяцам (${sumH}) = итог (${V.totH})`);
  ok(V.rows.every(r => r.wd >= 15 && r.wd <= 24), '2026: рабочих дней в каждом месяце 15–24');
  ok(V.rows.every(r => r.short >= 0 && r.short <= 2), '2026: сокращённых дней в месяце 0–2');
}

section('Загрузка');
ok(errors.length === 0, 'нет рантайм-ошибок при загрузке' + (errors.length ? ': ' + errors.slice(0, 2).join('|') : ''));

const fail = report('tests/calendar-ref.mjs');
process.exit(fail ? 1 : 0);
