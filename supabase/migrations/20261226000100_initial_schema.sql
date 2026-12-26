-- CafeOS Initial Schema (Single-Cafe QR Ordering System by OTOSolutions)
-- Money is stored strictly as integer paise (INR * 100).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Admins (linked to Supabase Auth users)
CREATE TABLE public.admins (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  role text NOT NULL DEFAULT 'staff' CHECK (role IN ('owner', 'staff')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Cafe Settings (single-row configuration)
CREATE TABLE public.cafe_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id = true),
  cafe_name text NOT NULL DEFAULT 'OTOSolutions Cafe',
  logo_url text,
  address text NOT NULL DEFAULT '',
  contact_number text NOT NULL DEFAULT '',
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  is_temporarily_closed boolean NOT NULL DEFAULT false,
  closure_reason text,
  is_accepting_orders boolean NOT NULL DEFAULT true,
  weekly_hours jsonb NOT NULL DEFAULT '{
    "0": {"is_closed": false, "open_time": "09:30", "close_time": "22:30"},
    "1": {"is_closed": false, "open_time": "09:30", "close_time": "22:30"},
    "2": {"is_closed": false, "open_time": "09:30", "close_time": "22:30"},
    "3": {"is_closed": false, "open_time": "09:30", "close_time": "22:30"},
    "4": {"is_closed": false, "open_time": "09:30", "close_time": "22:30"},
    "5": {"is_closed": false, "open_time": "09:30", "close_time": "22:30"},
    "6": {"is_closed": false, "open_time": "09:30", "close_time": "22:30"}
  }'::jsonb,
  holidays jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Seed default single row
INSERT INTO public.cafe_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- 3. Cafe Tables
CREATE TABLE public.cafe_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_number text NOT NULL UNIQUE,
  display_name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Table QR Tokens (stores SHA-256 hash only)
CREATE TABLE public.table_qr_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_id uuid NOT NULL REFERENCES public.cafe_tables(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.admins(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE UNIQUE INDEX idx_table_qr_tokens_one_active
  ON public.table_qr_tokens (table_id)
  WHERE is_active = true;

-- 5. Ordering Sessions (bound strictly to verified table + QR token)
CREATE TABLE public.ordering_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_id uuid NOT NULL REFERENCES public.cafe_tables(id) ON DELETE CASCADE,
  qr_token_id uuid NOT NULL REFERENCES public.table_qr_tokens(id) ON DELETE CASCADE,
  session_token_hash text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_ordering_sessions_lookup
  ON public.ordering_sessions (session_token_hash, is_active, expires_at);

-- 6. Categories
CREATE TABLE public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_categories_sort ON public.categories (is_active, sort_order, name);

-- 7. Menu Items
CREATE TABLE public.menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_paise integer NOT NULL CHECK (price_paise >= 0),
  image_url text,
  is_available boolean NOT NULL DEFAULT true,
  is_archived boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_menu_items_listing
  ON public.menu_items (category_id, is_archived, is_available, sort_order);

-- Sequence for human-friendly daily order numbers
CREATE SEQUENCE public.order_number_seq START 1;

-- 8. Orders
CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text NOT NULL UNIQUE,
  table_id uuid NOT NULL REFERENCES public.cafe_tables(id) ON DELETE RESTRICT,
  table_number_snapshot text NOT NULL,
  session_id uuid NOT NULL REFERENCES public.ordering_sessions(id) ON DELETE RESTRICT,
  tracking_token_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'NEW' CHECK (
    status IN ('NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED', 'REJECTED', 'CANCELLED')
  ),
  payment_status text NOT NULL DEFAULT 'UNPAID' CHECK (
    payment_status IN ('UNPAID', 'PAID')
  ),
  total_paise integer NOT NULL CHECK (total_paise >= 0),
  rejection_reason text,
  cancellation_reason text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_orders_created_at ON public.orders (created_at DESC);
CREATE INDEX idx_orders_status_created ON public.orders (status, created_at DESC);
CREATE INDEX idx_orders_payment_created ON public.orders (payment_status, created_at DESC);
CREATE INDEX idx_orders_table_created ON public.orders (table_id, created_at DESC);

-- 9. Order Items (immutable snapshots)
CREATE TABLE public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  menu_item_id uuid REFERENCES public.menu_items(id) ON DELETE SET NULL,
  item_name_snapshot text NOT NULL,
  unit_price_paise_snapshot integer NOT NULL CHECK (unit_price_paise_snapshot >= 0),
  quantity integer NOT NULL CHECK (quantity > 0 AND quantity <= 50),
  line_total_paise integer NOT NULL CHECK (line_total_paise >= 0),
  special_instructions text NOT NULL DEFAULT '' CHECK (char_length(special_instructions) <= 300),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_order_items_order_id ON public.order_items (order_id);

-- 10. Order Status History
CREATE TABLE public.order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL CHECK (
    to_status IN ('NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED', 'REJECTED', 'CANCELLED')
  ),
  changed_by_type text NOT NULL CHECK (changed_by_type IN ('SYSTEM', 'CUSTOMER', 'ADMIN')),
  changed_by_admin_id uuid REFERENCES public.admins(id) ON DELETE SET NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_order_status_history_order ON public.order_status_history (order_id, created_at ASC);

-- 11. Cancellation Requests
CREATE TABLE public.cancellation_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.ordering_sessions(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (char_length(trim(reason)) > 0 AND char_length(reason) <= 300),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  reviewed_by uuid REFERENCES public.admins(id) ON DELETE SET NULL,
  review_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);

CREATE UNIQUE INDEX idx_cancellation_requests_one_pending
  ON public.cancellation_requests (order_id)
  WHERE status = 'PENDING';

-- 12. Payments (Counter payment audit record)
CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  amount_paise integer NOT NULL CHECK (amount_paise >= 0),
  method text NOT NULL DEFAULT 'COUNTER' CHECK (method IN ('COUNTER')),
  status text NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID', 'PAID')),
  confirmed_by uuid REFERENCES public.admins(id) ON DELETE SET NULL,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 13. Admin Activity Logs
CREATE TABLE public.admin_activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid REFERENCES public.admins(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_admin_activity_logs_created ON public.admin_activity_logs (created_at DESC);
CREATE INDEX idx_admin_activity_logs_admin ON public.admin_activity_logs (admin_id, created_at DESC);

-- 14. Idempotency Records
CREATE TABLE public.idempotency_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.ordering_sessions(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  response_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  UNIQUE (session_id, idempotency_key)
);

-- Auto-update updated_at trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_admins_updated_at BEFORE UPDATE ON public.admins
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_cafe_settings_updated_at BEFORE UPDATE ON public.cafe_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_cafe_tables_updated_at BEFORE UPDATE ON public.cafe_tables
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_categories_updated_at BEFORE UPDATE ON public.categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_menu_items_updated_at BEFORE UPDATE ON public.menu_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_orders_updated_at BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_payments_updated_at BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
