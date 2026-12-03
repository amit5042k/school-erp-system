#!/usr/bin/env node
/**
 * School ERP multi-school host manager (run on the VPS as root, e.g. `sudo erp-host list`).
 *
 * One server runs many schools. Each school has its own database, uploads, backups (daily and before every update),
 * login secret and licence, in /srv/erp/schools/<code>/, and its own small API process (systemd erp-school@<code>).
 * All schools share one website process (erp-web) and Caddy, which serves https://<code>.<base-domain> and any
 * domain the school brings, with certificates issued automatically.
 *
 *   erp-host init --base nextgenos.in [--licence-server https://nextgenos.in]
 *   erp-host add <code> --name "School Name" [--email registered@school.in] [--domain erp.school.in] [--issuer]
 *   erp-host domain <code> <domain>            attach a domain (the school points it at this server first)
 *   erp-host domain <code> --remove <domain>
 *   erp-host list
 *   erp-host start|stop|restart <code|all>
 *   erp-host backup <code|all>                 a database copy now (daily ones run by themselves)
 *   erp-host update                            fetch the new version, build, restart every school (each backs up first)
 *   erp-host remove <code>                     stop serving a school; its data is moved to /srv/erp/archive, never deleted
 *   erp-host env <code> KEY=value [...]        set a setting for one school (e.g. SMS keys), then restart it
 *
 * ERP_HOST_ROOT (default /srv/erp) moves everything; ERP_HOST_DRY=1 writes files but runs no system commands (tests).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = process.env.ERP_HOST_ROOT || '/srv/erp';
const DRY = process.env.ERP_HOST_DRY === '1';
const APP = process.env.ERP_HOST_APP || path.join(ROOT, 'app');                // the git checkout
const SCHOOLS = path.join(ROOT, 'schools');
const ARCHIVE = path.join(ROOT, 'archive');
const CONFIG = path.join(ROOT, 'hosting.json');
const CADDY_FILE = path.join(ROOT, 'Caddyfile.schools');
const WEB_PORT = 3000, FIRST_PORT = 4101;
// The app is an npm workspace: dependencies (better-sqlite3, next) are installed at its top level.
const sqlite = () => require(require.resolve('better-sqlite3', { paths: [path.join(APP, 'backend'), APP] }));

const die = (msg) => { console.error(`erp-host: ${msg}`); process.exit(1); };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const config = () => readJson(CONFIG, null) || die(`not set up yet: run "erp-host init --base <your-domain>" first`);
const writeConfig = (c) => { fs.mkdirSync(ROOT, { recursive: true }); fs.writeFileSync(CONFIG, JSON.stringify(c, null, 2) + '\n'); };
const sh = (cmd, args, opts = {}) => {
  if (DRY) { console.log(`[dry] ${cmd} ${args.join(' ')}`); return ''; }
  return execFileSync(cmd, args, { stdio: opts.quiet ? 'pipe' : 'inherit', encoding: 'utf8', ...opts });
};
const shOk = (cmd, args) => { try { sh(cmd, args, { quiet: true }); return true; } catch { return false; } };
const CODE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const normDomain = (d) => String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '');

function args(list) {
  const out = { _: [] };
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a.startsWith('--')) { const k = a.slice(2); const v = list[i + 1] && !list[i + 1].startsWith('--') ? list[++i] : true; out[k] = v; }
    else out._.push(a);
  }
  return out;
}

const schoolDir = (code) => path.join(SCHOOLS, code);
const envFile = (code) => path.join(schoolDir(code), 'school.env');
const metaFile = (code) => path.join(schoolDir(code), 'school.json');
function schools() {
  if (!fs.existsSync(SCHOOLS)) return [];
  return fs.readdirSync(SCHOOLS).filter(c => fs.existsSync(metaFile(c))).sort().map(c => ({ code: c, ...readJson(metaFile(c), {}) }));
}
const school = (code) => { const s = schools().find(x => x.code === code); if (!s) die(`no school "${code}" (see erp-host list)`); return s; };
const hostsOf = (s, c) => [`${s.code}.${c.base}`, ...(s.domains || [])];

function readEnv(code) {
  const env = {};
  for (const line of (fs.existsSync(envFile(code)) ? fs.readFileSync(envFile(code), 'utf8') : '').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}
function writeEnv(code, env) {
  const body = Object.entries(env).map(([k, v]) => `${k}=${String(v).replace(/\n/g, ' ')}`).join('\n') + '\n';
  fs.writeFileSync(envFile(code), body, { mode: 0o600 });
}
const chown = (p) => { if (!DRY) shOk('chown', ['-R', 'erp:erp', p]); };

// Caddy: every school's addresses → its API process for /api and /iclock, the shared website for the rest.
// Biometric devices often push over plain http, so /iclock is answered on http too; everything else goes to https.
function writeCaddy() {
  const c = config();
  const blocks = schools().filter(s => !s.stopped).map(s => {
    const hosts = hostsOf(s, c);
    return `# ${s.name} (${s.code})
${hosts.join(', ')} {
\tencode gzip
\t@api path /api /api/* /iclock /iclock/*
\thandle @api {
\t\treverse_proxy 127.0.0.1:${s.port}
\t}
\thandle {
\t\treverse_proxy 127.0.0.1:${WEB_PORT}
\t}
}
${hosts.map(h => `http://${h}`).join(', ')} {
\t@iclock path /iclock /iclock/*
\thandle @iclock {
\t\treverse_proxy 127.0.0.1:${s.port}
\t}
\thandle {
\t\tredir https://{host}{uri} 308
\t}
}
`;
  });
  fs.writeFileSync(CADDY_FILE, `# Written by erp-host; do not edit by hand.\n\n${blocks.join('\n')}`);
  if (!shOk('caddy', ['validate', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile']) && !DRY) die('the new Caddy configuration is invalid; nothing was reloaded');
  sh('systemctl', ['reload', 'caddy']);
}

const cmds = {
  init(a) {
    const base = normDomain(a.base);
    if (!DOMAIN.test(base)) die('give your base domain: erp-host init --base nextgenos.in');
    const cur = readJson(CONFIG, {});
    writeConfig({ ...cur, base, licence_server: a['licence-server'] || cur.licence_server || `https://${base}`, shared_env: cur.shared_env || {} });
    fs.mkdirSync(SCHOOLS, { recursive: true }); fs.mkdirSync(ARCHIVE, { recursive: true });
    if (!fs.existsSync(CADDY_FILE)) fs.writeFileSync(CADDY_FILE, '# Written by erp-host; do not edit by hand.\n');
    console.log(`Ready. Schools will be at https://<code>.${base}. Point a wildcard DNS record *.${base} at this server.`);
  },

  add(a) {
    const c = config();
    const code = String(a._[1] || '').toLowerCase();
    if (!CODE.test(code)) die('school code: lowercase letters, digits and dashes, e.g. dps or st-marys');
    if (['www', 'api', 'app', 'mail', 'admin'].includes(code)) die(`"${code}" is reserved; choose another code`);
    if (fs.existsSync(schoolDir(code))) die(`school "${code}" already exists`);
    const name = typeof a.name === 'string' ? a.name.trim() : '';
    if (!name) die('give the school name: --name "Delhi Public School"');
    const email = typeof a.email === 'string' ? a.email.trim().toLowerCase() : '';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) die('--email must be the registered email address');
    const domain = a.domain ? normDomain(a.domain) : null;
    if (domain && !DOMAIN.test(domain)) die('--domain should look like erp.yourschool.in');
    const port = Math.max(FIRST_PORT - 1, ...schools().map(s => s.port)) + 1;
    const dir = schoolDir(code);
    for (const d of ['data', 'uploads', 'backups']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    const password = crypto.randomBytes(9).toString('base64url');
    const url = `https://${domain || `${code}.${c.base}`}`;
    writeEnv(code, {
      ...c.shared_env,
      NODE_ENV: 'production', TZ: 'Asia/Kolkata', PORT: port,
      DB_PATH: path.join(dir, 'data', 'school.sqlite'), UPLOAD_DIR: path.join(dir, 'uploads'), BACKUP_DIR: path.join(dir, 'backups'),
      SCHOOL_NAME: name, ADMIN_PASSWORD: password, PUBLIC_URL: url, CORS_ORIGIN: url,
      ...(a.issuer ? { LICENSE_ISSUER: 'true' } : { LICENSE_SERVER_URL: c.licence_server, ...(email ? { LICENSE_EMAIL: email } : {}) }),
    });
    fs.writeFileSync(metaFile(code), JSON.stringify({ name, port, email: email || null, domains: domain ? [domain] : [], issuer: !!a.issuer, added_at: new Date().toISOString() }, null, 2) + '\n');
    chown(dir);
    sh('systemctl', ['enable', '--now', `erp-school@${code}`]);
    writeCaddy();
    console.log(`\nAdded ${name}.
  Address:      ${url}${domain ? `  (and https://${code}.${c.base})` : ''}
  Sign in:      admin / ${password}   (must be changed at first sign-in)
  Licence:      ${a.issuer ? 'this is the licence server' : email ? `activates by itself with ${email} once it is on your Licences page` : 'the school enters its registered email on its Licence page'}${domain ? `\n  DNS:          the school points ${domain} (CNAME) to ${code}.${c.base}` : ''}`);
  },

  domain(a) {
    const c = config();
    const s = school(String(a._[1] || ''));
    const meta = readJson(metaFile(s.code), {});
    if (a.remove) {
      const d = normDomain(a.remove);
      meta.domains = (meta.domains || []).filter(x => x !== d);
    } else {
      const d = normDomain(a._[2]);
      if (!DOMAIN.test(d)) die('give the domain: erp-host domain <code> erp.yourschool.in');
      const taken = schools().find(x => (x.domains || []).includes(d) || `${x.code}.${c.base}` === d);
      if (taken) die(`${d} is already used by ${taken.code}`);
      meta.domains = [...(meta.domains || []), d];
      const env = readEnv(s.code);
      env.PUBLIC_URL = env.CORS_ORIGIN = `https://${d}`;
      writeEnv(s.code, env);
      console.log(`The school must point ${d} (CNAME record) to ${s.code}.${c.base} for the certificate to be issued.`);
    }
    fs.writeFileSync(metaFile(s.code), JSON.stringify(meta, null, 2) + '\n');
    writeCaddy();
    sh('systemctl', ['restart', `erp-school@${s.code}`]);
    console.log(`${s.code}: ${hostsOf({ ...s, ...meta }, c).join(', ')}`);
  },

  list() {
    const c = config();
    const rows = schools().map(s => {
      const active = DRY ? '?' : (shOk('systemctl', ['is-active', '--quiet', `erp-school@${s.code}`]) ? 'running' : 'STOPPED');
      let students = '?', lastBackup = '—';
      try {
        const Database = sqlite();
        const db = new Database(path.join(schoolDir(s.code), 'data', 'school.sqlite'), { readonly: true, fileMustExist: true });
        students = db.prepare("SELECT COUNT(*) c FROM students WHERE COALESCE(status, 'active') = 'active'").get().c;
        db.close();
      } catch { /* not started yet */ }
      try {
        const bdir = path.join(schoolDir(s.code), 'backups');
        const b = fs.readdirSync(bdir).filter(f => f.endsWith('.sqlite'))
          .map(f => [f, fs.statSync(path.join(bdir, f)).mtimeMs]).sort((x, y) => x[1] - y[1]).pop()?.[0];
        if (b) lastBackup = b;
      } catch { /* none */ }
      return [s.code, s.name, hostsOf(s, c).join(' '), s.port, active, students, lastBackup];
    });
    if (!rows.length) return console.log('No schools yet. Add one with: erp-host add <code> --name "School Name"');
    const head = ['CODE', 'SCHOOL', 'ADDRESSES', 'PORT', 'STATE', 'STUDENTS', 'LATEST BACKUP'];
    const w = head.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i]).length)));
    for (const r of [head, ...rows]) console.log(r.map((v, i) => String(v).padEnd(w[i])).join('  '));
  },

  start(a) { each(a, (s) => { setMeta(s.code, { stopped: false }); sh('systemctl', ['enable', '--now', `erp-school@${s.code}`]); }); writeCaddy(); },
  stop(a) { each(a, (s) => { setMeta(s.code, { stopped: true }); sh('systemctl', ['disable', '--now', `erp-school@${s.code}`]); }); writeCaddy(); },
  restart(a) { each(a, (s) => sh('systemctl', ['restart', `erp-school@${s.code}`])); },

  backup(a) {
    each(a, (s) => {
      const dir = path.join(schoolDir(s.code), 'backups');
      const d = new Date(), p = (n) => String(n).padStart(2, '0');
      const file = path.join(dir, `school-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.sqlite`);
      const Database = sqlite();
      const db = new Database(path.join(schoolDir(s.code), 'data', 'school.sqlite'), { fileMustExist: true });
      try { db.prepare('VACUUM INTO ?').run(file); } finally { db.close(); }
      chown(file);
      console.log(`${s.code}: ${file}`);
    });
  },

  // New version for everyone. Each school copies its database and uploads before the new code touches them
  // (and refuses to update if it can't); a school that fails to come back is reported, the others carry on.
  update() {
    sh('sudo', ['-u', 'erp', 'git', '-C', APP, 'pull', '--ff-only']);
    sh('sudo', ['-u', 'erp', 'npm', '--prefix', APP, 'ci', '--no-audit', '--no-fund']);
    sh('sudo', ['-u', 'erp', 'npm', '--prefix', APP, 'run', 'build']);
    sh('systemctl', ['restart', 'erp-web']);
    const failed = [];
    for (const s of schools().filter(x => !x.stopped)) {
      sh('systemctl', ['restart', `erp-school@${s.code}`]);
      if (!DRY && !waitHealthy(s.port)) failed.push(s.code);
    }
    console.log(failed.length ? `Updated, but these schools did not start (see: journalctl -u erp-school@<code>): ${failed.join(', ')}`
      : 'Updated every school.');
  },

  remove(a) {
    const s = school(String(a._[1] || ''));
    sh('systemctl', ['disable', '--now', `erp-school@${s.code}`]);
    const to = path.join(ARCHIVE, `${s.code}-${new Date().toISOString().slice(0, 10)}`);
    fs.mkdirSync(ARCHIVE, { recursive: true });
    fs.renameSync(schoolDir(s.code), to);
    writeCaddy();
    console.log(`${s.name} is no longer served. Its data is kept in ${to}.`);
  },

  env(a) {
    const s = school(String(a._[1] || ''));
    const env = readEnv(s.code);
    for (const kv of a._.slice(2)) {
      const m = kv.match(/^([A-Z0-9_]+)=(.*)$/);
      if (!m) die(`settings look like KEY=value (got ${kv})`);
      if (['DB_PATH', 'UPLOAD_DIR', 'BACKUP_DIR', 'PORT'].includes(m[1])) die(`${m[1]} is managed by erp-host`);
      if (m[2] === '') delete env[m[1]]; else env[m[1]] = m[2];
    }
    writeEnv(s.code, env);
    sh('systemctl', ['restart', `erp-school@${s.code}`]);
    console.log(`${s.code}: settings saved and the school restarted.`);
  },
};

function setMeta(code, patch) { fs.writeFileSync(metaFile(code), JSON.stringify({ ...readJson(metaFile(code), {}), ...patch }, null, 2) + '\n'); }
function each(a, fn) {
  const target = String(a._[1] || '');
  const list = target === 'all' ? schools() : [school(target)];
  for (const s of list) fn(s);
}
function waitHealthy(port) {
  for (let i = 0; i < 60; i++) {
    try { execFileSync('curl', ['-sf', `http://127.0.0.1:${port}/api/health`], { stdio: 'ignore' }); return true; } catch { /* not yet */ }
    execFileSync('sleep', ['1']);
  }
  return false;
}

const a = args(process.argv.slice(2));
const cmd = cmds[a._[0]];
if (!cmd) {
  console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 22).map(l => l.replace(/^ \*\/? ?/, '')).join('\n'));
  process.exit(a._[0] ? 1 : 0);
}
cmd(a);
