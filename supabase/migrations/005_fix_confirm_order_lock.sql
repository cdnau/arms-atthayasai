-- [TAG: FIX_CONFIRM_ORDER] ยืนยันออเดอร์ไม่ได้ทุกครั้ง
-- เดิม: query เช็กสต๊อกใช้ GROUP BY ร่วมกับ FOR UPDATE OF ii
--       PostgreSQL ไม่อนุญาต -> ERROR 0A000 "FOR UPDATE is not allowed with GROUP BY clause"
-- แก้: ล็อกแถว inventory_items ก่อน (เรียงตาม id กัน deadlock) แล้วค่อยคำนวณยอดที่ต้องใช้แบบไม่ล็อก
-- วิธีใช้: Supabase Dashboard -> SQL Editor -> วางไฟล์นี้ทั้งไฟล์ -> Run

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
  PERFORM 1
  FROM public.inventory_items ii
  WHERE ii.id IN (
    SELECT ri.inventory_id
    FROM public.order_items oi
    JOIN public.recipe_ingredients ri ON ri.recipe_id = oi.recipe_id
    WHERE oi.order_id = p_order_id
  )
  ORDER BY ii.id
  FOR UPDATE;

  -- Compute availability on the now-locked rows (no FOR UPDATE here: GROUP BY forbids it)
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

GRANT EXECUTE ON FUNCTION public.confirm_order(UUID, BOOLEAN) TO authenticated;
