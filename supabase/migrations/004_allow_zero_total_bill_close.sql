-- [TAG: ZERO_BILL_CLOSE] ปิดโต๊ะที่ยอด ฿0 ได้ (เช่น ลูกค้านั่งแล้วไม่ได้สั่ง หรือออเดอร์ถูกปฏิเสธหมด)
-- เดิม: แอปส่งรายการจ่าย "เงินสด ฿0" แต่ตาราง payments บังคับ amount > 0 -> ปิดโต๊ะไม่ได้ (error ขึ้น [object Object])
-- แก้: ข้ามรายการจ่ายที่เป็น 0, ปฏิเสธยอดติดลบ/ไม่ใช่ตัวเลข, วิธีจ่ายต้องเป็น CASH หรือ TRANSFER
-- วิธีใช้: Supabase Dashboard -> SQL Editor -> วางไฟล์นี้ทั้งไฟล์ -> Run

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
  v_amount NUMERIC(12,2);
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

  IF p_payments IS NULL OR jsonb_typeof(p_payments) <> 'array' THEN
    p_payments := '[]'::JSONB;
  END IF;

  -- Validate each leg, then the total
  FOR v_pay IN SELECT * FROM jsonb_array_elements(p_payments)
  LOOP
    IF COALESCE(v_pay->>'amount', '') !~ '^[0-9]+(\.[0-9]+)?$' THEN
      RETURN jsonb_build_object('ok', FALSE, 'error', 'INVALID_AMOUNT');
    END IF;
    IF COALESCE(v_pay->>'method', '') NOT IN ('CASH', 'TRANSFER') THEN
      RETURN jsonb_build_object('ok', FALSE, 'error', 'INVALID_METHOD');
    END IF;
    v_sum_paid := v_sum_paid + (v_pay->>'amount')::NUMERIC(12,2);
  END LOOP;

  IF v_sum_paid <> v_bill.total THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'AMOUNT_MISMATCH', 'expected', v_bill.total, 'received', v_sum_paid);
  END IF;

  -- Insert each non-zero payment leg (a ฿0 bill closes with no payment rows)
  FOR v_pay IN SELECT * FROM jsonb_array_elements(p_payments)
  LOOP
    v_amount := (v_pay->>'amount')::NUMERIC(12,2);
    CONTINUE WHEN v_amount = 0;
    INSERT INTO public.payments (
      bill_id, amount, method, reference, received_by, status, idempotency_key
    ) VALUES (
      p_bill_id,
      v_amount,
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

GRANT EXECUTE ON FUNCTION public.process_payment_and_close(UUID, JSONB, TEXT) TO authenticated;
