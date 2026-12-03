#!/usr/bin/env node
/**
 * Builds the package you give to a school that runs the ERP on its own server:
 *   node scripts/make-release.js <licence-public-key.pem> [output-folder]
 *
 * The package has the compiled website, the server code minified (no readable source, comments or tests), and your
 * licence server's public key built in (from the Licences page › Public key), so that copy accepts only licences
 * you signed. It leaves out the website's source, tests, the hosting tools, the mobile apps and git history.
 * Output: <output-folder>/school-erp-<version>.zip (default folder: release/).
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const [keyFile, outArg] = process.argv.slice(2);
const die = (m) => { console.error(`make-release: ${m}`); process.exit(1); };
if (!keyFile) die('usage: node scripts/make-release.js <licence-public-key.pem> [output-folder]');
const key = fs.readFileSync(keyFile, 'utf8').trim();
if (!/^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----$/.test(key)) die(`${keyFile} is not a public key (copy it from your Licences page)`);
if (/PRIVATE/.test(key)) die('that is a private key; never give it out');

const version = `${new Date().toISOString().slice(0, 10)}-${execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()}`;
const OUT = path.resolve(outArg || path.join(ROOT, 'release'));
const STAGE = path.join(OUT, `school-erp-${version}`);
fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts });

// 1. The website, compiled. The package always talks to its own server (/api).
console.log('Building the website…');
run('npm', ['run', 'build'], { env: { ...process.env, NEXT_PUBLIC_API_BASE: '/api' } });
const copy = (from, to, filter) => fs.cpSync(path.join(ROOT, from), path.join(STAGE, to || from), { recursive: true, filter });
// Not the build cache, the type-check stubs or source maps: only what the website needs to run.
copy('frontend/.next', 'frontend/.next', (src) => !/[\\/]\.next[\\/](cache|types)([\\/]|$)/.test(src) && !src.endsWith('.map'));
copy('frontend/public');
copy('frontend/next.config.js');
copy('frontend/package.json');

// 2. The server code, minified file by file (the module loader reads its folder, so files stay separate).
console.log('Minifying the server…');
const jsFiles = [];
(function walk(d) {
  for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    const rel = path.join(d, e.name);
    if (e.isDirectory()) walk(rel);
    else if (e.name.endsWith('.js')) jsFiles.push(rel);
    else fs.cpSync(path.join(ROOT, rel), path.join(STAGE, rel));
  }
})('backend/src');
jsFiles.push('server.js');
const esbuild = ['--yes', 'esbuild@0.24.0'];
for (const f of jsFiles) {
  fs.mkdirSync(path.dirname(path.join(STAGE, f)), { recursive: true });
  run('npx', [...esbuild, f, '--minify', '--platform=node', '--format=cjs', '--target=node20', '--legal-comments=none', '--log-level=warning',
    `--outfile=${path.join(STAGE, f)}`]);
}
fs.writeFileSync(path.join(STAGE, 'backend', 'src', 'config', 'licence-public-key.pem'), `${key}\n`);
copy('backend/.env.example');
copy('backend/package.json');

// 3. One package.json with the exact versions this build was tested with.
const installed = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version;
const deps = {};
for (const pj of ['backend/package.json', 'frontend/package.json', 'package.json']) {
  for (const name of Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, pj), 'utf8')).dependencies || {})) deps[name] = installed(name);
}
fs.writeFileSync(path.join(STAGE, 'package.json'), `${JSON.stringify({
  name: 'school-erp', version: version.replace(/^(\d+)-(\d+)-(\d+)-.*$/, '$1.$2.$3').replace(/\.0(\d)/g, '.$1'), private: true,
  description: 'School ERP (licensed). Start with: npm start', scripts: { start: 'node server.js' },
  engines: { node: '>=20' }, dependencies: Object.fromEntries(Object.entries(deps).sort()),
}, null, 2)}\n`);

// 4. Install instructions for the school's IT person.
fs.writeFileSync(path.join(STAGE, 'INSTALL.md'), `# School ERP — installation (version ${version})

Licensed software: use is subject to your licence agreement with your ERP provider. The licence is tied to your
school's registered email (and, if your provider set one, your web address).

## Requirements
- A server or computer that stays on: Linux (Ubuntu 22.04/24.04 recommended) or Windows 10/11 / Windows Server.
- Node.js 20 or 22 (https://nodejs.org).
- Internet once for step 2. After that the ERP works without internet if you use a licence file (step 4).

## Steps
1. Unzip this folder where the ERP should live, e.g. \`/opt/school-erp\` or \`C:\\\\school-erp\`.
2. In that folder: \`npm install --omit=dev\`
3. Start it: \`npm start\` — open http://<this-server>:3000 . The first start prints the Super Admin password
   (user \`admin\`) in the window; you must change it at first sign-in. Set \`PORT\` to use another port, and
   \`ERP_DATA_DIR\` to keep the data somewhere other than \`~/school-erp-data\` (database, uploads, backups).
4. Licence: sign in as Super Admin › **Licence**. Enter your school's registered email (the server needs internet
   for this), or upload the **licence file** your provider sent (no internet needed). You have a 30-day trial.
5. Keep it running after a restart:
   - Linux: \`sudo npm i -g pm2 && pm2 start npm --name school-erp -- start && pm2 save && pm2 startup\`
   - Windows: \`npm i -g pm2 pm2-windows-startup && pm2 start npm --name school-erp -- start && pm2 save && pm2-startup install\`
6. For HTTPS and a web address (e.g. erp.yourschool.in), put it behind your web server (IIS, nginx or Caddy).

## Updates
Replace the files with the new package (keep your data folder), run \`npm install --omit=dev\`, restart. Before the
new version touches anything it backs up the database and uploaded files; if it can't, it doesn't update.

## Your data
Your data stays on your server. The ERP only sends your licence server the registered email, its web address, an
install id and the number of active students — never student, staff or fee records.
`);

// 5. Zip it.
const zip = path.join(OUT, `school-erp-${version}.zip`);
fs.rmSync(zip, { force: true });
run('zip', ['-qr', zip, path.basename(STAGE)], { cwd: OUT });
console.log(`\nRelease package: ${zip}\nUnpacked copy:   ${STAGE}`);
