# CafeOS Pre-Production Security Audit Checklist

1. **Secrets & Environment Variables**
   - [ ] `SUPABASE_SERVICE_ROLE_KEY` and `SESSION_SECRET` are set only in server environment (never `NEXT_PUBLIC_`).
   - [ ] `SESSION_SECRET` is at least 32 cryptographically random bytes.
   - [ ] `.env.local` is gitignored and never committed.

2. **Database & RLS**
   - [ ] `0001_initial_schema.sql` and `0002_rls_and_functions.sql` applied cleanly.
   - [ ] RLS is enabled on all 14 tables.
   - [ ] `anon` role has zero read/write access to `orders`, `order_items`, `ordering_sessions`, `table_qr_tokens`, `payments`, `admin_activity_logs`, and `idempotency_records`.
   - [ ] At least one active admin exists in `auth.users` and `public.admins` (`is_active = true`).

3. **Table QR & Session Security**
   - [ ] Only `SHA-256(token)` is stored in `table_qr_tokens`; raw tokens are never stored in DB.
   - [ ] `cafe_order_session` cookie is `HttpOnly`, `Secure` (production), `SameSite=Lax`, and HMAC-SHA256 signed.
   - [ ] Customer endpoints ignore any client-supplied `tableId` or `tableNumber`.
   - [ ] Regenerating a table QR immediately revokes the old token and active sessions for that table.

4. **Order & Payment Integrity**
   - [ ] Prices and totals are computed strictly on the server inside `create_order_atomic`.
   - [ ] `Idempotency-Key` prevents duplicate orders on double-clicks/retries.
   - [ ] Customers cannot mark orders `PAID` or transition order statuses.
   - [ ] Operating hours (`Asia/Kolkata`) and manual pause are enforced on the server.

5. **Headers, Uploads & Backups**
   - [ ] HTTPS enforced on custom subdomain (`order.otosolutions.in`).
   - [ ] Menu image uploads limited to JPEG/PNG/WebP <= 2 MB.
   - [ ] GitHub Secrets `SUPABASE_DB_URL` and `BACKUP_PASSPHRASE` configured and nightly backup tested.

6. **Geofencing, Atomic Order Rate Limits & Audit Privacy**
   - [ ] Server-only `CAFE_LATITUDE`, `CAFE_LONGITUDE`, `CAFE_RADIUS_METERS` configured (order endpoint fails closed if missing/invalid).
   - [ ] `POST /api/orders` rejects missing coordinates (`LOCATION_REQUIRED`), accuracy > 150m (`LOCATION_ACCURACY_TOO_LOW`), and out-of-range coordinates (`OUTSIDE_CAFE_RANGE`).
   - [ ] Raw customer coordinates and raw client IPs are never stored; only `location_verified`, `client_ip_hash`, and `distance_bucket` are recorded.
   - [ ] `order_rate_limits` migration (`20261226001200_order_rate_limits_and_location_log.sql`) applied with RLS enabled and `check_order_rate_limit` restricted to `service_role`.
   - [ ] Per-session (5/60m), per-device (10/60m), and per-IP (30/60m) atomic limits return `429` with `Retry-After`.
   - [ ] Staff confirmation screen still requires manual confirmation for every order (`NEW` -> `ACCEPTED`).
