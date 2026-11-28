-- ============================================================================
-- Atthayasai Restaurant Management System (ARMS)
-- Supabase / PostgreSQL Initial Migration (v2.0 Prototype-Ready)
-- Includes:
--   1. Extensions & Custom ENUM Types
--   2. 32 Tables (29 Core Tables + 3 Extended Tables: Modifiers & Refunds)
--      * Supports Static Reusable Table QR Signs (restaurant_tables.table_code)
--        paired with Per-Session Rotating QR Tokens (qr_tokens)
--      * Supports Split Payment Methods (Cash + Transfer) without image storage
--   3. Integrity Constraints & Performance Indexes
--   4. Row Level Security (RLS) Policies (4 Equal Staff vs Anonymous QR)
--   5. Core Transactional RPC Functions (FOR UPDATE Locking & Soft Warning)
--   6. Supabase Realtime Publication & Initial Seed Data (10 Tables)
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. EXTENSIONS & ENUMS
-- ----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE public.session_status AS ENUM ('OPEN', 'BILLING', 'PAID', 'CLOSED', 'MERGED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.order_source AS ENUM ('CUSTOMER_QR', 'STAFF');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.order_status AS ENUM ('PENDING_APPROVAL', 'CONFIRMED', 'REJECTED', 'COMPLETED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.order_item_event_type AS ENUM ('SERVED', 'CANCELLED_RELEASE', 'CANCELLED_WASTE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.discount_type AS ENUM ('NONE', 'FIXED_AMOUNT', 'PERCENT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.bill_status AS ENUM ('DRAFT', 'LOCKED', 'PAID', 'PARTIALLY_REFUNDED', 'VOIDED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_method AS ENUM ('CASH', 'TRANSFER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_status AS ENUM ('PENDING', 'PAID', 'FAILED', 'VOIDED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.stock_movement_type AS ENUM ('PURCHASE_IN', 'SALE_DEDUCT', 'WASTE', 'ADJUSTMENT', 'INTERNAL_USE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.service_request_status AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- 2. CORE TABLES (29 TABLES) + EXTENDED TABLES (+3 TABLES = 32 TOTAL)
-- ----------------------------------------------------------------------------

-- 2.1 Users (4 equal-privilege family staff/owners linked to Supabase auth.users)
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.2 Restaurant Tables (static reusable table QR code per table)
CREATE TABLE IF NOT EXISTS public.restaurant_tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_number TEXT NOT NULL UNIQUE,
  table_code TEXT NOT NULL UNIQUE, -- Static QR identifier printed on table stand (e.g. 'TBL-01')
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.3 Table Sessions
CREATE TABLE IF NOT EXISTS public.table_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  status public.session_status NOT NULL DEFAULT 'OPEN',
  opened_by UUID NOT NULL REFERENCES public.users(id),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  merged_into_id UUID REFERENCES public.table_sessions(id)
);

-- 2.4 Session Tables (supports table transfer & table merge)
CREATE TABLE IF NOT EXISTS public.session_tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.table_sessions(id) ON DELETE CASCADE,
  table_id UUID NOT NULL REFERENCES public.restaurant_tables(id),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_at TIMESTAMPTZ
);

-- BR-01: At most one active session per table at any time
CREATE UNIQUE INDEX IF NOT EXISTS idx_session_tables_active_table
  ON public.session_tables(table_id)
  WHERE released_at IS NULL;

-- 2.5 Per-Session QR Tokens (issued when customer scans table_code during active session; revoked on close)
CREATE TABLE IF NOT EXISTS public.qr_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.table_sessions(id) ON DELETE CASCADE,
  table_id UUID NOT NULL REFERENCES public.restaurant_tables(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_qr_tokens_active_hash
  ON public.qr_tokens(token_hash)
  WHERE revoked_at IS NULL;

-- 2.6 Menu Categories & Menu Items
CREATE TABLE IF NOT EXISTS public.menu_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  display_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.menu_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES public.menu_categories(id),
  code TEXT UNIQUE,
  name TEXT NOT NULL,
  price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
  unit TEXT NOT NULL DEFAULT 'จาน',
  is_alcohol BOOLEAN NOT NULL DEFAULT FALSE,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  image_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.7 Inventory Categories & Inventory Items
CREATE TABLE IF NOT EXISTS public.inventory_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS public.inventory_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES public.inventory_categories(id),
  name TEXT NOT NULL UNIQUE,
  base_unit TEXT NOT NULL, -- e.g. g, ml, pcs
  minimum_stock NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (minimum_stock >= 0),
  stock_qty NUMERIC(12,3) NOT NULL DEFAULT 0, -- may go negative briefly on Soft Warning override
  average_cost NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (average_cost >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.8 Unit Conversions
CREATE TABLE IF NOT EXISTS public.unit_conversions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_id UUID NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  unit_name TEXT NOT NULL,
  conversion_factor NUMERIC(12,4) NOT NULL CHECK (conversion_factor > 0),
  UNIQUE (inventory_id, unit_name)
);

-- 2.9 Recipes & Recipe Ingredients (versioned per BR-22)
CREATE TABLE IF NOT EXISTS public.recipes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_id UUID NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
  version INT NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (menu_id, version)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_recipes_one_active_per_menu
  ON public.recipes(menu_id)
  WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS public.recipe_ingredients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id UUID NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  inventory_id UUID NOT NULL REFERENCES public.inventory_items(id),
  required_qty NUMERIC(12,3) NOT NULL CHECK (required_qty > 0),
  UNIQUE (recipe_id, inventory_id)
);

-- 2.10 [EXTENDED #1] Menu Modifiers / Add-ons
CREATE TABLE IF NOT EXISTS public.menu_modifiers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_id UUID NOT NULL REFERENCES public.menu_items(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  extra_price NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (extra_price >= 0),
  inventory_id UUID REFERENCES public.inventory_items(id),
  extra_qty NUMERIC(12,3) CHECK (extra_qty IS NULL OR extra_qty > 0),
  is_available BOOLEAN NOT NULL DEFAULT TRUE
);

-- 2.11 Orders & Order Items
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.table_sessions(id) ON DELETE CASCADE,
  source_table_id UUID NOT NULL REFERENCES public.restaurant_tables(id), -- preserved across table merges
  source public.order_source NOT NULL,
  status public.order_status NOT NULL DEFAULT 'PENDING_APPROVAL',
  reject_reason TEXT,
  created_by UUID REFERENCES public.users(id), -- NULL when Customer QR
  approved_by UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ,
  idempotency_key TEXT UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_orders_session_status ON public.orders(session_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON public.orders(status, created_at);

CREATE TABLE IF NOT EXISTS public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  menu_id UUID NOT NULL REFERENCES public.menu_items(id),
  menu_name_snapshot TEXT NOT NULL,
  recipe_id UUID REFERENCES public.recipes(id),
  ordered_qty NUMERIC(10,2) NOT NULL CHECK (ordered_qty > 0),
  served_qty NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (served_qty >= 0),
  cancelled_qty NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (cancelled_qty >= 0),
  unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  note TEXT,
  CHECK (served_qty + cancelled_qty <= ordered_qty)
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items(order_id);

-- 2.12 [EXTENDED #2] Order Item Modifiers (price snapshot per add-on)
CREATE TABLE IF NOT EXISTS public.order_item_modifiers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id UUID NOT NULL REFERENCES public.order_items(id) ON DELETE CASCADE,
  modifier_id UUID REFERENCES public.menu_modifiers(id),
  name_snapshot TEXT NOT NULL,
  extra_price_snapshot NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (extra_price_snapshot >= 0)
);

-- 2.13 Order Item Events (serve / cancel audit per item)
CREATE TABLE IF NOT EXISTS public.order_item_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id UUID NOT NULL REFERENCES public.order_items(id) ON DELETE CASCADE,
  event_type public.order_item_event_type NOT NULL,
  quantity NUMERIC(10,2) NOT NULL CHECK (quantity > 0),
  actor_id UUID NOT NULL REFERENCES public.users(id),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.14 Bills, Bill Items, Payments & [EXTENDED #3] Refunds
CREATE TABLE IF NOT EXISTS public.bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.table_sessions(id),
  bill_number TEXT NOT NULL UNIQUE,
  subtotal NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_type public.discount_type NOT NULL DEFAULT 'NONE',
  discount_value NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0 AND discount_amount <= subtotal),
  discount_reason TEXT,
  total NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  status public.bill_status NOT NULL DEFAULT 'DRAFT',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_bills_paid_at ON public.bills(paid_at);

CREATE TABLE IF NOT EXISTS public.bill_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id UUID NOT NULL REFERENCES public.bills(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES public.order_items(id),
  quantity NUMERIC(10,2) NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  line_total NUMERIC(12,2) NOT NULL CHECK (line_total >= 0)
);

-- Supports split payment methods (e.g. Cash + Transfer in the same bill)
CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id UUID NOT NULL REFERENCES public.bills(id) ON DELETE CASCADE,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  method public.payment_method NOT NULL,
  reference TEXT,
  received_by UUID NOT NULL REFERENCES public.users(id),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status public.payment_status NOT NULL DEFAULT 'PAID',
  idempotency_key TEXT UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_payments_bill_id ON public.payments(bill_id);

-- [EXTENDED #3] Refunds (BR-15: never mutate paid bills directly; record refunds here)
CREATE TABLE IF NOT EXISTS public.refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id UUID NOT NULL REFERENCES public.bills(id),
  payment_id UUID REFERENCES public.payments(id),
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  method public.payment_method NOT NULL,
  reason TEXT NOT NULL,
  processed_by UUID NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.15 Stock Reservations & Stock Movements
CREATE TABLE IF NOT EXISTS public.stock_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id UUID NOT NULL REFERENCES public.order_items(id) ON DELETE CASCADE,
  inventory_id UUID NOT NULL REFERENCES public.inventory_items(id),
  reserved_qty NUMERIC(12,3) NOT NULL CHECK (reserved_qty >= 0),
  consumed_qty NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0),
  released_qty NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (released_qty >= 0),
  CHECK (consumed_qty + released_qty <= reserved_qty)
);

CREATE INDEX IF NOT EXISTS idx_stock_reservations_inv ON public.stock_reservations(inventory_id);

CREATE TABLE IF NOT EXISTS public.stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inventory_id UUID NOT NULL REFERENCES public.inventory_items(id),
  movement_type public.stock_movement_type NOT NULL,
  quantity NUMERIC(12,3) NOT NULL, -- positive for IN, negative for OUT/WASTE
  unit_cost NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  order_item_id UUID REFERENCES public.order_items(id),
  reference_id UUID,
  reason TEXT,
  created_by UUID NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_inv_created ON public.stock_movements(inventory_id, created_at DESC);

-- 2.16 Purchase Receipts & Expenses
CREATE TABLE IF NOT EXISTS public.purchase_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_name TEXT NOT NULL,
  purchased_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  total_cost NUMERIC(12,2) NOT NULL CHECK (total_cost >= 0),
  payment_status TEXT NOT NULL DEFAULT 'PAID',
  receipt_url TEXT,
  created_by UUID NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.purchase_receipt_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id UUID NOT NULL REFERENCES public.purchase_receipts(id) ON DELETE CASCADE,
  inventory_id UUID NOT NULL REFERENCES public.inventory_items(id),
  quantity NUMERIC(12,3) NOT NULL CHECK (quantity > 0), -- normalized to base_unit
  unit_cost NUMERIC(12,4) NOT NULL CHECK (unit_cost >= 0)
);

CREATE TABLE IF NOT EXISTS public.expense_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  expense_type TEXT NOT NULL DEFAULT 'OPERATING'
);

CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES public.expense_categories(id),
  description TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  receipt_url TEXT,
  created_by UUID NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.17 Service Requests, Notifications, Audit Logs & Optional Outbox
CREATE TABLE IF NOT EXISTS public.service_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.table_sessions(id) ON DELETE CASCADE,
  table_id UUID NOT NULL REFERENCES public.restaurant_tables(id),
  request_type TEXT NOT NULL,
  status public.service_request_status NOT NULL DEFAULT 'OPEN',
  resolved_by UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_service_requests_status ON public.service_requests(status, created_at);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  reference_id UUID,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.notification_reads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id UUID NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (notification_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  before_data JSONB,
  after_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS public.outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_at TIMESTAMPTZ,
  retry_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY (RLS) POLICIES
-- ----------------------------------------------------------------------------

-- Helper: checks if the authenticated Supabase user is one of the active staff accounts
CREATE OR REPLACE FUNCTION public.is_active_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE auth_user_id = auth.uid() AND is_active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.current_staff_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.users
  WHERE auth_user_id = auth.uid() AND is_active = TRUE
  LIMIT 1;
$$;

-- Enable RLS on all 32 tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users','restaurant_tables','table_sessions','session_tables','qr_tokens',
    'menu_categories','menu_items','menu_modifiers','orders','order_items',
    'order_item_modifiers','order_item_events','bills','bill_items','payments',
    'refunds','inventory_categories','inventory_items','unit_conversions',
    'recipes','recipe_ingredients','stock_reservations','stock_movements',
    'purchase_receipts','purchase_receipt_items','expense_categories','expenses',
    'service_requests','notifications','notification_reads','audit_logs','outbox_events'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
  END LOOP;
END $$;

-- Public (anon) read-only menu catalog (Customer QR still validates session via RPC/Edge Function)
CREATE POLICY "anon_read_menu_categories" ON public.menu_categories
  FOR SELECT TO anon, authenticated USING (TRUE);

CREATE POLICY "anon_read_available_menu_items" ON public.menu_items
  FOR SELECT TO anon USING (is_available = TRUE);

CREATE POLICY "anon_read_available_modifiers" ON public.menu_modifiers
  FOR SELECT TO anon USING (is_available = TRUE);

-- Active Staff (4 equal owners) policies
-- Operational & master tables: full access for active staff
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users','restaurant_tables','table_sessions','session_tables',
    'menu_categories','menu_items','menu_modifiers','orders','order_items',
    'order_item_modifiers','order_item_events','bills','bill_items','payments',
    'refunds','inventory_categories','inventory_items','unit_conversions',
    'recipes','recipe_ingredients','stock_reservations','stock_movements',
    'purchase_receipts','purchase_receipt_items','expense_categories','expenses',
    'service_requests','notifications','notification_reads','outbox_events'
  ]
  LOOP
    EXECUTE format(
      'CREATE POLICY "staff_all_%I" ON public.%I FOR ALL TO authenticated USING (public.is_active_staff()) WITH CHECK (public.is_active_staff());',
      tbl, tbl
    );
  END LOOP;
END $$;

-- Audit logs: append-only (staff can SELECT and INSERT, never UPDATE or DELETE)
CREATE POLICY "staff_select_audit_logs" ON public.audit_logs
  FOR SELECT TO authenticated USING (public.is_active_staff());

CREATE POLICY "staff_insert_audit_logs" ON public.audit_logs
  FOR INSERT TO authenticated WITH CHECK (public.is_active_staff());

-- QR Tokens: managed only via SECURITY DEFINER RPCs (staff can inspect metadata if needed)
CREATE POLICY "staff_select_qr_tokens" ON public.qr_tokens
  FOR SELECT TO authenticated USING (public.is_active_staff());

-- ----------------------------------------------------------------------------
-- 4. CORE TRANSACTIONAL RPC FUNCTIONS (Backend-Authoritative)
-- ----------------------------------------------------------------------------

-- 4.1 Open Table Session (Staff)
CREATE OR REPLACE FUNCTION public.open_table_session(p_table_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_id UUID := public.current_staff_id();
  v_session_id UUID;
  v_raw_token TEXT;
  v_table_code TEXT;
BEGIN
  IF v_staff_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT table_code INTO v_table_code
  FROM public.restaurant_tables
  WHERE id = p_table_id AND is_active = TRUE
  FOR UPDATE;

  IF v_table_code IS NULL THEN
    RAISE EXCEPTION 'TABLE_NOT_FOUND';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.session_tables
    WHERE table_id = p_table_id AND released_at IS NULL
  ) THEN
    RAISE EXCEPTION 'TABLE_ALREADY_OPEN';
  END IF;

  INSERT INTO public.table_sessions (status, opened_by)
  VALUES ('OPEN', v_staff_id)
  RETURNING id INTO v_session_id;

  INSERT INTO public.session_tables (session_id, table_id)
  VALUES (v_session_id, p_table_id);

  v_raw_token := encode(gen_random_bytes(24), 'hex');
  INSERT INTO public.qr_tokens (session_id, table_id, token_hash, expires_at)
  VALUES (v_session_id, p_table_id, encode(digest(v_raw_token, 'sha256'), 'hex'), NOW() + INTERVAL '12 hours');

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, after_data)
  VALUES (v_staff_id, 'OPEN_TABLE', 'table_sessions', v_session_id, jsonb_build_object('table_id', p_table_id, 'table_code', v_table_code));

  RETURN jsonb_build_object(
    'session_id', v_session_id,
    'table_code', v_table_code,
    'qr_token', v_raw_token
  );
END;
$$;

-- 4.2 Resolve Static Table QR Sign -> Current Active Session (handles closed table & merged tables)
CREATE OR REPLACE FUNCTION public.resolve_table_qr(p_table_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_table RECORD;
  v_session RECORD;
  v_target_session_id UUID;
  v_depth INT := 0;
BEGIN
  SELECT id, table_number, table_code
  INTO v_table
  FROM public.restaurant_tables
  WHERE table_code = p_table_code AND is_active = TRUE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'TABLE_NOT_FOUND');
  END IF;

  SELECT ts.id, ts.status, ts.merged_into_id
  INTO v_session
  FROM public.session_tables st
  JOIN public.table_sessions ts ON ts.id = st.session_id
  WHERE st.table_id = v_table.id AND st.released_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'error', 'TABLE_CLOSED',
      'table_number', v_table.table_number
    );
  END IF;

  -- Follow merge chain if this table's session was merged into another active session
  v_target_session_id := v_session.id;
  WHILE v_session.status = 'MERGED' AND v_session.merged_into_id IS NOT NULL AND v_depth < 5 LOOP
    v_depth := v_depth + 1;
    SELECT id, status, merged_into_id
    INTO v_session
    FROM public.table_sessions
    WHERE id = v_session.merged_into_id;
    v_target_session_id := v_session.id;
  END LOOP;

  IF v_session.status NOT IN ('OPEN', 'BILLING') THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'SESSION_CLOSED', 'table_number', v_table.table_number);
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'table_id', v_table.id,
    'table_number', v_table.table_number,
    'session_id', v_target_session_id,
    'session_status', v_session.status
  );
END;
$$;

-- 4.3 Confirm Order with Soft Warning Stock Check & Row-Level Locking
CREATE OR REPLACE FUNCTION public.confirm_order(
  p_order_id UUID,
  p_allow_stock_override BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_id UUID := public.current_staff_id();
  v_order RECORD;
  v_shortages JSONB := '[]'::jsonb;
  v_ing RECORD;
BEGIN
  IF v_staff_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  -- Lock order row to prevent double confirmation (TC-01)
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.status <> 'PENDING_APPROVAL' THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'ALREADY_PROCESSED', 'status', v_order.status);
  END IF;

  -- Lock needed inventory rows in deterministic ID order to prevent deadlocks (TC-02)
  FOR v_ing IN
    SELECT
      ii.id AS inventory_id,
      ii.name AS inventory_name,
      ii.stock_qty,
      COALESCE((
        SELECT SUM(sr.reserved_qty - sr.consumed_qty - sr.released_qty)
        FROM public.stock_reservations sr
        WHERE sr.inventory_id = ii.id
      ), 0) AS outstanding_reserved,
      SUM(oi.ordered_qty * ri.required_qty) AS needed_qty
    FROM public.order_items oi
    JOIN public.recipe_ingredients ri ON ri.recipe_id = oi.recipe_id
    JOIN public.inventory_items ii ON ii.id = ri.inventory_id
    WHERE oi.order_id = p_order_id
    GROUP BY ii.id, ii.name, ii.stock_qty
    ORDER BY ii.id
    FOR UPDATE OF ii
  LOOP
    IF (v_ing.stock_qty - v_ing.outstanding_reserved) < v_ing.needed_qty THEN
      v_shortages := v_shortages || jsonb_build_object(
        'inventory_id', v_ing.inventory_id,
        'name', v_ing.inventory_name,
        'available', (v_ing.stock_qty - v_ing.outstanding_reserved),
        'needed', v_ing.needed_qty
      );
    END IF;
  END LOOP;

  -- Soft Warning check
  IF jsonb_array_length(v_shortages) > 0 AND NOT p_allow_stock_override THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'error', 'INSUFFICIENT_STOCK',
      'shortages', v_shortages
    );
  END IF;

  -- Reserve stock per order item ingredient
  INSERT INTO public.stock_reservations (order_item_id, inventory_id, reserved_qty)
  SELECT oi.id, ri.inventory_id, (oi.ordered_qty * ri.required_qty)
  FROM public.order_items oi
  JOIN public.recipe_ingredients ri ON ri.recipe_id = oi.recipe_id
  WHERE oi.order_id = p_order_id;

  UPDATE public.orders
  SET status = 'CONFIRMED', approved_by = v_staff_id, approved_at = NOW()
  WHERE id = p_order_id;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, after_data)
  VALUES (
    v_staff_id,
    CASE WHEN jsonb_array_length(v_shortages) > 0 THEN 'STOCK_OVERRIDE' ELSE 'CONFIRM_ORDER' END,
    'orders',
    p_order_id,
    jsonb_build_object('shortages', v_shortages, 'override', p_allow_stock_override)
  );

  RETURN jsonb_build_object('ok', TRUE, 'order_id', p_order_id, 'status', 'CONFIRMED');
END;
$$;

-- 4.4 Merge Table Sessions (preserves source_table_id for grouped order history)
CREATE OR REPLACE FUNCTION public.merge_table_sessions(
  p_source_session_id UUID,
  p_target_session_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_id UUID := public.current_staff_id();
BEGIN
  IF v_staff_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_source_session_id = p_target_session_id THEN
    RAISE EXCEPTION 'SAME_SESSION';
  END IF;

  -- Lock both sessions in deterministic order
  PERFORM 1 FROM public.table_sessions
  WHERE id IN (p_source_session_id, p_target_session_id)
  ORDER BY id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.orders
    WHERE session_id = p_source_session_id AND status = 'PENDING_APPROVAL'
  ) THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'PENDING_ORDERS_EXIST');
  END IF;

  -- Move orders to target session while preserving source_table_id
  UPDATE public.orders
  SET session_id = p_target_session_id
  WHERE session_id = p_source_session_id;

  -- Re-link active table assignments to target session
  UPDATE public.session_tables
  SET session_id = p_target_session_id
  WHERE session_id = p_source_session_id AND released_at IS NULL;

  -- Mark source session as MERGED so old QR tokens redirect cleanly
  UPDATE public.table_sessions
  SET status = 'MERGED', merged_into_id = p_target_session_id, closed_at = NOW()
  WHERE id = p_source_session_id;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, after_data)
  VALUES (v_staff_id, 'MERGE_TABLE', 'table_sessions', p_target_session_id, jsonb_build_object('source_session_id', p_source_session_id));

  RETURN jsonb_build_object('ok', TRUE, 'target_session_id', p_target_session_id);
END;
$$;

-- 4.5 Process Payment (Supports Split Cash + Transfer + Slip URL) & Close Table
CREATE OR REPLACE FUNCTION public.process_payment_and_close(
  p_bill_id UUID,
  p_payments JSONB, -- [{"method":"CASH"|"TRANSFER","amount":200,"reference":"..."}]
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_id UUID := public.current_staff_id();
  v_bill RECORD;
  v_unserved_count NUMERIC;
  v_sum_paid NUMERIC(12,2) := 0;
  v_pay JSONB;
BEGIN
  IF v_staff_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_bill FROM public.bills WHERE id = p_bill_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'BILL_NOT_FOUND';
  END IF;

  IF v_bill.status = 'PAID' THEN
    RETURN jsonb_build_object('ok', TRUE, 'already_paid', TRUE, 'bill_id', p_bill_id);
  END IF;

  -- BR-13: Ensure no unserved items remain before closing table
  SELECT COALESCE(SUM(oi.ordered_qty - oi.served_qty - oi.cancelled_qty), 0)
  INTO v_unserved_count
  FROM public.orders o
  JOIN public.order_items oi ON oi.order_id = o.id
  WHERE o.session_id = v_bill.session_id AND o.status = 'CONFIRMED';

  IF v_unserved_count > 0 THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'UNSERVED_ITEMS_REMAIN', 'unserved_qty', v_unserved_count);
  END IF;

  -- Validate split payment total matches bill.total
  FOR v_pay IN SELECT * FROM jsonb_array_elements(p_payments)
  LOOP
    v_sum_paid := v_sum_paid + (v_pay->>'amount')::NUMERIC(12,2);
  END LOOP;

  IF v_sum_paid <> v_bill.total THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'AMOUNT_MISMATCH', 'expected', v_bill.total, 'received', v_sum_paid);
  END IF;

  -- Insert each payment leg (Cash / Transfer)
  FOR v_pay IN SELECT * FROM jsonb_array_elements(p_payments)
  LOOP
    INSERT INTO public.payments (
      bill_id, amount, method, reference, received_by, status, idempotency_key
    ) VALUES (
      p_bill_id,
      (v_pay->>'amount')::NUMERIC(12,2),
      (v_pay->>'method')::public.payment_method,
      v_pay->>'reference',
      v_staff_id,
      'PAID',
      CASE WHEN p_idempotency_key IS NOT NULL THEN p_idempotency_key || '-' || (v_pay->>'method') ELSE NULL END
    );
  END LOOP;

  -- Mark bill PAID
  UPDATE public.bills SET status = 'PAID', paid_at = NOW() WHERE id = p_bill_id;

  -- Close session, release tables, and revoke per-session QR tokens (static table_code stays ready for next customer)
  UPDATE public.table_sessions SET status = 'CLOSED', closed_at = NOW() WHERE id = v_bill.session_id;
  UPDATE public.session_tables SET released_at = NOW() WHERE session_id = v_bill.session_id AND released_at IS NULL;
  UPDATE public.qr_tokens SET revoked_at = NOW() WHERE session_id = v_bill.session_id AND revoked_at IS NULL;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, after_data)
  VALUES (v_staff_id, 'PROCESS_PAYMENT_CLOSE', 'bills', p_bill_id, jsonb_build_object('total', v_bill.total, 'payments', p_payments));

  RETURN jsonb_build_object('ok', TRUE, 'bill_id', p_bill_id, 'session_id', v_bill.session_id, 'status', 'CLOSED');
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. SUPABASE REALTIME & INITIAL SEED DATA (10 TABLES + CATEGORIES)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE
      public.table_sessions,
      public.orders,
      public.order_items,
      public.service_requests,
      public.bills,
      public.notifications;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Seed 10 Tables with permanent Static QR codes (TBL-01 .. TBL-10)
INSERT INTO public.restaurant_tables (table_number, table_code)
VALUES
  ('01', 'TBL-01'), ('02', 'TBL-02'), ('03', 'TBL-03'), ('04', 'TBL-04'), ('05', 'TBL-05'),
  ('06', 'TBL-06'), ('07', 'TBL-07'), ('08', 'TBL-08'), ('09', 'TBL-09'), ('10', 'TBL-10')
ON CONFLICT (table_number) DO NOTHING;

-- Seed Menu Categories
INSERT INTO public.menu_categories (name, display_order)
VALUES
  ('ของทอด/กับแกล้ม', 1),
  ('อาหารจานเดียว', 2),
  ('กับข้าว', 3),
  ('ต้ม/ยำ', 4),
  ('ปิ้งย่าง', 5),
  ('เครื่องดื่ม', 6),
  ('ของหวาน/ผลไม้', 7)
ON CONFLICT (name) DO NOTHING;

-- Seed Inventory Categories
INSERT INTO public.inventory_categories (name)
VALUES
  ('เครื่องดื่มแอลกอฮอล์'),
  ('เครื่องดื่มทั่วไป'),
  ('เนื้อสัตว์/อาหารทะเล'),
  ('อาหารแช่แข็ง'),
  ('อาหารแปรรูป'),
  ('ผักสด'),
  ('ข้าว/อาหารแห้ง'),
  ('เครื่องปรุง'),
  ('ของใช้สิ้นเปลือง')
ON CONFLICT (name) DO NOTHING;

-- Seed Operating Expense Categories
INSERT INTO public.expense_categories (name, expense_type)
VALUES
  ('ค่าไฟฟ้า', 'OPERATING'),
  ('ค่าน้ำประปา', 'OPERATING'),
  ('ค่าอินเทอร์เน็ต', 'OPERATING'),
  ('ค่าเช่าสถานที่', 'OPERATING'),
  ('ค่าแรง', 'OPERATING'),
  ('ของใช้สิ้นเปลือง', 'OPERATING'),
  ('ค่าซ่อมบำรุง', 'OPERATING'),
  ('อื่น ๆ', 'OPERATING')
ON CONFLICT (name) DO NOTHING;

COMMIT;
