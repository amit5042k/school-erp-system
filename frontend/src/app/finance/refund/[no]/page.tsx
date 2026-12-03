'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import { api, fmtDate, fmtMoney } from '@/lib/api';
import { Flash, Letterhead, amountInWords, useFlash } from '../../_ui';

type Slip = {
  refund_no: string; refund_date: string; amount: number; mode: string; reference?: string; reason?: string; cancelled_at?: string; cancel_reason?: string;
  created_by_name?: string; student: any; school: any; deposited: number; refunded: number; refundable: number;
};

/** Printable caution money refund slip, signed by the receiver. */
export default function RefundSlip({ params }: { params: { no: string } }) {
  const no = decodeURIComponent(params.no);
  const [r, setR] = useState<Slip | null>(null);
  const { msg, flash } = useFlash();
  const load = () => api<Slip>(`/finance/refund/${encodeURIComponent(no)}`).then(setR).catch(e => flash(e.message, false));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [no]);
  async function cancel() {
    const reason = prompt('Reason for cancelling this refund (the deposit becomes refundable again):');
    if (!reason) return;
    try { await api(`/finance/refund/${encodeURIComponent(no)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }); flash('Refund cancelled.'); load(); }
    catch (e: any) { flash(e.message, false); }
  }
  return (
    <Shell>
      <div className="flex flex-wrap gap-2 mb-3 no-print">
        <button className="btn btn-primary" onClick={() => window.print()}>Print</button>
        {r && <Link className="btn bg-gray-200" href={`/finance/caution?student_id=${r.student?.id}`}>Back to Caution Money</Link>}
        {r && !r.cancelled_at && <button className="btn bg-red-600 text-white hover:bg-red-700" onClick={cancel}>Cancel refund</button>}
      </div>
      <Flash msg={msg} />
      {r && (
        <div className="card p-4 sm:p-6 max-w-3xl mx-auto text-sm">
          <Letterhead school={r.school} title="Caution Money Refund" />
          {r.cancelled_at && <div className="text-center text-red-700 font-bold border border-red-300 rounded py-1 mb-3">CANCELLED{r.cancel_reason ? ` — ${r.cancel_reason}` : ''}</div>}
          <div className="grid sm:grid-cols-2 print:grid-cols-2 gap-x-6 gap-y-1 mb-4">
            <div><span className="text-gray-500">Refund No:</span> <b>{r.refund_no}</b></div>
            <div><span className="text-gray-500">Date:</span> {fmtDate(r.refund_date)}</div>
            <div><span className="text-gray-500">Student:</span> <b>{r.student?.full_name}</b></div>
            <div><span className="text-gray-500">Admission No:</span> {r.student?.admission_no}</div>
            <div><span className="text-gray-500">Father:</span> {r.student?.father_name || '—'}</div>
            <div><span className="text-gray-500">Class:</span> {[r.student?.class_name, r.student?.class_section].filter(Boolean).join(' ') || '—'}</div>
            <div><span className="text-gray-500">Paid by:</span> {r.mode}{r.reference ? ` (${r.reference})` : ''}</div>
            {r.reason && <div><span className="text-gray-500">Reason:</span> {r.reason}</div>}
          </div>
          <div className="border rounded p-3 mb-4">
            <div className="flex justify-between text-base"><span>Caution money refunded</span><b>{fmtMoney(r.amount)}</b></div>
            <div className="text-xs text-gray-600 mt-1">{amountInWords(r.amount)}</div>
            <div className="text-xs text-gray-600 mt-2">Deposited {fmtMoney(r.deposited)} · refunded in all {fmtMoney(r.refunded)} · still held {fmtMoney(r.refundable)}</div>
          </div>
          <div className="grid grid-cols-2 gap-6 mt-12 text-center text-xs">
            <div className="border-t pt-1">Received by (parent / guardian)</div>
            <div className="border-t pt-1">Accountant{r.created_by_name ? ` (${r.created_by_name})` : ''}</div>
          </div>
        </div>
      )}
    </Shell>
  );
}
