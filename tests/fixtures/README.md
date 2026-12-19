# Тестовые фикстуры

- `sample-text.pdf` — минимальный валидный PDF с текстом «WFM TEST 123» (Type1/Helvetica),
  сгенерирован для проверки извлечения текста (этап 7).
- `poc-cve-2024-4367.pdf` — PoC-фикстура CVE-2024-4367 (pdf.js < 4.2.67, isEvalSupported:true):
  инъекция JS через /FontMatrix шрифта Type1. Полезная нагрузка БЕЗОПАСНА: `window.__wfmPoc=1;`.
  Происхождение: генератор из https://github.com/LOURC0D3/CVE-2024-4367-PoC (CVE-2024-4367.py),
  запуск `python3 CVE-2024-4367.py "window.__wfmPoc=1;"`. Дифференциальный регресс:
  `node tests/poc-pdf.mjs` — контроль (isEvalSupported:true) исполняет маркер, митигация
  (isEvalSupported:false, как во всех вызовах приложения) — нет.
