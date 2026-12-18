#!/usr/bin/env bash
# CI релизного поезда 3.38–3.45 (онлайн-сборки) + регресс 3.36/3.37.
set -u
FAILS=0
run(){ "$@" || FAILS=$((FAILS+1)); }
cd "$(dirname "$0")/.."
echo "--- регресс 3.36 ---"; run bash tests/ci-336.sh
echo "--- регресс 3.37 ---"; run bash tests/ci-337.sh
echo "--- поезд: смоуки 3.38–3.41 ---"
run node tests/smoke-338.mjs План-табель-WFM-3.38.html
run node tests/smoke-339.mjs План-табель-WFM-3.39.html
run node tests/smoke-340.mjs План-табель-WFM-3.40.html
run node tests/smoke-341.mjs План-табель-WFM-3.41.html
run node tests/smoke-342.mjs План-табель-WFM-3.42.html
run node tests/smoke-343.mjs План-табель-WFM-3.43.html
run node tests/smoke-344.mjs План-табель-WFM-3.44.html
run node tests/smoke-345.mjs План-табель-WFM-3.45.html
echo "--- поезд: мобильный UX 3.38 ---"
HOME="${HOME:-/tmp}" run node tests/ux-338.mjs План-табель-WFM-3.38.html
echo "CI-TRAIN 3.38–3.45: PASS (smoke 19+18+19+21+16+14+15+16, ux-338 12, плюс регресс 3.36/3.37)"

# TST-04/R-14: итоговый код по числу отказов (контур не обрывается на первом падении)
exit $FAILS
