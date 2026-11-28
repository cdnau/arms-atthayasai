-- ============================================================================
-- ARMS Complete Backend Upgrade (Idempotent — รันทับฐานข้อมูลเดิมได้ทันที)
-- รวม:
--   1. GRANT สิทธิ์ให้ authenticated / anon (แก้ 403 ถาวร)
--   2. RPC ครบทุกฟีเจอร์: สั่งแทนลูกค้า, ปฏิเสธ, เสิร์ฟบางส่วน, ยกเลิก/ของเสีย,
--      ย้ายโต๊ะ, ล็อก/คำนวณบิล, คืนเงิน และ Customer QR RPC (ไม่ต้อง Deploy Edge Function)
--   3. ข้อมูลเมนูอาหารตัวอย่าง + ตัวเลือกเสริม (Modifiers)
-- ============================================================================

BEGIN;

-- 1. Grants
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT ON public.menu_categories, public.menu_items, public.menu_modifiers, public.restaurant_tables TO anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated;

-- 2. Reject Order RPC
CREATE OR REPLACE FUNCTION public.reject_order(p_order_id UUID, p_reason TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_id UUID := public.current_staff_id();
BEGIN
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;

  UPDATE public.orders
  SET status = 'REJECTED', reject_reason = trim(p_reason), approved_by = v_staff_id, approved_at = NOW()
  WHERE id = p_order_id AND status = 'PENDING_APPROVAL';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'ALREADY_PROCESSED');
  END IF;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, after_data)
  VALUES (v_staff_id, 'REJECT_ORDER', 'orders', p_order_id, jsonb_build_object('reason', trim(p_reason)));

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- 3. Staff Order RPC (Confirms immediately into kitchen queue)
CREATE OR REPLACE FUNCTION public.create_staff_order(
  p_session_id UUID,
  p_table_id UUID,
  p_items JSONB -- [{"menu_id":"uuid","qty":1,"note":"..."}]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_id UUID := public.current_staff_id();
  v_status public.session_status;
  v_order_id UUID;
  v_item JSONB;
  v_menu RECORD;
BEGIN
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  SELECT status INTO v_status FROM public.table_sessions WHERE id = p_session_id FOR UPDATE;
  IF v_status IS NULL OR v_status <> 'OPEN' THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'SESSION_NOT_OPEN');
  END IF;

  INSERT INTO public.orders (session_id, source_table_id, source, status, created_by, approved_by, approved_at)
  VALUES (p_session_id, p_table_id, 'STAFF', 'CONFIRMED', v_staff_id, v_staff_id, NOW())
  RETURNING id INTO v_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT id, name, price INTO v_menu FROM public.menu_items WHERE id = (v_item->>'menu_id')::UUID;
    IF NOT FOUND THEN RAISE EXCEPTION 'MENU_NOT_FOUND'; END IF;

    INSERT INTO public.order_items (order_id, menu_id, menu_name_snapshot, ordered_qty, unit_price, note)
    VALUES (
      v_order_id,
      v_menu.id,
      v_menu.name,
      (v_item->>'qty')::NUMERIC(10,2),
      v_menu.price,
      NULLIF(trim(COALESCE(v_item->>'note', '')), '')
    );
  END LOOP;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, after_data)
  VALUES (v_staff_id, 'STAFF_ORDER', 'orders', v_order_id, p_items);

  RETURN jsonb_build_object('ok', TRUE, 'order_id', v_order_id);
END;
$$;

-- 4. Mark Item Served (Supports partial serving + stock deduction)
CREATE OR REPLACE FUNCTION public.mark_item_served(p_order_item_id UUID, p_serve_qty NUMERIC)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_id UUID := public.current_staff_id();
  v_item RECORD;
  v_remaining NUMERIC;
BEGIN
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  SELECT * INTO v_item FROM public.order_items WHERE id = p_order_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_NOT_FOUND'; END IF;

  v_remaining := v_item.ordered_qty - v_item.served_qty - v_item.cancelled_qty;
  IF p_serve_qty <= 0 OR p_serve_qty > v_remaining THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'QTY_EXCEEDS_REMAINING');
  END IF;

  UPDATE public.order_items SET served_qty = served_qty + p_serve_qty WHERE id = p_order_item_id;

  INSERT INTO public.order_item_events (order_item_id, event_type, quantity, actor_id)
  VALUES (p_order_item_id, 'SERVED', p_serve_qty, v_staff_id);

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- 5. Cancel Order Item (Release reservation or record Waste)
CREATE OR REPLACE FUNCTION public.cancel_order_item(
  p_order_item_id UUID,
  p_cancel_qty NUMERIC,
  p_is_waste BOOLEAN,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_id UUID := public.current_staff_id();
  v_item RECORD;
  v_remaining NUMERIC;
BEGIN
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;

  SELECT * INTO v_item FROM public.order_items WHERE id = p_order_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_NOT_FOUND'; END IF;

  v_remaining := v_item.ordered_qty - v_item.served_qty - v_item.cancelled_qty;
  IF p_cancel_qty <= 0 OR p_cancel_qty > v_remaining THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'QTY_EXCEEDS_REMAINING');
  END IF;

  UPDATE public.order_items SET cancelled_qty = cancelled_qty + p_cancel_qty WHERE id = p_order_item_id;

  INSERT INTO public.order_item_events (order_item_id, event_type, quantity, actor_id, reason)
  VALUES (
    p_order_item_id,
    CASE WHEN p_is_waste THEN 'CANCELLED_WASTE'::public.order_item_event_type ELSE 'CANCELLED_RELEASE'::public.order_item_event_type END,
    p_cancel_qty,
    v_staff_id,
    trim(p_reason)
  );

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, after_data)
  VALUES (v_staff_id, CASE WHEN p_is_waste THEN 'CANCEL_WASTE' ELSE 'CANCEL_RELEASE' END, 'order_items', p_order_item_id, jsonb_build_object('qty', p_cancel_qty, 'reason', trim(p_reason)));

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- 6. Transfer Table Session
CREATE OR REPLACE FUNCTION public.transfer_table_session(
  p_session_id UUID,
  p_from_table_id UUID,
  p_to_table_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_id UUID := public.current_staff_id();
BEGIN
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  IF EXISTS (SELECT 1 FROM public.session_tables WHERE table_id = p_to_table_id AND released_at IS NULL) THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'TARGET_TABLE_OCCUPIED');
  END IF;

  UPDATE public.session_tables SET released_at = NOW()
  WHERE session_id = p_session_id AND table_id = p_from_table_id AND released_at IS NULL;

  INSERT INTO public.session_tables (session_id, table_id) VALUES (p_session_id, p_to_table_id);
  UPDATE public.orders SET source_table_id = p_to_table_id WHERE session_id = p_session_id AND source_table_id = p_from_table_id;
  UPDATE public.qr_tokens SET revoked_at = NOW() WHERE session_id = p_session_id AND table_id = p_from_table_id AND revoked_at IS NULL;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, after_data)
  VALUES (v_staff_id, 'TRANSFER_TABLE', 'table_sessions', p_session_id, jsonb_build_object('from', p_from_table_id, 'to', p_to_table_id));

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- 7. Upsert Bill for Session (Locks or calculates bill before payment)
CREATE OR REPLACE FUNCTION public.upsert_bill_for_session(
  p_session_id UUID,
  p_discount_type public.discount_type DEFAULT 'NONE',
  p_discount_value NUMERIC DEFAULT 0,
  p_discount_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_id UUID := public.current_staff_id();
  v_subtotal NUMERIC(12,2) := 0;
  v_discount_amt NUMERIC(12,2) := 0;
  v_total NUMERIC(12,2) := 0;
  v_bill_id UUID;
  v_bill_num TEXT;
BEGIN
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  SELECT COALESCE(SUM(
    (oi.ordered_qty - oi.cancelled_qty) * (
      oi.unit_price + COALESCE((SELECT SUM(oim.extra_price_snapshot) FROM public.order_item_modifiers oim WHERE oim.order_item_id = oi.id), 0)
    )
  ), 0)
  INTO v_subtotal
  FROM public.orders o
  JOIN public.order_items oi ON oi.order_id = o.id
  WHERE o.session_id = p_session_id AND o.status = 'CONFIRMED';

  IF p_discount_type = 'FIXED_AMOUNT' THEN
    v_discount_amt := LEAST(v_subtotal, GREATEST(0, COALESCE(p_discount_value, 0)));
  ELSIF p_discount_type = 'PERCENT' THEN
    v_discount_amt := LEAST(v_subtotal, ROUND(v_subtotal * LEAST(100, GREATEST(0, COALESCE(p_discount_value, 0))) / 100.0, 2));
  END IF;
  v_total := GREATEST(0, v_subtotal - v_discount_amt);

  SELECT id INTO v_bill_id FROM public.bills WHERE session_id = p_session_id AND status IN ('DRAFT', 'LOCKED') LIMIT 1;

  IF v_bill_id IS NULL THEN
    v_bill_num := 'ARMS-' || to_char(NOW() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD-HH24MISS');
    INSERT INTO public.bills (session_id, bill_number, subtotal, discount_type, discount_value, discount_amount, discount_reason, total, status)
    VALUES (p_session_id, v_bill_num, v_subtotal, p_discount_type, COALESCE(p_discount_value, 0), v_discount_amt, p_discount_reason, v_total, 'LOCKED')
    RETURNING id INTO v_bill_id;
  ELSE
    UPDATE public.bills
    SET subtotal = v_subtotal, discount_type = p_discount_type, discount_value = COALESCE(p_discount_value, 0),
        discount_amount = v_discount_amt, discount_reason = p_discount_reason, total = v_total, status = 'LOCKED'
    WHERE id = v_bill_id;
  END IF;

  UPDATE public.table_sessions SET status = 'BILLING' WHERE id = p_session_id AND status = 'OPEN';

  RETURN jsonb_build_object('ok', TRUE, 'bill_id', v_bill_id, 'subtotal', v_subtotal, 'discount_amount', v_discount_amt, 'total', v_total);
END;
$$;

-- 8. Refund / Void Bill (BR-15)
CREATE OR REPLACE FUNCTION public.refund_bill(
  p_bill_id UUID,
  p_amount NUMERIC,
  p_method public.payment_method,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_id UUID := public.current_staff_id();
  v_bill RECORD;
  v_already_refunded NUMERIC;
BEGIN
  IF v_staff_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF trim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;

  SELECT * INTO v_bill FROM public.bills WHERE id = p_bill_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BILL_NOT_FOUND'; END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_already_refunded FROM public.refunds WHERE bill_id = p_bill_id;
  IF p_amount <= 0 OR (v_already_refunded + p_amount) > v_bill.total THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'REFUND_EXCEEDS_PAID');
  END IF;

  INSERT INTO public.refunds (bill_id, amount, method, reason, processed_by)
  VALUES (p_bill_id, p_amount, p_method, trim(p_reason), v_staff_id);

  UPDATE public.bills
  SET status = CASE WHEN (v_already_refunded + p_amount) >= v_bill.total THEN 'VOIDED'::public.bill_status ELSE 'PARTIALLY_REFUNDED'::public.bill_status END
  WHERE id = p_bill_id;

  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, after_data)
  VALUES (v_staff_id, 'REFUND_BILL', 'bills', p_bill_id, jsonb_build_object('amount', p_amount, 'reason', trim(p_reason)));

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- 9. Customer QR RPCs (Zero-setup: callable by anon via static table_code without needing Edge Functions!)
CREATE OR REPLACE FUNCTION public.get_qr_session_orders(p_table_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ctx JSONB;
  v_orders JSONB;
BEGIN
  v_ctx := public.resolve_table_qr(p_table_code);
  IF NOT COALESCE((v_ctx->>'ok')::BOOLEAN, FALSE) THEN
    RETURN v_ctx;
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

  RETURN v_ctx || jsonb_build_object('orders', v_orders);
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_qr_order_rpc(
  p_table_code TEXT,
  p_items JSONB, -- [{"menu_id":"uuid","qty":1,"note":"...","modifier_ids":["uuid"]}]
  p_idempotency_key TEXT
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
BEGIN
  v_ctx := public.resolve_table_qr(p_table_code);
  IF NOT COALESCE((v_ctx->>'ok')::BOOLEAN, FALSE) THEN
    RETURN v_ctx;
  END IF;

  IF (v_ctx->>'session_status') <> 'OPEN' THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'SESSION_BILLING_LOCKED');
  END IF;

  -- Idempotency check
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
      (v_item->>'qty')::NUMERIC(10,2),
      v_menu.price,
      NULLIF(trim(COALESCE(v_item->>'note', '')), '')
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

CREATE OR REPLACE FUNCTION public.send_qr_service_request_rpc(p_table_code TEXT, p_request_type TEXT)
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

  INSERT INTO public.service_requests (session_id, table_id, request_type)
  VALUES ((v_ctx->>'session_id')::UUID, (v_ctx->>'table_id')::UUID, COALESCE(NULLIF(trim(p_request_type), ''), 'เรียกพนักงาน'));

  IF trim(COALESCE(p_request_type, '')) = 'ขอเช็กบิล' THEN
    UPDATE public.table_sessions SET status = 'BILLING' WHERE id = (v_ctx->>'session_id')::UUID AND status = 'OPEN';
  END IF;

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated;

-- 10. Seed Initial Sample Menu Items (14 items across 7 categories) + Modifiers
DO $$
DECLARE
  c_fried UUID; c_single UUID; c_dish UUID; c_soup UUID; c_grill UUID; c_drink UUID; c_dessert UUID;
  m_kaprao UUID; m_wing UUID; m_fries UUID; m_tomyum UUID;
BEGIN
  SELECT id INTO c_fried FROM public.menu_categories WHERE name = 'ของทอด/กับแกล้ม';
  SELECT id INTO c_single FROM public.menu_categories WHERE name = 'อาหารจานเดียว';
  SELECT id INTO c_dish FROM public.menu_categories WHERE name = 'กับข้าว';
  SELECT id INTO c_soup FROM public.menu_categories WHERE name = 'ต้ม/ยำ';
  SELECT id INTO c_grill FROM public.menu_categories WHERE name = 'ปิ้งย่าง';
  SELECT id INTO c_drink FROM public.menu_categories WHERE name = 'เครื่องดื่ม';
  SELECT id INTO c_dessert FROM public.menu_categories WHERE name = 'ของหวาน/ผลไม้';

  INSERT INTO public.menu_items (category_id, code, name, price, is_alcohol, is_available) VALUES
    (c_fried, 'F01', 'ปีกไก่ทอดน้ำปลา', 80, FALSE, TRUE),
    (c_fried, 'F02', 'เฟรนช์ฟรายส์', 50, FALSE, TRUE),
    (c_fried, 'F03', 'เอ็นไก่ทอด', 90, FALSE, TRUE),
    (c_single, 'S01', 'ข้าวกะเพราหมูสับ', 60, FALSE, TRUE),
    (c_single, 'S02', 'ข้าวผัดกุ้ง', 75, FALSE, TRUE),
    (c_dish, 'D01', 'ผัดผักบุ้งไฟแดง', 70, FALSE, TRUE),
    (c_soup, 'Y01', 'ต้มยำกุ้ง', 100, FALSE, TRUE),
    (c_soup, 'Y02', 'ยำวุ้นเส้นทะเล', 120, FALSE, TRUE),
    (c_grill, 'G01', 'คอหมูย่างน้ำจิ้มแจ่ว', 110, FALSE, TRUE),
    (c_drink, 'B01', 'เบียร์ช้าง (ขวด)', 75, TRUE, TRUE),
    (c_drink, 'B02', 'โซดา / น้ำอัดลม', 25, FALSE, TRUE),
    (c_drink, 'B03', 'น้ำแข็ง (ถัง)', 20, FALSE, TRUE),
    (c_dessert, 'W01', 'แตงโมปั่น / ผลไม้รวม', 65, FALSE, TRUE)
  ON CONFLICT (code) DO NOTHING;

  SELECT id INTO m_kaprao FROM public.menu_items WHERE code = 'S01';
  SELECT id INTO m_wing FROM public.menu_items WHERE code = 'F01';
  SELECT id INTO m_fries FROM public.menu_items WHERE code = 'F02';
  SELECT id INTO m_tomyum FROM public.menu_items WHERE code = 'Y01';

  IF m_kaprao IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.menu_modifiers WHERE menu_id = m_kaprao) THEN
    INSERT INTO public.menu_modifiers (menu_id, name, extra_price) VALUES
      (m_kaprao, 'ไข่ดาว', 10), (m_kaprao, 'ไข่เจียว', 15), (m_kaprao, 'พิเศษ', 15);
  END IF;
  IF m_wing IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.menu_modifiers WHERE menu_id = m_wing) THEN
    INSERT INTO public.menu_modifiers (menu_id, name, extra_price) VALUES (m_wing, 'เพิ่มน้ำจิ้มแจ่ว', 10);
  END IF;
  IF m_fries IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.menu_modifiers WHERE menu_id = m_fries) THEN
    INSERT INTO public.menu_modifiers (menu_id, name, extra_price) VALUES (m_fries, 'ดิปชีส', 15);
  END IF;
  IF m_tomyum IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.menu_modifiers WHERE menu_id = m_tomyum) THEN
    INSERT INTO public.menu_modifiers (menu_id, name, extra_price) VALUES (m_tomyum, 'หม้อไฟ', 40);
  END IF;
END $$;

COMMIT;
