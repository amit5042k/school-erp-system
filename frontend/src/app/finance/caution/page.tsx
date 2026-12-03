'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Shell from '@/components/Shell';
import { api, fmtDate, fmtMoney, localDate } from '@/lib/api';
import { Flash, PageTitle, StudentPicker, useFlash } from '../_ui';

type Summary = {
  student: { id: number; admission_no: string; full_name: string; status?: string; class_name?: string; class_section?: string };
  deposits: { receipt_no: string; date: string; amount: number; head: string; session: string }[];
  refunds: { refund_no: string; refund_date: string; amount: number; mode: string; reference?: string; reason?: string; cancelled_at?: string }[];
  deposited: number; refunded: number; refundable: number; dues: number;
};

/** Caution money (security deposit): what a student deposited and the refund, usually when they leave. */
export default function CautionMoneyPage({ searchParams }: { searchParams: { student_id?: string } }) {
  const router = useRouter();
  const [studentId, setStudentId] = useState(searchParams.student_id || '');
  const [s, setS] = useState<Summary | null>(null);
  const [form, setForm] = useState({ amount: '', refund_date: localDate(), mode: 'cash', reference: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const { msg, flash } = useFlash();
  const load = (id = studentId) => {
    if (!id) { setS(null); return; }
    api<Summary>(`/finance/caution/${id}`).then(x => { setS(x); setForm(f => ({ ...f, amount: x.refundable > 0 ? String(x.refundable) : '' })); }).catch(e => flash(e.message, false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [studentId]);

  async function refund(e: React.FormEvent) {
    e.preventDefault();
    if (!s) return;
    if (s.dues > 0 && !confirm(`${s.student.full_name} still has fee dues of ${fmtMoney(s.dues)}. Refund the deposit anyway?`)) return;
    setBusy(true);
    try {
      const r = await api<{ refund_no: string }>(`/finance/caution/${s.student.id}/refund`, { method: 'POST', body: JSON.stringify({ ...form, amount: Number(form.amount) }) });
      router.push(`/finance/refund/${encodeURIComponent(r.refund_no)}`);
    } catch (ex: any) { flash(ex.message, false); setBusy(false); }
  }
  const set = (k: string) => (e: any) => setForm(f => ({ ...f, [k]: e.target.value }));

  return (
    <Shell>
      <PageTitle crumb="Caution Money" title="Caution Money / Security Deposit"
        sub="Deposits come from receipts of refundable fee heads (Fee Categories › Refundable, or any head named Caution Money / Security Deposit), including receipts brought from the old ERP." />
      <Flash msg={msg} />
      <div className="card p-4 mb-4 grid md:grid-cols-3 gap-3 text-sm">
        <StudentPicker value={studentId} onChange={setStudentId} />
      </div>
      {s && (
        <div className="grid lg:grid-cols-2 gap-4 [&>*]:min-w-0 text-sm">
          <div className="card p-4">
            <h2 className="font-semibold text-brand-700 mb-2">{s.student.full_name} <span className="text-gray-500 font-normal">({s.student.admission_no}{s.student.status && s.student.status !== 'active' ? `, ${s.student.status.replace('_', ' ')}` : ''})</span></h2>
            <div className="grid grid-cols-2 gap-2 mb-3">
              <div className="rounded bg-brand-50 p-2"><div className="text-xs text-gray-500">Deposited</div><div className="font-semibold">{fmtMoney(s.deposited)}</div></div>
              <div className="rounded bg-brand-50 p-2"><div className="text-xs text-gray-500">Refunded</div><div className="font-semibold">{fmtMoney(s.refunded)}</div></div>
              <div className="rounded bg-green-50 p-2"><div className="text-xs text-gray-500">Still held (refundable)</div><div className="font-semibold text-green-800">{fmtMoney(s.refundable)}</div></div>
              <div className={`rounded p-2 ${s.dues > 0 ? 'bg-red-50' : 'bg-gray-50'}`}><div className="text-xs text-gray-500">Fee dues</div><div className={`font-semibold ${s.dues > 0 ? 'text-red-700' : ''}`}>{fmtMoney(s.dues)}</div></div>
            </div>
            <div className="overflow-x-auto"><table className="table text-xs">
              <thead><tr><th>Date</th><th>Receipt / Refund</th><th>Fee head</th><th className="text-right">Amount</th></tr></thead>
              <tbody>
                {s.deposits.map(d => <tr key={d.receipt_no + d.head}><td>{fmtDate(d.date)}</td><td><Link className="text-brand-600 underline" href={`/finance/receipt/${encodeURIComponent(d.receipt_no)}`}>{d.receipt_no}</Link></td><td>{d.head} ({d.session})</td><td className="text-right">{fmtMoney(d.amount)}</td></tr>)}
                {s.refunds.map(r => <tr key={r.refund_no} className={r.cancelled_at ? 'line-through text-gray-400' : ''}><td>{fmtDate(r.refund_date)}</td><td><Link className="text-brand-600 underline" href={`/finance/refund/${encodeURIComponent(r.refund_no)}`}>{r.refund_no}</Link></td><td>Refund ({r.mode}){r.cancelled_at ? ' — cancelled' : ''}</td><td className="text-right">−{fmtMoney(r.amount)}</td></tr>)}
                {!s.deposits.length && <tr><td colSpan={4} className="text-center py-3 text-gray-500">No caution money / security deposit received from this student.</td></tr>}
              </tbody>
            </table></div>
          </div>
          <form onSubmit={refund} className="card p-4 space-y-3">
            <h2 className="font-semibold text-brand-700">Refund</h2>
            {s.refundable > 0 ? <>
              {s.dues > 0 && <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded px-3 py-2">Fee dues of {fmtMoney(s.dues)} are still unpaid. Collect them first, or refund less.</div>}
              <div className="grid sm:grid-cols-2 gap-3">
                <div><label className="label">Amount *</label><input className="input" type="number" min={1} step="0.01" max={s.refundable} required value={form.amount} onChange={set('amount')} /></div>
                <div><label className="label">Date *</label><input className="input" type="date" required max={localDate()} value={form.refund_date} onChange={set('refund_date')} /></div>
                <div><label className="label">Paid by</label><select className="input" value={form.mode} onChange={set('mode')}><option value="cash">Cash</option><option value="cheque">Cheque</option><option value="online">Bank transfer / UPI</option></select></div>
                <div><label className="label">{form.mode === 'cheque' ? 'Cheque No *' : form.mode === 'online' ? 'Transaction ref *' : 'Reference'}</label><input className="input" required={form.mode !== 'cash'} value={form.reference} onChange={set('reference')} /></div>
              </div>
              <div><label className="label">Reason</label><input className="input" placeholder="e.g. Left school, TC issued" value={form.reason} onChange={set('reason')} /></div>
              <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Refund and print slip'}</button>
            </> : <p className="text-gray-600">{s.deposited > 0 ? 'The whole deposit has been refunded.' : 'Nothing to refund.'}</p>}
            <p className="text-xs text-gray-500">For a student leaving, issue the transfer certificate on <Link className="underline" href="/students/tc">Transfer Certificate</Link>.</p>
          </form>
        </div>
      )}
    </Shell>
  );
}
