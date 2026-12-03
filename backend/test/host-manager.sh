#!/usr/bin/env bash
# erp-host (multi-school server manager) without touching the system: files it writes, and what it refuses.
set -u
cd "$(dirname "$0")/.."
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
export ERP_HOST_ROOT="$TMP" ERP_HOST_DRY=1 ERP_HOST_APP="$(cd .. && pwd)"
H="node ../hosting/erp-host.js"
pass=0; fail=0
check(){ if [ "$2" = "$3" ]; then echo "PASS  $1"; pass=$((pass+1)); else echo "FAIL  $1  (expected $3, got $2)"; fail=$((fail+1)); fi; }
$H init --base schools.test >/dev/null
$H add dps --name "Delhi Public School" --email Office@DPS.test --domain erp.dps.test >/dev/null
$H add sps --name "St Paul" >/dev/null
check "separate folders and ports" "$(grep ^PORT= $TMP/schools/dps/school.env)/$(grep ^PORT= $TMP/schools/sps/school.env)" "PORT=4101/PORT=4102"
check "own database per school" "$(grep -c "schools/dps/data/school.sqlite" $TMP/schools/dps/school.env)" 1
check "licence email preset" "$(grep ^LICENSE_EMAIL= $TMP/schools/dps/school.env)" "LICENSE_EMAIL=office@dps.test"
check "settings file private" "$(stat -c %a $TMP/schools/dps/school.env)" 600
check "both addresses routed to the school" "$(grep -c 'dps.schools.test, erp.dps.test {' $TMP/Caddyfile.schools)" 1
check "biometric stays on http" "$(grep -c 'http://dps.schools.test, http://erp.dps.test {' $TMP/Caddyfile.schools)" 1
check "bad code refused" "$($H add Bad_Code --name x >/dev/null 2>&1; echo $?)" 1
check "duplicate refused" "$($H add dps --name x >/dev/null 2>&1; echo $?)" 1
check "domain used twice refused" "$($H domain sps erp.dps.test >/dev/null 2>&1; echo $?)" 1
$H domain sps erp.stpaul.test >/dev/null
check "domain attached" "$(grep -c 'sps.schools.test, erp.stpaul.test {' $TMP/Caddyfile.schools)/$(grep ^PUBLIC_URL= $TMP/schools/sps/school.env)" "1/PUBLIC_URL=https://erp.stpaul.test"
$H stop sps >/dev/null
check "stopped school not served" "$(grep -c 'sps.schools.test' $TMP/Caddyfile.schools)" 0
$H start sps >/dev/null; $H remove sps >/dev/null
check "removed school archived, not deleted" "$(ls $TMP/archive | grep -c '^sps-')/$(grep -c sps.schools.test $TMP/Caddyfile.schools)" "1/0"
check "managed settings protected" "$($H env dps DB_PATH=/x >/dev/null 2>&1; echo $?)" 1
echo; echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
