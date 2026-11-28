-- [TAG: QR_QTY_VALIDATION] ตรวจจำนวนที่ลูกค้าสั่งผ่าน QR ฝั่ง Server
-- เดิม submit_qr_order_rpc รับ qty อะไรก็ได้ (ติดลบ / 0 / ทศนิยม / หลักพัน) ถ้ายิง API ตรง
-- ไฟล์นี้ปฏิเสธออเดอร์ที่: ไม่มีรายการ, เกิน 50 รายการ, qty ไม่ใช่จำนวนเต็ม 1–99
-- วิธีใช้: Supabase Dashboard -> SQL Editor -> วางไฟล์นี้ทั้งไฟล์ -> Run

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
  v_qty_text TEXT;
BEGIN
  v_ctx := public.resolve_table_qr(p_table_code);
  IF NOT COALESCE((v_ctx->>'ok')::BOOLEAN, FALSE) THEN
    RETURN v_ctx;
  END IF;

  IF (v_ctx->>'session_status') <> 'OPEN' THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'SESSION_BILLING_LOCKED');
  END IF;

  -- Validate payload before writing anything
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

GRANT EXECUTE ON FUNCTION public.submit_qr_order_rpc(TEXT, JSONB, TEXT) TO anon, authenticated;
