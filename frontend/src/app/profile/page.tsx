'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Shell from '@/components/Shell';
import { api, clearSession, fmtDate } from '@/lib/api';
import { t } from '@/lib/i18n';

type Me = { id: number; username: string; role: string; baseRole?: string; roleName?: string; fullName: string; email?: string | null; linkedId?: number | null };

/** The signed-in person's own account: who they are, their child or staff record, and password / sign-out. */
export default function ProfilePage() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [record, setRecord] = useState<any>(null);
  useEffect(() => {
    api<Me>('/auth/me').then(m => {
      setMe(m);
      const base = m.baseRole || m.role;
      if (!m.linkedId) return;
      if (base === 'student' || base === 'parent') api<any>(`/students/${m.linkedId}`).then(setRecord).catch(() => {});
      else if (base === 'teacher') api<any>(`/teachers/${m.linkedId}`).then(setRecord).catch(() => {});
    }).catch(() => {});
  }, []);

  async function logout() {
    try {
      const { disableNotifications } = await import('@/components/Pwa');
      await disableNotifications().catch(() => {});
    } catch { /* not available */ }
    clearSession(); router.replace('/login');
  }

  const row = (label: string, value: any) => (value == null || value === '' ? null : (
    <div className="flex flex-wrap gap-x-3 py-1.5 border-b last:border-0"><div className="w-36 text-gray-500">{t(label)}</div><div className="font-medium break-all">{value}</div></div>
  ));
  const base = me?.baseRole || me?.role;
  const cls = record?.class_name ? `${record.class_name} ${record.class_section || record.section || ''}`.trim() : null;

  return (
    <Shell>
      <h1 className="text-xl font-bold text-brand-700 mb-4">{t('My Profile')}</h1>
      {me && (
        <div className="grid lg:grid-cols-2 gap-4 [&>*]:min-w-0 text-sm">
          <div className="card p-4">
            <h2 className="font-semibold text-brand-700 mb-2">{t('Account')}</h2>
            {row('Name', me.fullName)}
            {row('Username', me.username)}
            {row('Role', me.roleName || base)}
            {row('Email', me.email)}
            <div className="flex flex-wrap gap-2 mt-3">
              <Link href="/change-password" className="btn btn-primary">{t('Change Password')}</Link>
              <button onClick={logout} className="btn bg-red-600 text-white hover:bg-red-700">{t('Logout')}</button>
            </div>
          </div>
          {record && (base === 'student' || base === 'parent') && (
            <div className="card p-4">
              <h2 className="font-semibold text-brand-700 mb-2">{base === 'parent' ? t('Child') : t('Student')}</h2>
              {row('Name', record.full_name)}
              {row('Admission No', record.admission_no)}
              {row('Class', cls)}
              {row('Roll No', record.roll_no)}
              {row('Date of Birth', record.dob ? fmtDate(record.dob) : null)}
              {row("Father's Name", record.father_name)}
              {row("Mother's Name", record.mother_name)}
              {row('Contact', record.contact)}
              <p className="text-xs text-gray-500 mt-2">{t('To correct any of these details, please contact the school office.')}</p>
            </div>
          )}
          {record && base === 'teacher' && (
            <div className="card p-4">
              <h2 className="font-semibold text-brand-700 mb-2">{t('Staff Record')}</h2>
              {row('Name', record.full_name)}
              {row('Employee No', record.employee_no)}
              {row('Designation', record.designation)}
              {row('Department', record.department)}
              {row('Subject', record.subject)}
              {row('Official Email', record.official_email)}
              {row('Phone', record.phone)}
              <p className="text-xs text-gray-500 mt-2">{t('To correct any of these details, please contact the school office.')}</p>
            </div>
          )}
        </div>
      )}
    </Shell>
  );
}
