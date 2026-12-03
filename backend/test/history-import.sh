#!/usr/bin/env bash
# Moving three years of history from another ERP's Excel/CSV exports: students who left, past fee receipts, past marks.
B=${B:-localhost:5000/api}
C='Content-Type: application/json'
pass=0; fail=0
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
j(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(eval("(x=>"+process.argv[1]+")")(JSON.parse(s)))}catch(e){console.log("ERR:"+s.slice(0,200))}})' "$1"; }
check(){ if [ "$2" = "$3" ]; then echo "PASS  $1"; pass=$((pass+1)); else echo "FAIL  $1  (expected $3, got $2)"; fail=$((fail+1)); fi; }
HA="Authorization: Bearer $(curl -s -X POST $B/auth/login -H "$C" -d '{"username":"admin","password":"admin123"}' | j 'x.token')"
imp(){ # type file mode → commit result JSON
  local id; id=$(curl -s -X POST $B/imports/$1/preview -H "$HA" -F "file=@$2" -F "mode=${3:-skip}" | tee "$TMP/preview.json" | j 'x.batch_id')
  curl -s -X POST $B/imports/$1/commit -H "$HA" -H "$C" -d "{\"batch_id\":\"$id\",\"mode\":\"${3:-skip}\"}"; }

# Column headings as an old ERP might export them (not our template's).
cat > "$TMP/students.csv" <<'CSV'
Adm. No,Student Name,Class,Sec,Father Name,Student Status
HX-101,Old Student Left,Class 8,A,Father One,Left
HX-102,Old Student Passout,Class 8,A,Father Two,Pass Out
HX-103,Current Student,Class 8,A,Father Three,Active
CSV
check "students incl. those who left" "$(imp students "$TMP/students.csv" | j 'x.created')" 3
SL=$(curl -s "$B/students" -H "$HA" | j "x.find(s=>s.admission_no==='HX-101').id")
check "status kept" "$(curl -s "$B/students/$SL" -H "$HA" | j 'x.status')" left

cat > "$TMP/fees.csv" <<'CSV'
Receipt No.,Receipt Date,Adm No,Particulars,Month,Amount,Late Fee,Pay Mode,Cheque No,Bank Name
5001,05/04/2023,HX-101,Caution Money,Admission,5000,0,Cash,,
5001,05/04/2023,HX-101,Tuition Fee,Apr-Jun,9000,0,Cash,,
5320,12-Jul-2023,HX-101,Tuition Fee,Jul-Sep,9000,100,Cheque,445566,SBI
7002,10/04/2024,HX-102,Tuition Fee,Apr-Jun,9500,0,UPI,,
7003,10/04/2099,HX-102,Tuition Fee,Jul-Sep,9500,0,UPI,,
CSV
R=$(imp fee-payments "$TMP/fees.csv")
check "past receipts imported (future-dated line refused)" "$(echo "$R" | j 'x.created+"/"+x.failed')" "4/1"
check "re-importing the same file adds nothing" "$(imp fee-payments "$TMP/fees.csv" | j 'x.created')" 0
L=$(curl -s "$B/finance/ledger/$SL" -H "$HA")
check "ledger shows the old payments" "$(echo "$L" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const x=JSON.parse(s);const t=JSON.stringify(x);console.log(/OLD-5001/.test(t)&&/OLD-5320/.test(t))})')" true
check "receipt kept its date, cheque and fine" "$(curl -s "$B/finance/receipt/OLD-5320" -H "$HA" | j 'x.paid_on.slice(0,10)+"/"+x.cheque_no+"/"+x.fine')" "2023-07-12/445566/100"
check "filed under the session of its date" "$(curl -s "$B/fees/student/$SL" -H "$HA" | j 'x.filter(f=>f.receipt_no==="OLD-5320").map(f=>f.session).join()')" "$(curl -s $B/settings -H "$HA" | j '/^\d{4}-\d{4}$/.test(x.academic_year)?"2023-2024":"2023-24"')"
check "nothing left due on imported history" "$(curl -s "$B/finance/student-dues/$SL" -H "$HA" | j 'x.total_due')" 0

cat > "$TMP/marks.csv" <<'CSV'
Admission No,Exam Name,Academic Year,Subject,Obtained,Max Marks,Class
HX-101,Half Yearly,2023-24,Mathematics,78,100,Class 8 A
HX-101,Half Yearly,2023-24,Sanskrit,AB,100,Class 8 A
HX-102,Half Yearly,2023-24,Mathematics,91,100,Class 8 A
HX-102,Half Yearly,2023-24,Mathematics,120,100,Class 8 A
CSV
R=$(imp marks "$TMP/marks.csv")
check "past marks imported (duplicate row refused)" "$(echo "$R" | j 'x.created+"/"+x.failed')" "3/1"
EX=$(curl -s "$B/exams" -H "$HA" | j "x.find(e=>e.name==='Half Yearly 2023-24').id")
check "exam kept apart per session" "$([ -n "$EX" ] && echo yes)" yes
RC=$(curl -s "$B/exam/report-card?student_id=$SL&exam_id=$EX" -H "$HA")
check "old report card for a student who left" "$(echo "$RC" | j 'x.cards[0].subjects.map(s=>s.subject+":"+(s.exams[Object.keys(s.exams)[0]]?.grade==="AB"?"AB":s.total)).sort().join(",")')" "Mathematics:78,Sanskrit:AB"

echo "--- caution money refund for a student who left"
TD=$(node -e "console.log(new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'}))")
check "deposit from the old ERP found" "$(curl -s "$B/finance/caution/$SL" -H "$HA" | j 'x.deposited+"/"+x.refundable')" "5000/5000"
check "refund above the deposit refused" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$B/finance/caution/$SL/refund" -H "$HA" -H "$C" -d '{"amount":6000}')" 400
RF=$(curl -s -X POST "$B/finance/caution/$SL/refund" -H "$HA" -H "$C" -d "{\"amount\":4000,\"refund_date\":\"$TD\",\"mode\":\"cash\",\"reason\":\"Left school\"}" | j 'x.refund_no')
check "refund made" "$(echo "$RF" | grep -c '^RF-')" 1
check "only the rest can be refunded" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$B/finance/caution/$SL/refund" -H "$HA" -H "$C" -d '{"amount":1500}')/$(curl -s "$B/finance/caution/$SL" -H "$HA" | j 'x.refundable')" "400/1000"
check "refund in the fee ledger, balance unchanged" "$(curl -s "$B/finance/ledger/$SL" -H "$HA" | j "x.entries.some(e=>e.refund_no==='$RF')+'/'+x.totals.balance")" "true/0"
sleep 0.5
check "refund posted to accounts" "$(curl -s "$B/accounts/vouchers" -H "$HA" | j "(x.rows||x).some(v=>v.source_type==='fee_refund'&&v.status==='active')")" true
check "cheque refund needs the cheque number" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$B/finance/caution/$SL/refund" -H "$HA" -H "$C" -d '{"amount":100,"mode":"cheque"}')" 400
curl -s -X POST "$B/finance/refund/$RF/cancel" -H "$HA" -H "$C" -d '{"reason":"Entered by mistake"}' >/dev/null
check "cancelled refund gives the deposit back" "$(curl -s "$B/finance/caution/$SL" -H "$HA" | j 'x.refundable')" 5000
check "caution money report" "$(curl -s "$B/report/fee-caution-money?status=left&pending=1" -H "$HA" | j "x.rows.find(r=>r.admission_no==='HX-101').held")" 5000

echo "--- transfer certificate for students who already left"
SP=$(curl -s "$B/students" -H "$HA" | j "x.find(s=>s.admission_no==='HX-102').id")
check "TC for a student who left" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/stu/tc -H "$HA" -H "$C" -d "{\"student_id\":$SL,\"reason\":\"Shifted to another city\",\"leaving_date\":\"2024-03-31\",\"issue_date\":\"$TD\"}")" 201
check "TC for a student who passed out" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/stu/tc -H "$HA" -H "$C" -d "{\"student_id\":$SP,\"reason\":\"Passed Class 12\",\"leaving_date\":\"2025-03-31\",\"issue_date\":\"$TD\"}")" 201
check "student marked TC issued" "$(curl -s "$B/students/$SL" -H "$HA" | j 'x.status')" tc_issued

echo; echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
