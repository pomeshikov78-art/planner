/* WFM · quota-hour — SRV-25: ключ часовой квоты публикаций бригад считается
   по локальному времени сервера (полночь местного времени), а не по UTC.
   Запуск: node tests/quota-hour.mjs */
import { hourKey } from '../server/hour-key.mjs';
import { mkOk } from './harness.mjs';

const { ok, section, report } = mkOk();

section('SRV-25: формат и локальность hourKey');
{
  const k = hourKey(new Date(2026, 0, 1, 23, 30));
  ok(k === '2026-01-01T23', `локальная дата+час: ${k}`);
  const k2 = hourKey(new Date(2026, 0, 2, 0, 0));
  ok(k2 === '2026-01-02T00', `граница суток: ${k2}`);
  ok(hourKey(new Date(2026, 11, 31, 23, 59)) === '2026-12-31T23', 'конец года: 2026-12-31T23');
  ok(hourKey(new Date(2026, 0, 1, 0, 0)) === '2026-01-01T00', 'начало суток: 2026-01-01T00');
  ok(/^\d{4}-\d{2}-\d{2}T\d{2}$/.test(hourKey(new Date())), 'текущий ключ соответствует формату YYYY-MM-DDTHH');
}

section('SRV-25: ключ использует локальные поля даты, а не UTC');
{
  const d = new Date(2026, 5, 15, 7, 45);
  const k = hourKey(d);
  const p = n => String(n).padStart(2, '0');
  ok(k === `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}`,
    `ключ совпадает с локальными полями даты (${k})`);
  const d2 = new Date(Date.UTC(2026, 5, 15, 23, 10));
  const k2 = hourKey(d2);
  ok(k2.endsWith('T' + p(d2.getHours())), `для UTC-момента 23:10 ключ берёт локальный час (${k2})`);
  ok(k2.startsWith(`${d2.getFullYear()}-${p(d2.getMonth() + 1)}-${p(d2.getDate())}`), 'дата в ключе — локальная');
}

section('SRV-25: ключ меняется каждый локальный час (сброс квоты)');
{
  const a = hourKey(new Date(2026, 2, 10, 8, 0));
  const b = hourKey(new Date(2026, 2, 10, 9, 0));
  const c = hourKey(new Date(2026, 2, 11, 8, 0));
  ok(a !== b && b !== c && a !== c, 'ключи соседних часов и дней различны');
  ok(hourKey(new Date(2026, 2, 10, 8, 59)) === hourKey(new Date(2026, 2, 10, 8, 0)), 'в пределах часа ключ стабилен');
}

const fail = report('tests/quota-hour.mjs');
process.exit(fail ? 1 : 0);
