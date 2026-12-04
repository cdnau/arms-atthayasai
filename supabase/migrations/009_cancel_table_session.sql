BEGIN;
CREATE OR REPLACE FUNCTION public.cancel_table_session(
  p_session_id uuid, p_reason text, p_is_waste boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  staff_id uuid := public.current_staff_id();
  session_state public.session_status;
  item record;
  result jsonb;
  reservation record;
  release_quantity numeric;
BEGIN
  IF staff_id IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF nullif(trim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;
  SELECT status INTO session_state FROM public.table_sessions WHERE id=p_session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SESSION_NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM public.audit_logs WHERE entity_id=p_session_id AND action='CANCEL_TABLE') THEN
    RETURN jsonb_build_object('ok',true,'already_cancelled',true);
  END IF;
  IF session_state NOT IN ('OPEN','BILLING') THEN RAISE EXCEPTION 'SESSION_NOT_OPEN'; END IF;
  PERFORM id FROM public.bills WHERE session_id=p_session_id ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.bills b WHERE b.session_id=p_session_id AND
    (b.status IN ('PAID','PARTIALLY_REFUNDED') OR EXISTS(SELECT 1 FROM public.payments p WHERE p.bill_id=b.id AND p.status='PAID' AND p.amount>0))) THEN
    RAISE EXCEPTION 'PAYMENT_EXISTS';
  END IF;
  PERFORM id FROM public.orders WHERE session_id=p_session_id ORDER BY id FOR UPDATE;
  FOR item IN SELECT oi.* FROM public.order_items oi JOIN public.orders o ON o.id=oi.order_id
    WHERE o.session_id=p_session_id AND o.status='CONFIRMED' ORDER BY oi.id FOR UPDATE OF oi
  LOOP
    IF item.ordered_qty-item.served_qty-item.cancelled_qty>0 THEN
      result := public.cancel_order_item(item.id,item.ordered_qty-item.served_qty-item.cancelled_qty,coalesce(p_is_waste,false),trim(p_reason));
      IF NOT coalesce((result->>'ok')::boolean,false) THEN RAISE EXCEPTION 'ITEM_CANCEL_FAILED'; END IF;
      FOR reservation IN SELECT * FROM public.stock_reservations
        WHERE order_item_id=item.id ORDER BY inventory_id,id FOR UPDATE
      LOOP
        release_quantity := least(
          reservation.reserved_qty-reservation.consumed_qty-reservation.released_qty,
          reservation.reserved_qty*(item.ordered_qty-item.served_qty-item.cancelled_qty)/item.ordered_qty
        );
        IF release_quantity>0 THEN
          IF coalesce(p_is_waste,false) THEN
            UPDATE public.inventory_items SET stock_qty=stock_qty-release_quantity WHERE id=reservation.inventory_id;
            UPDATE public.stock_reservations SET consumed_qty=consumed_qty+release_quantity WHERE id=reservation.id;
            INSERT INTO public.stock_movements(inventory_id,movement_type,quantity,order_item_id,reason,created_by)
              VALUES(reservation.inventory_id,'WASTE',-release_quantity,item.id,trim(p_reason),staff_id);
          ELSE
            UPDATE public.stock_reservations SET released_qty=released_qty+release_quantity WHERE id=reservation.id;
          END IF;
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  UPDATE public.orders SET status='CANCELLED',reject_reason=trim(p_reason)
    WHERE session_id=p_session_id AND status IN ('PENDING_APPROVAL','CONFIRMED');
  UPDATE public.bills SET status='VOIDED' WHERE session_id=p_session_id AND status IN ('DRAFT','LOCKED');
  UPDATE public.table_sessions SET status='CLOSED',closed_at=now() WHERE id=p_session_id;
  UPDATE public.session_tables SET released_at=now() WHERE session_id=p_session_id AND released_at IS NULL;
  UPDATE public.qr_tokens SET revoked_at=now() WHERE session_id=p_session_id AND revoked_at IS NULL;
  DELETE FROM public.qr_device_passes WHERE session_id=p_session_id;
  UPDATE public.service_requests SET status='RESOLVED' WHERE session_id=p_session_id AND status='OPEN';
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,after_data)
    VALUES(staff_id,'CANCEL_TABLE','table_sessions',p_session_id,jsonb_build_object('reason',trim(p_reason),'unserved_is_waste',coalesce(p_is_waste,false)));
  RETURN jsonb_build_object('ok',true);
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_table_session(uuid,text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.cancel_table_session(uuid,text,boolean) TO authenticated;

-- Serialize new orders with closure so a request racing cancellation cannot reopen the queue.
CREATE OR REPLACE FUNCTION arms_private.require_open_order_session()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.table_sessions WHERE id=NEW.session_id AND status='OPEN' FOR UPDATE) THEN
    RAISE EXCEPTION 'SESSION_NOT_OPEN';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION arms_private.require_open_order_session() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER require_open_order_session BEFORE INSERT ON public.orders
FOR EACH ROW EXECUTE FUNCTION arms_private.require_open_order_session();
CREATE OR REPLACE FUNCTION arms_private.guard_cancelled_bill_payment()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF OLD.status::text='VOIDED' AND NEW.status::text IN ('PAID','PARTIALLY_REFUNDED') THEN
    RAISE EXCEPTION 'BILL_CANCELLED';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION arms_private.guard_cancelled_bill_payment() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER guard_cancelled_bill_payment BEFORE UPDATE ON public.bills
FOR EACH ROW EXECUTE FUNCTION arms_private.guard_cancelled_bill_payment();
COMMIT;
