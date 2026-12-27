#!/usr/bin/env bash
# CI полного контура: регрессы 3.36/3.37 + поезд 3.38–3.45 + финалы 3.46–3.48
# (онлайн) + смоуки на офлайн-сборке финала 3.48.
set -u
FAILS=0
run(){ "$@" || FAILS=$((FAILS+1)); }
cd "$(dirname "$0")/.."
run bash tests/ci-336.sh
run bash tests/ci-337.sh
run bash tests/ci-train.sh
echo "--- финалы поезда: 3.46–3.48 ---"
run node tests/smoke-346.mjs План-табель-WFM-3.46.html
run node tests/smoke-347.mjs План-табель-WFM-3.47.html
run node tests/smoke-348.mjs План-табель-WFM-3.48.html
echo "--- ветка 3.49+: серверный контур, OLAP бюджета, офлайн-кэш ---"
run node tests/integ-349.mjs
run node tests/smoke-350.mjs План-табель-WFM-3.50.html
run node tests/smoke-351.mjs План-табель-WFM-3.51.html
echo "--- ветка 3.52+: OLAP бригад, серверные бюджеты, офлайн-публикации, роли/квоты ---"
run node tests/smoke-352.mjs План-табель-WFM-3.52.html
run node tests/integ-353.mjs
run node tests/smoke-354.mjs План-табель-WFM-3.54.html
run node tests/integ-355.mjs
echo "--- ветка 3.56+: серверный скан, табло, ICS ---"
run node tests/smoke-356.mjs План-табель-WFM-3.56.html
run node tests/integ-356.mjs
run node tests/smoke-357.mjs План-табель-WFM-3.57.html
run node tests/integ-357.mjs
run node tests/smoke-358.mjs План-табель-WFM-3.58.html
echo "--- офлайн-сборки финалов ---"
run node tests/smoke-348.mjs План-табель-WFM-3.48-offline.html
run node tests/smoke-346.mjs План-табель-WFM-3.48-offline.html
run node tests/smoke-351.mjs План-табель-WFM-3.51-offline.html
run node tests/smoke-352.mjs План-табель-WFM-3.55-offline.html
run node tests/smoke-354.mjs План-табель-WFM-3.55-offline.html
run node tests/smoke-357.mjs План-табель-WFM-3.58-offline.html
run node tests/smoke-358.mjs План-табель-WFM-3.58-offline.html
echo "--- 3.59: роли бригад и офлайн-снапшот ---"
run node tests/smoke-359.mjs План-табель-WFM-3.59.html
run node tests/integ-359.mjs
run node tests/smoke-359.mjs План-табель-WFM-3.59-offline.html
echo "--- 3.60–3.62: снапшот-дифф, бригадир в формах, подписи приказов ---"
run node tests/smoke-360.mjs План-табель-WFM-3.60.html
run node tests/smoke-361.mjs План-табель-WFM-3.61.html
run node tests/smoke-362.mjs План-табель-WFM-3.62.html
run node tests/smoke-362.mjs План-табель-WFM-3.62-offline.html
echo "--- 3.63–3.65: ICS round-trip, одобрение обменов бригадиром, панель бригадира ---"
run node tests/smoke-363.mjs План-табель-WFM-3.63.html
run node tests/smoke-364.mjs План-табель-WFM-3.64.html
run node tests/smoke-365.mjs План-табель-WFM-3.65.html
run node tests/smoke-365.mjs План-табель-WFM-3.65-offline.html
echo "--- 3.66: контур исправлений аудита (клиент) ---"
run node tests/smoke-366.mjs План-табель-WFM-3.66.html
run node tests/smoke-366.mjs План-табель-WFM-3.66-offline.html
echo "--- серверные регрессии: безопасность / устойчивость / e2e PIN по http ---"
run node tests/security-server.mjs
run node tests/resilience-server.mjs
run node tests/e2e-http-auth.mjs
echo "--- R-13 (этап 6): документация и билдеры ---"
run node tests/doc-refs.mjs
run node tests/build-offline.mjs --verify
run node tests/verify-lan-pack.mjs
echo "--- R-11 (этап 7): версии библиотек и PoC CVE-2024-4367 ---"
run node tests/lib-versions.mjs
run node tests/poc-pdf.mjs
echo "--- R-07 (этап 8): защищённый вход s3$/challenge-response ---"
run node tests/auth-kdf.mjs
run node tests/pin-legacy.mjs План-табель-WFM-3.67.html
run node tests/pin-legacy.mjs План-табель-WFM-3.67-offline.html
run node tests/ops-rollback.mjs
run node tests/calendar-ref.mjs
run node tests/quota-hour.mjs
run node tests/attr-esc.mjs План-табель-WFM-3.67.html
run node tests/attr-esc.mjs План-табель-WFM-3.67-offline.html
run node tests/smoke-367.mjs План-табель-WFM-3.67.html
run node tests/smoke-367.mjs План-табель-WFM-3.67-offline.html
run node tests/e2e-cr-auth.mjs
echo "--- 3.68: контур аудита (З-01…З-26) на финальных сборках ---"
run node tests/smoke-368.mjs План-табель-WFM-3.68.html
run node tests/smoke-368.mjs План-табель-WFM-3.68-offline.html
run node tests/pin-legacy.mjs План-табель-WFM-3.68.html
run node tests/pin-legacy.mjs План-табель-WFM-3.68-offline.html
run node tests/attr-esc.mjs План-табель-WFM-3.68.html
run node tests/attr-esc.mjs План-табель-WFM-3.68-offline.html
run node tests/calendar-ref.mjs План-табель-WFM-3.68.html
echo "--- 3.69: состояние экрана (З-31) и контур восстановления канона (З-42) ---"
run node tests/view-state.mjs План-табель-WFM-3.69.html
run node tests/backup-restore.mjs
run node tests/smoke-369.mjs План-табель-WFM-3.69.html
run node tests/smoke-369.mjs План-табель-WFM-3.69-offline.html
run node tests/view-state.mjs План-табель-WFM-3.69-offline.html
run node tests/pin-legacy.mjs План-табель-WFM-3.69.html
run node tests/attr-esc.mjs План-табель-WFM-3.69.html
run node tests/calendar-ref.mjs План-табель-WFM-3.69.html
run node tests/ops-rollback.mjs План-табель-WFM-3.69.html
# TST-04/R-14/TST-02R: честный итог по числу отказов (контур не обрывается на первом падении)
if [ "$FAILS" -eq 0 ]; then
  echo "CI-ALL: PASS (0 failures) — 3.36–3.69: регрессы, поезд, серверные интеги, офлайн финалов, security/resilience/e2e, doc-refs/build-offline/lan-pack, lib-versions/poc-pdf, auth-kdf/pin-legacy/ops-rollback/calendar-ref/quota-hour/attr-esc/smoke-367/smoke-368/smoke-369/view-state/backup-restore/e2e-cr-auth"
else
  echo "CI-ALL: FAIL ($FAILS suite(s) failed)"
fi
exit $FAILS
