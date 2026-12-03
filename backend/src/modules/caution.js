// Caution money (refundable security deposit): what each student deposited (from receipts of refundable fee heads,
// including those brought from an old ERP), what was refunded, and the refund itself with a numbered refund slip.
// Usually done when a student leaves, before the transfer certificate.
const { db, ROLES, auth, role, safe, today, isDate, num, registerReport } = require('./_kit');
const { roleInArea } = require('../utils/permissions');

db.exec(`
  CREATE TABLE IF NOT EXISTS fin_refunds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    refund_no TEXT UNIQUE NOT NULL,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    amount REAL NOT NULL CHECK (amount > 0),
    refund_date TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'cash',
    reference TEXT,
    reason TEXT,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cancelled_at TEXT,
    cancel_reason TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_fin_refunds_student ON fin_refunds(student_id);
`);

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const err = (status, message) => Object.assign(new Error(message), { status });
const MODES = ['cash', 'cheque', 'online'];

// Refundable fee heads: those marked "Refundable" in Fee Categories, plus any named like a caution / security deposit
// (so deposits brought from an old ERP count without setting anything up).
const REFUNDABLE_NAME = /caution|security\s*deposit|refundable/i;
function refundableHeads() {
  const marked = db.prepare("SELECT name, data FROM masters WHERE type = 'fee-heads'").all()
    .filter(r => { try { return JSON.parse(r.data || '{}').is_refundable === 'Yes'; } catch { return false; } }).map(r => r.name.toLowerCase());
  return (head) => !!head && (REFUNDABLE_NAME.test(head) || marked.includes(String(head).toLowerCase()));
}

function summary(studentId) {
  const isRefundable = refundableHeads();
  const deposits = db.prepare(`SELECT p.receipt_no, p.paid_on, p.amount, f.head, f.term, f.session FROM fee_payments p JOIN fees f ON f.id = p.fee_id
    WHERE p.student_id = ? AND p.reversed = 0 AND p.amount > 0 ORDER BY p.paid_on`).all(studentId).filter(d => isRefundable(d.head))
    .map(d => ({ ...d, date: localDay(d.paid_on) }));
  const refunds = db.prepare('SELECT * FROM fin_refunds WHERE student_id = ? ORDER BY refund_date, id').all(studentId);
  const deposited = round2(deposits.reduce((a, d) => a + d.amount, 0));
  const refunded = round2(refunds.filter(r => !r.cancelled_at).reduce((a, r) => a + r.amount, 0));
  const dues = round2(db.prepare('SELECT COALESCE(SUM(amount - paid), 0) AS d FROM fees WHERE student_id = ? AND ROUND(amount - paid, 2) > 0').get(studentId).d);
  return { deposits, refunds, deposited, refunded, refundable: round2(deposited - refunded), dues };
}
const localDay = (iso) => (iso && iso.length > 10 ? db.prepare("SELECT date(?, 'localtime') AS d").get(iso).d : iso);

function nextRefundNo() {
  db.prepare("INSERT INTO fin_counters (name, value) VALUES ('refund', 1) ON CONFLICT(name) DO UPDATE SET value = value + 1").run();
  return `RF-${String(db.prepare("SELECT value FROM fin_counters WHERE name = 'refund'").get().value).padStart(6, '0')}`;
}
const studentRow = (id) => db.prepare(`SELECT s.id, s.admission_no, s.full_name, s.father_name, s.status, s.status_date, c.name AS class_name, c.section AS class_section
  FROM students s LEFT JOIN classes c ON c.id = s.class_id WHERE s.id = ?`).get(id);

const h = {
  get(req, res) {
    const st = studentRow(req.params.studentId);
    if (!st) throw err(404, 'Student not found');
    res.json({ student: st, ...summary(st.id) });
  },
  refund(req, res) {
    const st = studentRow(req.params.studentId);
    if (!st) throw err(404, 'Student not found');
    const b = req.body || {};
    const amount = round2(num(b.amount));
    const date = b.refund_date || today();
    const mode = MODES.includes(b.mode) ? b.mode : 'cash';
    if (!(amount > 0)) throw err(400, 'Enter the amount to refund');
    if (!isDate(date)) throw err(400, 'Refund date must be YYYY-MM-DD');
    if (date > today()) throw err(400, 'Refund date cannot be in the future');
    if (mode !== 'cash' && !String(b.reference || '').trim()) throw err(400, mode === 'cheque' ? 'Enter the cheque number' : 'Enter the transaction reference');
    const out = db.transaction(() => {
      const s = summary(st.id);
      if (!(s.deposited > 0)) throw err(400, 'No caution money / security deposit was received from this student');
      if (amount > s.refundable) throw err(400, `Only ₹${s.refundable} of the deposit is left to refund`);
      const refundNo = nextRefundNo();
      db.prepare(`INSERT INTO fin_refunds (refund_no, student_id, amount, refund_date, mode, reference, reason, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(refundNo, st.id, amount, date, mode, String(b.reference || '').trim().slice(0, 100) || null, String(b.reason || '').trim().slice(0, 300) || null, req.user.id);
      return { refund_no: refundNo, amount, refundable_left: round2(s.refundable - amount) };
    })();
    res.status(201).json(out);
  },
  slip(req, res) {
    const r = db.prepare(`SELECT r.*, u.full_name AS created_by_name FROM fin_refunds r LEFT JOIN users u ON u.id = r.created_by WHERE r.refund_no = ?`).get(req.params.no);
    if (!r) throw err(404, 'Refund not found');
    const school = db.prepare('SELECT school_name, address, phone, email, logo_url FROM school_settings WHERE id = 1').get();
    res.json({ ...r, student: studentRow(r.student_id), school, ...summary(r.student_id) });
  },
  cancel(req, res) {
    const r = db.prepare('SELECT * FROM fin_refunds WHERE refund_no = ?').get(req.params.no);
    if (!r) throw err(404, 'Refund not found');
    if (r.cancelled_at) throw err(400, 'This refund is already cancelled');
    const reason = String(req.body?.reason || '').trim();
    if (!reason) throw err(400, 'Give a reason for cancelling the refund');
    db.prepare('UPDATE fin_refunds SET cancelled_at = ?, cancel_reason = ? WHERE id = ?').run(new Date().toISOString(), reason.slice(0, 300), r.id);
    res.json({ ok: true });
  },
};

registerReport({
  key: 'fee-caution-money', title: 'Caution Money (Security Deposits)', group: 'Finance', roles: ROLES.ADMIN,
  description: 'Deposits received, refunded and still held, per student. Choose "Left / passed out" to see refunds still to be paid.',
  params: [
    { name: 'status', label: 'Students', type: 'select', options: [{ value: 'left', label: 'Left / passed out / TC issued' }, { value: 'active', label: 'Studying' }] },
    { name: 'pending', label: 'Show', type: 'select', options: [{ value: '1', label: 'Only with deposit still held' }] },
  ],
  columns: [
    { key: 'admission_no', label: 'Adm No' }, { key: 'full_name', label: 'Student' }, { key: 'class', label: 'Class' }, { key: 'status', label: 'Status' },
    { key: 'deposited', label: 'Deposited', type: 'money', total: true }, { key: 'refunded', label: 'Refunded', type: 'money', total: true },
    { key: 'held', label: 'Still Held', type: 'money', total: true }, { key: 'dues', label: 'Fee Dues', type: 'money', total: true },
  ],
  run: (p) => {
    const isRefundable = refundableHeads();
    const heads = [...new Set(db.prepare('SELECT DISTINCT head FROM fees WHERE head IS NOT NULL').all().map(r => r.head))].filter(isRefundable);
    if (!heads.length) return [];
    const ids = db.prepare(`SELECT DISTINCT f.student_id FROM fees f JOIN students s ON s.id = f.student_id
      WHERE f.head IN (${heads.map(() => '?').join(',')}) AND (? = '' OR (? = 'active') = (COALESCE(s.status, 'active') = 'active'))`)
      .all(...heads, p.status || '', p.status || '').map(r => r.student_id);
    return ids.map(id => {
      const st = studentRow(id), s = summary(id);
      return { admission_no: st.admission_no, full_name: st.full_name, class: [st.class_name, st.class_section].filter(Boolean).join(' '),
        status: (st.status || 'active').replace('_', ' '), deposited: s.deposited, refunded: s.refunded, held: s.refundable, dues: s.dues };
    }).filter(r => r.deposited > 0 && (p.pending !== '1' || r.held > 0)).sort((a, b) => String(a.full_name).localeCompare(b.full_name));
  },
});

// Refunds pay out money, so they need full Fees & Finance access, as collecting fees does.
function financeAdmin(req, res, next) {
  if (req.user.perms && roleInArea(req.user.perms, 'finance') !== 'admin') return res.status(403).json({ error: 'Refunds need full Fees & Finance access', code: 'AREA_DENIED' });
  next();
}

function register(router) {
  const A = [auth, role(...ROLES.ADMIN), financeAdmin];
  router.get('/finance/caution/:studentId', ...A, safe(h.get));
  router.post('/finance/caution/:studentId/refund', ...A, safe(h.refund));
  router.get('/finance/refund/:no', ...A, safe(h.slip));
  router.post('/finance/refund/:no/cancel', ...A, safe(h.cancel));
}

module.exports = { register, summary, refundableHeads };
