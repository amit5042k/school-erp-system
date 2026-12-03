const { execSync } = require('child_process');

// Stamped at every build, so each update shows its own version on the login page:
// the build date (always goes up) and the short id of the exact update from git.
function buildVersion() {
  const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).replace(/-/g, '.');
  let commit = process.env.APP_COMMIT || '';
  if (!commit) {
    try { commit = execSync('git rev-parse --short HEAD', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not a git checkout */ }
  }
  return commit ? `${date} · build ${commit}` : date;
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_API_BASE: process.env.NEXT_PUBLIC_API_BASE || '/api',
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION || buildVersion(),
  },
};

module.exports = nextConfig;
