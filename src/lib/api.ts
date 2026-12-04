// [TAG: BACKEND_API] ศูนย์รวมฟังก์ชันเรียกใช้งาน RPC ทั้งหมดบน Supabase
import { supabase } from './supabase';
import type { DiscountType, Order, PaymentLeg, PaymentMethod } from '../types/arms';

// [TAG: ERROR_MESSAGE] Error จาก Supabase เป็น object ({message, details, hint, code})
// ถ้าใช้ String(e) จะได้ "[object Object]" จึงดึงข้อความจริงออกมาแสดง
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object') {
    const o = e as { message?: unknown; details?: unknown; hint?: unknown };
    const parts = [o.message, o.details, o.hint].filter((p) => typeof p === 'string' && p.trim());
    if (parts.length) return parts.join(' — ');
    try {
      return JSON.stringify(e);
    } catch {
      /* fall through */
    }
  }
  return String(e);
}

export async function openTableSession(tableId: string) {
  const { data, error } = await supabase.rpc('open_table_session', { p_table_id: tableId });
  if (error) throw error;
  return data;
}

export async function confirmOrder(orderId: string, allowStockOverride = false) {
  const { data, error } = await supabase.rpc('confirm_order', {
    p_order_id: orderId,
    p_allow_stock_override: allowStockOverride,
  });
  if (error) throw error;
  return data as { ok: boolean; error?: string; shortages?: { name: string; available: number; needed: number }[] };
}

export async function rejectOrder(orderId: string, reason: string) {
  const { data, error } = await supabase.rpc('reject_order', { p_order_id: orderId, p_reason: reason });
  if (error) throw error;
  return data;
}

export async function createStaffOrder(sessionId: string, tableId: string, items: { menu_id: string; qty: number; note?: string }[]) {
  const { data, error } = await supabase.rpc('create_staff_order', {
    p_session_id: sessionId,
    p_table_id: tableId,
    p_items: items,
  });
  if (error) throw error;
  return data;
}

export async function markItemServed(orderItemId: string, serveQty: number) {
  const { data, error } = await supabase.rpc('mark_item_served', {
    p_order_item_id: orderItemId,
    p_serve_qty: serveQty,
  });
  if (error) throw error;
  return data;
}

export async function cancelOrderItem(orderItemId: string, cancelQty: number, isWaste: boolean, reason: string) {
  const { data, error } = await supabase.rpc('cancel_order_item', {
    p_order_item_id: orderItemId,
    p_cancel_qty: cancelQty,
    p_is_waste: isWaste,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

export async function transferTableSession(sessionId: string, fromTableId: string, toTableId: string) {
  const { data, error } = await supabase.rpc('transfer_table_session', {
    p_session_id: sessionId,
    p_from_table_id: fromTableId,
    p_to_table_id: toTableId,
  });
  if (error) throw error;
  return data;
}

export async function mergeTableSessions(sourceSessionId: string, targetSessionId: string) {
  const { data, error } = await supabase.rpc('merge_table_sessions', {
    p_source_session_id: sourceSessionId,
    p_target_session_id: targetSessionId,
  });
  if (error) throw error;
  return data;
}

export async function upsertBillForSession(
  sessionId: string,
  discountType: DiscountType,
  discountValue: number,
  discountReason: string | null
) {
  const { data, error } = await supabase.rpc('upsert_bill_for_session', {
    p_session_id: sessionId,
    p_discount_type: discountType,
    p_discount_value: discountValue,
    p_discount_reason: discountReason,
  });
  if (error) throw error;
  return data as { ok: boolean; bill_id: string; subtotal: number; discount_amount: number; total: number };
}

export async function processPaymentAndClose(billId: string, payments: PaymentLeg[], idempotencyKey: string) {
  const { data, error } = await supabase.rpc('process_payment_and_close', {
    p_bill_id: billId,
    p_payments: payments,
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw error;
  return data as { ok: boolean; error?: string; unserved_qty?: number };
}

export async function refundBill(billId: string, amount: number, method: PaymentMethod, reason: string) {
  const { data, error } = await supabase.rpc('refund_bill', {
    p_bill_id: billId,
    p_amount: amount,
    p_method: method,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
}

// [TAG: CUSTOMER_QR_RPC] ฝั่งลูกค้า QR เรียกผ่าน RPC โดยตรง (ไม่ต้อง Deploy Edge Function)
// ทุกคำสั่งที่เขียนข้อมูลต้องแนบ "บัตรผ่าน" (pass) ที่ได้จาก claimQrPass ตอนยืนยันว่าอยู่ในร้าน (migration 006)
export async function getQrSessionOrders(tableCode: string, pass: string | null) {
  const { data, error } = await supabase.rpc('get_qr_session_orders', { p_table_code: tableCode, p_pass: pass });
  if (error) throw error;
  return data as {
    ok: boolean;
    error?: string;
    table_id?: string;
    table_number?: string;
    session_id?: string;
    session_status?: string;
    orders?: Order[];
    pass_valid?: boolean;
  };
}

export async function claimQrPass(tableCode: string, lat: number, lng: number, accuracyM: number | null) {
  const { data, error } = await supabase.rpc('claim_qr_pass', {
    p_table_code: tableCode,
    p_lat: lat,
    p_lng: lng,
    p_accuracy_m: accuracyM,
  });
  if (error) throw error;
  return data as { ok: boolean; error?: string; pass?: string; distance_m?: number };
}

export async function submitQrOrderRpc(
  tableCode: string,
  items: { menu_id: string; qty: number; note?: string; modifier_ids?: string[] }[],
  idempotencyKey: string,
  pass: string | null
) {
  const { data, error } = await supabase.rpc('submit_qr_order_rpc', {
    p_table_code: tableCode,
    p_items: items,
    p_idempotency_key: idempotencyKey,
    p_pass: pass,
  });
  if (error) throw error;
  return data as { ok: boolean; error?: string; order_id?: string };
}

export async function sendQrServiceRequestRpc(tableCode: string, requestType: string, pass: string | null) {
  const { data, error } = await supabase.rpc('send_qr_service_request_rpc', {
    p_table_code: tableCode,
    p_request_type: requestType,
    p_pass: pass,
  });
  if (error) throw error;
  return data as { ok: boolean; error?: string };
}

export async function cancelTableSession(sessionId: string, reason: string, isWaste: boolean) {
  const { data, error } = await supabase.rpc('cancel_table_session', {
    p_session_id: sessionId,
    p_reason: reason,
    p_is_waste: isWaste,
  });
  if (error) {
    if (error.message.includes('PAYMENT_EXISTS')) throw new Error('โต๊ะนี้มีการชำระเงินแล้ว กรุณาจัดการผ่านหน้าเช็กบิล');
    if (error.message.includes('SESSION_NOT_OPEN')) throw new Error('โต๊ะนี้ถูกปิดหรือย้ายแล้ว กรุณาโหลดข้อมูลใหม่');
    throw error;
  }
  if (!data?.ok) throw new Error('ยกเลิกโต๊ะไม่สำเร็จ');
}
