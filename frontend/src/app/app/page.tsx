'use client';

import { useEffect, useState } from 'react';

// Where schools hosted by the provider live: <code>.<this domain> (e.g. dps.nextgenos.in). Override at build time with
// NEXT_PUBLIC_SCHOOLS_DOMAIN if the picker is served from another domain.
const KEY = 'erp_school_url';

function schoolsDomain() {
  return (process.env.NEXT_PUBLIC_SCHOOLS_DOMAIN || window.location.hostname).replace(/^www\./, '');
}
// "dps" → https://dps.nextgenos.in ; "erp.dpsschool.in" or a full https:// address is used as given.
function toUrl(input: string) {
  const v = input.trim().toLowerCase().replace(/\/+$/, '');
  if (!v) return null;
  if (/^https?:\/\//.test(v)) { try { const u = new URL(v); return u.protocol === 'https:' ? u.origin : null; } catch { return null; } }
  if (v.includes('.')) return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(v) ? `https://${v}` : null;
  return /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(v) ? `https://${v}.${schoolsDomain()}` : null;
}

// The school's sign-in page learns where this picker is, for its "Change school" link.
const withPicker = (url: string) => `${url}/login?picker=${encodeURIComponent(`${window.location.origin}/app`)}`;

/** The mobile apps start here: choose the school once, then every launch opens that school's address directly. */
export default function ChooseSchool() {
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const change = new URLSearchParams(window.location.search).has('change');
    let saved: string | null = null;
    try { saved = localStorage.getItem(KEY); } catch { /* storage blocked */ }
    if (saved && !change) { window.location.replace(withPicker(saved)); return; }
    if (saved) setCode(saved.replace(/^https:\/\//, '').replace(`.${schoolsDomain()}`, ''));
    setReady(true);
  }, []);

  async function go(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const url = toUrl(code);
    if (!url) return setErr('Enter your school code (for example dps) or your school\'s ERP address.');
    setBusy(true);
    try {
      // Only checks that the address answers; the school's own page takes over from there.
      await fetch(`${url}/api/health`, { mode: 'no-cors', cache: 'no-store' });
      try { localStorage.setItem(KEY, url); } catch { /* storage blocked: ask again next time */ }
      window.location.replace(withPicker(url));
    } catch {
      setBusy(false);
      setErr(`Could not reach ${url.replace('https://', '')}. Check the school code with your school, and that you are online.`);
    }
  }

  if (!ready) return <div className="min-h-screen grid place-items-center text-gray-500">Opening your school…</div>;
  return (
    <div className="min-h-screen grid place-items-center login-bg px-4">
      <form onSubmit={go} className="bg-white rounded-xl shadow-lg p-6 w-full max-w-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-full bg-brand-600 text-white grid place-items-center font-bold">SE</div>
          <div><h1 className="text-lg font-bold text-brand-700 leading-tight">School ERP</h1><p className="text-xs text-gray-500">Choose your school</p></div>
        </div>
        <div>
          <label className="label" htmlFor="code">School code</label>
          <input id="code" className="input" autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false}
            placeholder="e.g. dps" value={code} onChange={e => setCode(e.target.value)} />
          <p className="text-xs text-gray-500 mt-1">Your school gives you this code. You can also type your school&apos;s ERP address.</p>
        </div>
        {err && <div className="text-sm text-red-700 bg-red-50 rounded px-3 py-2">{err}</div>}
        <button className="btn btn-primary w-full" disabled={busy}>{busy ? 'Opening…' : 'Continue'}</button>
        <p className="text-xs text-gray-500">The app remembers your school. To switch later, use &quot;Change school&quot; on the sign-in screen.</p>
      </form>
    </div>
  );
}
