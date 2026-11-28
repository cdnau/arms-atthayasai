-- [TAG: QR_GEOFENCE] กันคนนอกร้านที่ถือลิงก์ ?qr=TBL-XX (เช่น เปิดจากประวัติเบราว์เซอร์) มาสั่งอาหาร/เรียกพนักงาน/ขอเช็กบิล
--
-- หลักการ:
--   1) ลูกค้ากดสั่งครั้งแรก -> มือถือส่งพิกัด GPS -> claim_qr_pass() เช็กว่าอยู่ในรัศมีร้าน
--   2) ผ่าน -> ได้ "บัตรผ่าน" (pass) สุ่ม ผูกกับรอบโต๊ะ (session) นี้เท่านั้น เก็บใน localStorage ของเครื่อง
--   3) สั่งอาหาร / เรียกพนักงาน / ขอเช็กบิล / ดูประวัติออเดอร์ ต้องแนบ pass ที่ตรงกับรอบโต๊ะปัจจุบัน
--   4) ปิดโต๊ะแล้วเปิดรอบใหม่ = pass เก่าใช้ไม่ได้ทันที ต้องยืนยันตำแหน่งใหม่ (คนนอกร้านจึงผ่านไม่ได้)
-- เก็บเฉพาะ hash ของ pass ไม่เก็บพิกัดลูกค้า (เก็บแค่ระยะห่างจากร้านไว้ตรวจสอบย้อนหลัง)
--
-- วิธีใช้: Supabase Dashboard -> SQL Editor -> วางไฟล์นี้ทั้งไฟล์ -> Run
-- ปรับพิกัด/รัศมีภายหลัง:  UPDATE public.geofence_settings SET radius_m = 150 WHERE id = 1;
-- ปิดการเช็กตำแหน่งชั่วคราว: UPDATE public.geofence_settings SET enabled = FALSE WHERE id = 1;

-- ---------------------------------------------------------------- settings
CREATE TABLE IF NOT EXISTS public.geofence_settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  radius_m INT NOT NULL DEFAULT 100 CHECK (radius_m BETWEEN 20 AND 5000),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.geofence_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "staff_all_geofence_settings" ON public.geofence_settings;
CREATE POLICY "staff_all_geofence_settings" ON public.geofence_settings
  FOR ALL TO authenticated USING (public.is_active_staff()) WITH CHECK (public.is_active_staff());

INSERT INTO public.geofence_settings (id, latitude, longitude, radius_m, enabled)
VALUES (1, 13.6961819, 100.8276570, 100, TRUE)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------- device passes
CREATE TABLE IF NOT EXISTS public.qr_device_passes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.table_sessions(id) ON DELETE CASCADE,
  table_id UUID NOT NULL REFERENCES public.restaurant_tables(id) ON DELETE CASCADE,
  pass_hash TEXT NOT NULL UNIQUE,
  distance_m INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS qr_device_passes_session_idx ON public.qr_device_passes(session_id);
ALTER TABLE public.qr_device_passes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "staff_select_qr_device_passes" ON public.qr_device_passes;
CREATE POLICY "staff_select_qr_device_passes" ON public.qr_device_passes
  FOR SELECT TO authenticated USING (public.is_active_staff());

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public.qr_distance_m(lat1 DOUBLE PRECISION, lng1 DOUBLE PRECISION, lat2 DOUBLE PRECISION, lng2 DOUBLE PRECISION)
RETURNS DOUBLE PRECISION
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
  ));
$$;

CREATE OR REPLACE FUNCTION public.qr_pass_valid(p_session_id UUID, p_pass TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_pass IS NOT NULL AND length(p_pass) BETWEEN 32 AND 128 AND EXISTS (
    SELECT 1 FROM public.qr_device_passes
    WHERE session_id = p_session_id AND pass_hash = encode(extensions.digest(p_pass, 'sha256'), 'hex')
  );
$$;
REVOKE ALL ON FUNCTION public.qr_pass_valid(UUID, TEXT) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- claim a pass (needs to be inside the shop)
CREATE OR REPLACE FUNCTION public.claim_qr_pass(
  p_table_code TEXT,
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION,
  p_accuracy_m DOUBLE PRECISION DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ctx JSONB;
  v_geo RECORD;
  v_distance DOUBLE PRECISION;
  v_allowance DOUBLE PRECISION;
  v_raw TEXT;
  v_count INT;
BEGIN
  v_ctx := public.resolve_table_qr(p_table_code);
  IF NOT COALESCE((v_ctx->>'ok')::BOOLEAN, FALSE) THEN
    RETURN v_ctx;
  END IF;

  SELECT * INTO v_geo FROM public.geofence_settings WHERE id = 1;

  IF FOUND AND v_geo.enabled THEN
    IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
      RETURN jsonb_build_object('ok', FALSE, 'error', 'LOCATION_REQUIRED');
    END IF;
    v_distance := public.qr_distance_m(v_geo.latitude, v_geo.longitude, p_lat, p_lng);
    -- เผื่อความคลาดเคลื่อน GPS ในอาคาร สูงสุด 50 ม.
    v_allowance := LEAST(GREATEST(COALESCE(p_accuracy_m, 0), 0), 50);
    IF v_distance > v_geo.radius_m + v_allowance THEN
      RETURN jsonb_build_object('ok', FALSE, 'error', 'OUT_OF_RANGE', 'distance_m', round(v_distance));
    END IF;
  END IF;

  -- กันสแปมสร้าง pass ไม่จำกัด
  SELECT count(*) INTO v_count FROM public.qr_device_passes WHERE session_id = (v_ctx->>'session_id')::UUID;
  IF v_count >= 40 THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'TOO_MANY_DEVICES');
  END IF;

  v_raw := encode(extensions.gen_random_bytes(24), 'hex');
  INSERT INTO public.qr_device_passes (session_id, table_id, pass_hash, distance_m)
  VALUES ((v_ctx->>'session_id')::UUID, (v_ctx->>'table_id')::UUID, encode(extensions.digest(v_raw, 'sha256'), 'hex'), round(v_distance));

  RETURN jsonb_build_object('ok', TRUE, 'pass', v_raw, 'session_id', v_ctx->>'session_id');
END;
$$;

-- ---------------------------------------------------------------- read orders (history only with a valid pass)
DROP FUNCTION IF EXISTS public.get_qr_session_orders(TEXT);
CREATE OR REPLACE FUNCTION public.get_qr_session_orders(p_table_code TEXT, p_pass TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ctx JSONB;
  v_orders JSONB;
  v_valid BOOLEAN;
BEGIN
  v_ctx := public.resolve_table_qr(p_table_code);
  IF NOT COALESCE((v_ctx->>'ok')::BOOLEAN, FALSE) THEN
    RETURN v_ctx;
  END IF;

  v_valid := public.qr_pass_valid((v_ctx->>'session_id')::UUID, p_pass);
  IF NOT v_valid THEN
    RETURN v_ctx || jsonb_build_object('orders', '[]'::jsonb, 'pass_valid', FALSE);
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', o.id,
      'source_table_id', o.source_table_id,
      'source_table_number', rt.table_number,
      'source', o.source,
      'status', o.status,
      'reject_reason', o.reject_reason,
      'created_at', o.created_at,
      'order_items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', oi.id,
          'menu_name_snapshot', oi.menu_name_snapshot,
          'ordered_qty', oi.ordered_qty,
          'served_qty', oi.served_qty,
          'cancelled_qty', oi.cancelled_qty,
          'unit_price', oi.unit_price,
          'note', oi.note,
          'modifiers', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('name_snapshot', m.name_snapshot, 'extra_price_snapshot', m.extra_price_snapshot))
            FROM public.order_item_modifiers m WHERE m.order_item_id = oi.id
          ), '[]'::jsonb)
        ))
        FROM public.order_items oi WHERE oi.order_id = o.id
      ), '[]'::jsonb)
    ) ORDER BY o.created_at DESC
  ), '[]'::jsonb)
  INTO v_orders
  FROM public.orders o
  JOIN public.restaurant_tables rt ON rt.id = o.source_table_id
  WHERE o.session_id = (v_ctx->>'session_id')::UUID;

  RETURN v_ctx || jsonb_build_object('orders', v_orders, 'pass_valid', TRUE);
END;
$$;

-- ---------------------------------------------------------------- submit order (pass required)
DROP FUNCTION IF EXISTS public.submit_qr_order_rpc(TEXT, JSONB, TEXT);
CREATE OR REPLACE FUNCTION public.submit_qr_order_rpc(
  p_table_code TEXT,
  p_items JSONB,
  p_idempotency_key TEXT,
  p_pass TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ctx JSONB;
  v_order_id UUID;
  v_order_item_id UUID;
  v_item JSONB;
  v_menu RECORD;
  v_mod_id UUID;
  v_mod RECORD;
  v_qty_text TEXT;
BEGIN
  v_ctx := public.resolve_table_qr(p_table_code);
  IF NOT COALESCE((v_ctx->>'ok')::BOOLEAN, FALSE) THEN
    RETURN v_ctx;
  END IF;

  IF NOT public.qr_pass_valid((v_ctx->>'session_id')::UUID, p_pass) THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'PASS_REQUIRED');
  END IF;

  IF (v_ctx->>'session_status') <> 'OPEN' THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'SESSION_BILLING_LOCKED');
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'EMPTY_ORDER');
  END IF;
  IF jsonb_array_length(p_items) > 50 THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'TOO_MANY_ITEMS');
  END IF;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty_text := v_item->>'qty';
    IF v_qty_text IS NULL OR v_qty_text !~ '^[0-9]{1,2}$' OR v_qty_text::INT < 1 OR v_qty_text::INT > 99 THEN
      RETURN jsonb_build_object('ok', FALSE, 'error', 'INVALID_QTY');
    END IF;
  END LOOP;

  SELECT id INTO v_order_id FROM public.orders WHERE idempotency_key = p_idempotency_key;
  IF v_order_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', TRUE, 'order_id', v_order_id, 'duplicate', TRUE);
  END IF;

  INSERT INTO public.orders (session_id, source_table_id, source, status, idempotency_key)
  VALUES ((v_ctx->>'session_id')::UUID, (v_ctx->>'table_id')::UUID, 'CUSTOMER_QR', 'PENDING_APPROVAL', p_idempotency_key)
  RETURNING id INTO v_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT id, name, price, is_available INTO v_menu FROM public.menu_items WHERE id = (v_item->>'menu_id')::UUID;
    IF NOT FOUND OR NOT v_menu.is_available THEN
      RAISE EXCEPTION 'MENU_UNAVAILABLE';
    END IF;

    INSERT INTO public.order_items (order_id, menu_id, menu_name_snapshot, ordered_qty, unit_price, note)
    VALUES (
      v_order_id, v_menu.id, v_menu.name,
      (v_item->>'qty')::INT,
      v_menu.price,
      NULLIF(left(trim(COALESCE(v_item->>'note', '')), 200), '')
    )
    RETURNING id INTO v_order_item_id;

    IF v_item ? 'modifier_ids' THEN
      FOR v_mod_id IN SELECT (jsonb_array_elements_text(v_item->'modifier_ids'))::UUID
      LOOP
        SELECT name, extra_price INTO v_mod FROM public.menu_modifiers WHERE id = v_mod_id AND is_available = TRUE;
        IF FOUND THEN
          INSERT INTO public.order_item_modifiers (order_item_id, modifier_id, name_snapshot, extra_price_snapshot)
          VALUES (v_order_item_id, v_mod_id, v_mod.name, v_mod.extra_price);
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', TRUE, 'order_id', v_order_id);
END;
$$;

-- ---------------------------------------------------------------- call staff / request bill (pass required)
DROP FUNCTION IF EXISTS public.send_qr_service_request_rpc(TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.send_qr_service_request_rpc(p_table_code TEXT, p_request_type TEXT, p_pass TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ctx JSONB;
BEGIN
  v_ctx := public.resolve_table_qr(p_table_code);
  IF NOT COALESCE((v_ctx->>'ok')::BOOLEAN, FALSE) THEN
    RETURN v_ctx;
  END IF;

  IF NOT public.qr_pass_valid((v_ctx->>'session_id')::UUID, p_pass) THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'PASS_REQUIRED');
  END IF;

  INSERT INTO public.service_requests (session_id, table_id, request_type)
  VALUES ((v_ctx->>'session_id')::UUID, (v_ctx->>'table_id')::UUID, COALESCE(NULLIF(left(trim(p_request_type), 50), ''), 'เรียกพนักงาน'));

  IF trim(COALESCE(p_request_type, '')) = 'ขอเช็กบิล' THEN
    UPDATE public.table_sessions SET status = 'BILLING' WHERE id = (v_ctx->>'session_id')::UUID AND status = 'OPEN';
  END IF;

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_qr_pass(TEXT, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_qr_session_orders(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_qr_order_rpc(TEXT, JSONB, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_qr_service_request_rpc(TEXT, TEXT, TEXT) TO anon, authenticated;
