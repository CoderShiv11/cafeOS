# CafeOS — Single-Cafe QR Food Ordering System (OTOSolutions)

A mobile-first, single-cafe QR table ordering system built with **Next.js (App Router, TypeScript, Tailwind CSS)** and **Supabase (PostgreSQL, Auth, Realtime, Storage)**, designed for **₹0/month** pilot hosting on **Netlify Free + Supabase Free**.

## Local Development Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and fill in your Supabase keys and a 32+ char `SESSION_SECRET`.
3. Apply database migrations in Supabase SQL Editor (in order):
   - `supabase/migrations/0001_initial_schema.sql`
   - `supabase/migrations/0002_rls_and_functions.sql`
4. Create your first admin user in Supabase Authentication, then insert their `auth.users.id` into `public.admins`:
   ```sql
   INSERT INTO public.admins (id, email, full_name, role, is_active)
   VALUES ('<AUTH_USER_UUID>', 'admin@otosolutions.in', 'Cafe Owner', 'owner', true);
   ```
5. Run locally:
   ```bash
   npm run dev
   ```

## Verification Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## ₹0/month Production Deployment (Netlify Free + Supabase Free)

1. Push this repository to GitHub.
2. Connect the repository to **Netlify** (Starter/Free plan — commercial use permitted).
3. Set all environment variables from `.env.example` in Netlify Site Settings.
4. Add your existing OTOSolutions subdomain (e.g., `order.otosolutions.in`) in Netlify Domain Management and point a `CNAME` record in your DNS provider. Free SSL is provisioned automatically.
5. Configure GitHub repository secrets `SUPABASE_DB_URL` and `BACKUP_PASSPHRASE` so `.github/workflows/nightly-backup.yml` runs nightly encrypted `pg_dump` backups.

### Free-Tier Caveats
- **Supabase Free** pauses after **7 days of complete inactivity** and has **0 built-in backups** (covered by the nightly GitHub Actions `pg_dump` workflow).
- **Netlify Free** has a **300 credits/month** hard limit; batch production deployments rather than pushing small commits repeatedly.
- **Restore from Backup:** Download the `.sql.gz.enc` artifact from GitHub Actions, decrypt with `openssl enc -d -aes-256-cbc -pbkdf2 -in backup.sql.gz.enc -out backup.sql.gz`, gunzip, and restore with `psql "$SUPABASE_DB_URL" < backup.sql`.
