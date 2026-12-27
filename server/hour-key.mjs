/* SRV-25: ключ часовой квоты публикаций бригад — локальный час сервера
   (полночь по местному времени процесса), а не UTC-час.
   Выделен в чистый модуль, чтобы ключ можно было проверить юнит-тестом
   (tests/quota-hour.mjs). Формат: YYYY-MM-DDTHH — стабилен в пределах часа,
   уникален для каждого локального часа. */
export const hourKey = (d = new Date()) => {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}`;
};
