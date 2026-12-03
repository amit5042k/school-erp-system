# Hosting many schools on one server

One VPS runs every school you host. Each school is completely separate: its own database, uploaded files,
backups (daily, and before every update), sign-in secret and licence, in `/srv/erp/schools/<code>/`, served by its
own small API process. All schools share one copy of the website. Caddy serves each school at
`https://<code>.<your-domain>` and at any domain the school brings, with HTTPS certificates issued automatically.

Rough size: a 2 vCPU / 4 GB VPS (e.g. Hostinger KVM 2) comfortably runs 20–30 schools; each school's API uses about
60–120 MB of memory.

## 1. One-time server setup

1. Buy a VPS with **Ubuntu 22.04 or 24.04**. Note its IP address.
2. DNS for your domain (e.g. nextgenos.in), at your domain registrar or Hostinger's DNS zone:
   - an `A` record for `*` (wildcard, i.e. `*.nextgenos.in`) pointing to the VPS IP;
   - keep `nextgenos.in` itself where it is, or point it to the VPS too (step 4).
3. Your repository is private, so the server needs read access: on GitHub, **Settings › Deploy keys › Add deploy key**
   (read-only) with the server's public key (`ssh-keygen -t ed25519` on the server, then `cat ~/.ssh/id_ed25519.pub`),
   and use the `git@github.com:<you>/school-erp-system.git` address below.
4. On the server, as root:

   ```bash
   git clone git@github.com:<you>/school-erp-system.git /tmp/erp && \
   bash /tmp/erp/hosting/setup-vps.sh nextgenos.in you@example.com git@github.com:<you>/school-erp-system.git
   ```

   This installs Node.js 22 and Caddy, creates the `erp` user, installs and builds the app in `/srv/erp/app`,
   installs the services and the `erp-host` command, and opens only ports 22, 80 and 443.

   (The deploy key must belong to the `erp` user for later updates: copy it to `/srv/erp/.ssh/` and
   `chown -R erp:erp /srv/erp/.ssh`.)

## 2. Your licence server

Your licence server is the install with `LICENSE_ISSUER=true` (today: nextgenos.in on Hostinger). Schools you host
check their licence there. To move it onto the VPS as well:

```bash
erp-host add main --name "NextGenOS" --issuer
erp-host domain main nextgenos.in        # after pointing nextgenos.in's A record to the VPS
```

Copy your old data across first if you move it (see "Moving a school onto the server").

## 3. Adding a school

1. Create the school's licence on your **Licences** page (registered email, plan, student limit, expiry).
2. On the server:

   ```bash
   erp-host add dps --name "Delhi Public School" --email office@dps.in
   ```

   It prints the address (`https://dps.nextgenos.in`) and the first Super Admin sign-in (`admin` and a temporary
   password, changed at first sign-in). The licence activates by itself from the email.
3. Give the school its **school code** (`dps`): staff, students and parents enter it once in the Android/iOS app.

School with its own domain (e.g. `erp.dpsschool.in`): the school adds a `CNAME` record `erp` → `dps.nextgenos.in`,
then:

```bash
erp-host domain dps erp.dpsschool.in
```

The certificate is issued within a minute. Both addresses keep working.

## 4. Day to day

| Command | What it does |
| --- | --- |
| `erp-host list` | every school with its addresses, state, active students and latest backup |
| `erp-host update` | fetches the new version from GitHub, builds it, restarts every school one by one. Each school backs up its database and uploads before the new code touches them, and refuses to update if it can't; any school that doesn't come back is named |
| `erp-host backup dps` / `backup all` | a database copy now (daily copies run by themselves) |
| `erp-host stop dps` / `start dps` | e.g. when a school stops paying (or suspend its licence instead: read-only, data visible) |
| `erp-host env dps SMS_API_KEY=...` | a setting for one school (SMS, email, payment keys), then restarts it |
| `erp-host remove dps` | stops serving the school; its data moves to `/srv/erp/archive/`, never deleted |
| `journalctl -u erp-school@dps -n 50` | that school's log |

Settings every school should get (e.g. Firebase for app notifications) go in `"shared_env"` in
`/srv/erp/hosting.json`; they apply to schools added afterwards, and to existing ones with `erp-host env`.

## 5. Backups off the server

Each school keeps its backups in `/srv/erp/schools/<code>/backups`. To survive the server itself failing, set
off-site backup for each school (`erp-host env dps S3_BUCKET=... S3_ACCESS_KEY=...`, see `backend/.env.example`), or
copy `/srv/erp/schools` to another place every night (e.g. Hostinger's VPS snapshot backups).

## Moving a school onto the server

`erp-host add <code> ...`, then `erp-host stop <code>`, copy the old `school.sqlite` over
`/srv/erp/schools/<code>/data/school.sqlite` and the old uploads into `/srv/erp/schools/<code>/uploads/`,
`chown -R erp:erp /srv/erp/schools/<code>`, and `erp-host start <code>`.

## The Android and iOS apps

The apps start on your site's school picker (`https://nextgenos.in/app`): the user enters the school code once and
the app opens that school every time after; "Change school" on the sign-in screen switches. One app in the stores
serves every school you host, and schools on their own domain (users type the address instead of the code).
