import { usePhoneLayout } from '../usePhoneLayout';
// [TAG: BILLING_VIEW] หน้าเช็กบิล: ล็อกบิล, ส่วนลด, จ่ายสด/โอน/จ่ายผสม, หน้าต่างยืนยันซ้ำก่อนปิดโต๊ะ และคืนเงิน
import React, { useState } from 'react';
import { X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { errorMessage, processPaymentAndClose, refundBill, upsertBillForSession } from '../lib/api';
import {
  getOrderItemUnitTotal,
  getOrderTotal,
  type Bill,
  type DiscountType,
  type Order,
  type PaymentLeg,
  type RestaurantTable,
  type TableSession,
} from '../types/arms';
import { OrderHistoryList } from './OrderHistoryList';

interface BillingViewProps {
  sessions: TableSession[];
  tables: RestaurantTable[];
  orders: Order[];
  bills: Bill[];
  initialSessionId: string | null;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const BillingView: React.FC<BillingViewProps> = ({
  sessions,
  tables,
  orders,
  bills,
  initialSessionId,
  onRefresh,
  onNotify,
}) => {
  const phone = usePhoneLayout();
  const activeSessions = sessions.filter((s) => s.status === 'OPEN' || s.status === 'BILLING');
  const [selectedId, setSelectedId] = useState<string | null>(initialSessionId || activeSessions[0]?.id || null);
  const [discountType, setDiscountType] = useState<DiscountType>('NONE');
  const [discountValue, setDiscountValue] = useState<number>(0);
  const [discountReason, setDiscountReason] = useState<string>('');
  const [payMode, setPayMode] = useState<'CASH' | 'TRANSFER' | 'SPLIT'>('CASH');
  const [cashAmount, setCashAmount] = useState<number>(0);
  const [transferAmount, setTransferAmount] = useState<number>(0);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [busy, setBusy] = useState(false);

  const selSession = activeSessions.find((s) => s.id === selectedId) || activeSessions[0] || null;

  const getSessionLabel = (s: TableSession) => {
    const nums = (s.session_tables || [])
      .filter((st) => !st.released_at)
      .map((st) => tables.find((t) => t.id === st.table_id)?.table_number || '-')
      .sort();
    return nums.length > 1 ? `โต๊ะ ${nums.join(' + ')}` : `โต๊ะ ${nums[0] || '-'}`;
  };

  const sessionOrders = selSession ? orders.filter((o) => o.session_id === selSession.id) : [];
  const confirmedItems = sessionOrders
    .filter((o) => o.status === 'CONFIRMED')
    .flatMap((o) => o.order_items || [])
    .filter((it) => Number(it.ordered_qty) - Number(it.cancelled_qty) > 0);

  const subtotal = sessionOrders
    .filter((o) => o.status === 'CONFIRMED')
    .reduce((sum, o) => sum + getOrderTotal(o), 0);

  const discountAmount =
    discountType === 'FIXED_AMOUNT'
      ? Math.min(subtotal, Math.max(0, discountValue))
      : discountType === 'PERCENT'
      ? Math.min(subtotal, Math.round((subtotal * Math.min(100, Math.max(0, discountValue))) / 100))
      : 0;
  const total = Math.max(0, subtotal - discountAmount);

  const unservedCount = confirmedItems.reduce(
    (s, it) => s + Math.max(0, Number(it.ordered_qty) - Number(it.served_qty) - Number(it.cancelled_qty)),
    0
  );

  const handleToggleLock = async () => {
    if (!selSession) return;
    const nextStatus = selSession.status === 'BILLING' ? 'OPEN' : 'BILLING';
    await supabase.from('table_sessions').update({ status: nextStatus }).eq('id', selSession.id);
    onNotify(nextStatus === 'BILLING' ? 'ล็อกบิลแล้ว (ลูกค้าสั่งเพิ่มไม่ได้)' : 'ปลดล็อกโต๊ะแล้ว');
    await onRefresh();
  };

  const handleOpenConfirm = () => {
    if (!selSession) return;
    if (sessionOrders.some((o) => o.status === 'PENDING_APPROVAL')) {
      onNotify('ยังมีออเดอร์รอยืนยันค้างอยู่ กรุณาจัดการก่อน');
      return;
    }
    if (unservedCount > 0) {
      onNotify(`ยังมีอาหารค้างเสิร์ฟ ${unservedCount} รายการ กรุณาจัดการคิวให้ครบก่อนปิดโต๊ะ`);
      return;
    }
    if (discountAmount > 0 && !discountReason.trim()) {
      onNotify('กรุณาระบุเหตุผลการให้ส่วนลด');
      return;
    }
    if (payMode === 'SPLIT' && Math.abs(cashAmount + transferAmount - total) > 0.01) {
      onNotify(`ยอดจ่ายผสม (฿${cashAmount + transferAmount}) ไม่ตรงกับยอดสุทธิ (฿${total})`);
      return;
    }
    setShowConfirmModal(true);
  };

  const handleFinalizePayment = async () => {
    if (!selSession) return;
    try {
      setBusy(true);
      const billRes = await upsertBillForSession(selSession.id, discountType, discountValue, discountReason || null);
      const legs: PaymentLeg[] =
        payMode === 'CASH'
          ? [{ method: 'CASH', amount: total }]
          : payMode === 'TRANSFER'
          ? [{ method: 'TRANSFER', amount: total }]
          : [
              ...(cashAmount > 0 ? [{ method: 'CASH' as const, amount: cashAmount }] : []),
              ...(transferAmount > 0 ? [{ method: 'TRANSFER' as const, amount: transferAmount }] : []),
            ];

      const payRes = await processPaymentAndClose(billRes.bill_id, legs, `pay-${billRes.bill_id}-${Date.now()}`);
      if (!payRes.ok) {
        onNotify(`ไม่สามารถปิดโต๊ะได้: ${payRes.error}`);
        return;
      }
      setShowConfirmModal(false);
      setDiscountType('NONE');
      setDiscountValue(0);
      setDiscountReason('');
      onNotify(`รับชำระ ฿${total.toLocaleString()} และปิดโต๊ะเรียบร้อย`);
      await onRefresh();
    } catch (e) {
      onNotify(`เกิดข้อผิดพลาด: ${errorMessage(e)}`);
    } finally {
      setBusy(false);
    }
  };

  if (phone) return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-4 space-y-3">
        <h2 className="text-sm font-bold text-slate-500 dark:text-zinc-400">เลือกโต๊ะเช็กบิล</h2>
        <div className="space-y-2">
          {activeSessions.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSelectedId(s.id)}
              className={`w-full p-3.5 rounded-xl border text-left flex items-center justify-between ${
                selSession?.id === s.id
                  ? 'border-brand-500 bg-brand-500/10'
                  : 'border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-800'
              }`}
            >
              <div>
                <div className="font-bold text-sm">{getSessionLabel(s)}</div>
                <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                  {s.status === 'BILLING' ? 'กำลังเช็กบิล' : 'เปิดอยู่'}
                </div>
              </div>
              <div className="font-bold text-brand-500 tabular-nums">
                ฿{orders.filter((o) => o.session_id === s.id && o.status === 'CONFIRMED').reduce((sum, o) => sum + getOrderTotal(o), 0).toLocaleString()}
              </div>
            </button>
          ))}
        </div>

        {/* Paid Bills + Refund */}
        <div className="pt-4 space-y-2">
          <h2 className="text-sm font-bold text-slate-500 dark:text-zinc-400">บิลที่ชำระแล้ว ({bills.filter((b) => b.status === 'PAID').length})</h2>
          {bills.filter((b) => b.status === 'PAID').slice(0, 5).map((b) => (
            <div key={b.id} className="p-3 rounded-xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 text-xs space-y-1">
              <div className="flex justify-between font-bold">
                <span>{b.bill_number}</span>
                <span className="text-emerald-500">฿{Number(b.total).toLocaleString()}</span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await refundBill(b.id, Number(b.total), 'CASH', 'ยกเลิก/คืนเงินโดยผู้ดูแล');
                  onNotify(`บันทึกคืนเงินบิล ${b.bill_number} แล้ว`);
                  await onRefresh();
                }}
                className="text-rose-500 hover:underline font-semibold"
              >
                คืนเงินเต็มจำนวน (Void/Refund)
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="lg:col-span-8">
        {!selSession ? (
          <div className="p-8 rounded-2xl border border-dashed border-slate-300 dark:border-obsidian-700 text-center text-sm text-slate-500">
            ไม่มีโต๊ะที่เปิดอยู่สำหรับเช็กบิล
          </div>
        ) : (
          <div className="rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 p-5 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-obsidian-700">
              <div>
                <div className="text-lg font-bold">{getSessionLabel(selSession)}</div>
                <div className="text-xs text-slate-500 dark:text-zinc-400">
                  {selSession.status === 'BILLING' ? 'ล็อกบิลแล้ว (ลูกค้าสั่งเพิ่มไม่ได้)' : 'เปิดโต๊ะปกติ'}
                </div>
              </div>
              <button type="button" onClick={handleToggleLock} className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-obsidian-700 text-xs font-bold">
                {selSession.status === 'BILLING' ? 'ปลดล็อกบิล' : 'ล็อกบิล (BILLING)'}
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold text-slate-500 dark:text-zinc-400">รายการที่ยืนยันแล้ว ({confirmedItems.length})</span>
                <button type="button" onClick={() => setShowHistoryModal(true)} className="text-xs font-semibold text-brand-500 hover:underline">
                  ดูประวัติแยกตามโต๊ะต้นทาง
                </button>
              </div>
              {confirmedItems.map((it) => {
                const qty = Number(it.ordered_qty) - Number(it.cancelled_qty);
                return (
                  <div key={it.id} className="flex justify-between text-sm">
                    <span>{it.menu_name_snapshot} × {qty}</span>
                    <span className="font-semibold tabular-nums">฿{(qty * getOrderItemUnitTotal(it)).toLocaleString()}</span>
                  </div>
                );
              })}
            </div>

            {/* Discount */}
            <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 grid grid-cols-3 gap-2">
              <select value={discountType} onChange={(e) => setDiscountType(e.target.value as DiscountType)} className="px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-xs font-semibold">
                <option value="NONE">ไม่มีส่วนลด</option>
                <option value="FIXED_AMOUNT">ลดเป็นบาท</option>
                <option value="PERCENT">ลดเป็น %</option>
              </select>
              <input type="number" min={0} disabled={discountType === 'NONE'} value={discountValue} onChange={(e) => setDiscountValue(Number(e.target.value) || 0)} className="px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-xs" />
              <input type="text" disabled={discountType === 'NONE'} placeholder="เหตุผลส่วนลด*" value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} className="px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-xs" />
            </div>

            {/* Payment Method (Cash / Transfer / Split — No slip image storage) */}
            <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {(['CASH', 'TRANSFER', 'SPLIT'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setPayMode(m);
                      if (m === 'SPLIT') {
                        const half = Math.floor(total / 2);
                        setTransferAmount(half);
                        setCashAmount(total - half);
                      }
                    }}
                    className={`py-2 rounded-xl text-xs font-bold border ${payMode === m ? 'bg-brand-600 text-white border-brand-600' : 'border-slate-300 dark:border-obsidian-700'}`}
                  >
                    {m === 'CASH' ? 'เงินสด' : m === 'TRANSFER' ? 'เงินโอน' : 'จ่ายผสม'}
                  </button>
                ))}
              </div>
              {payMode === 'SPLIT' && (
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" min={0} value={cashAmount} onChange={(e) => setCashAmount(Number(e.target.value) || 0)} placeholder="เงินสด" className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-sm" />
                  <input type="number" min={0} value={transferAmount} onChange={(e) => setTransferAmount(Number(e.target.value) || 0)} placeholder="เงินโอน" className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-sm" />
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 flex justify-between text-lg font-bold">
              <span>ยอดสุทธิ</span>
              <span className="text-brand-500 tabular-nums">฿{total.toLocaleString()}</span>
            </div>

            <button type="button" onClick={handleOpenConfirm} className="w-full min-h-[48px] py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm">
              รับชำระเงิน ฿{total.toLocaleString()} และปิดโต๊ะ
            </button>
          </div>
        )}
      </div>

      {/* [TAG: DOUBLE_CHECK_MODAL] หน้าต่างยืนยันซ้ำก่อนรับชำระและปิดโต๊ะ */}
      {showConfirmModal && selSession && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">ยืนยันการรับชำระเงินและปิดโต๊ะ</h3>
              <button type="button" onClick={() => setShowConfirmModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-obsidian-800 space-y-1.5 text-sm">
              <div className="flex justify-between"><span>โต๊ะ</span><span className="font-bold">{getSessionLabel(selSession)}</span></div>
              <div className="flex justify-between"><span>ยอดรับชำระสุทธิ</span><span className="font-bold text-emerald-500">฿{total.toLocaleString()}</span></div>
              <div className="flex justify-between text-xs">
                <span>วิธีชำระ</span>
                <span className="font-semibold">
                  {payMode === 'CASH' ? 'เงินสด' : payMode === 'TRANSFER' ? 'เงินโอน' : `สด ฿${cashAmount} + โอน ฿${transferAmount}`}
                </span>
              </div>
            </div>
            <p className="text-xs text-amber-500">เมื่อยืนยันแล้ว ระบบจะปิดโต๊ะและเพิกถอน Session ของลูกค้าชุดนี้ทันที</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setShowConfirmModal(false)} className="py-2.5 rounded-xl border border-slate-300 dark:border-obsidian-700 font-bold text-sm">กลับไปตรวจสอบ</button>
              <button type="button" disabled={busy} onClick={handleFinalizePayment} className="py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-sm">ยืนยันรับชำระและปิดโต๊ะ</button>
            </div>
          </div>
        </div>
      )}

      {showHistoryModal && selSession && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-5 space-y-3 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">ประวัติออเดอร์ — {getSessionLabel(selSession)}</h3>
              <button type="button" onClick={() => setShowHistoryModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <OrderHistoryList orders={sessionOrders} tables={tables} />
          </div>
        </div>
      )}
    </div>
  );
  return (
    <div className="space-y-6"><h1>เช็กบิล</h1><div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-500 dark:text-zinc-400">เลือกโต๊ะเช็กบิล</h2>
        <div className="space-y-2">
          {activeSessions.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSelectedId(s.id)}
              className={`w-full p-3.5 rounded-xl border text-left flex items-center justify-between ${
                selSession?.id === s.id
                  ? 'border-brand-500 bg-brand-500/10'
                  : 'border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-800'
              }`}
            >
              <div>
                <div className="font-semibold text-sm">{getSessionLabel(s)}</div>
                <div className="text-xs text-slate-500 dark:text-zinc-400">
                  {s.status === 'BILLING' ? 'กำลังเช็กบิล' : 'เปิดอยู่'}
                </div>
              </div>
              <div className="font-semibold text-brand-500 tabular-nums">
                ฿{orders.filter((o) => o.session_id === s.id && o.status === 'CONFIRMED').reduce((sum, o) => sum + getOrderTotal(o), 0).toLocaleString()}
              </div>
            </button>
          ))}
        </div>

        {/* Paid Bills + Refund */}
        <div className="pt-4 space-y-2">
          <h2 className="text-sm font-semibold text-slate-500 dark:text-zinc-400">บิลที่ชำระแล้ว ({bills.filter((b) => b.status === 'PAID').length})</h2>
          {bills.filter((b) => b.status === 'PAID').slice(0, 5).map((b) => (
            <div key={b.id} className="p-3 rounded-xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 text-xs space-y-1">
              <div className="flex justify-between font-semibold">
                <span>{b.bill_number}</span>
                <span className="text-emerald-500">฿{Number(b.total).toLocaleString()}</span>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await refundBill(b.id, Number(b.total), 'CASH', 'ยกเลิก/คืนเงินโดยผู้ดูแล');
                  onNotify(`บันทึกคืนเงินบิล ${b.bill_number} แล้ว`);
                  await onRefresh();
                }}
                className="text-rose-500 hover:underline font-semibold"
              >
                คืนเงินเต็มจำนวน (Void/Refund)
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="lg:col-span-8">
        {!selSession ? (
          <div className="p-8 rounded-2xl border border-dashed border-slate-300 dark:border-obsidian-700 text-center text-sm text-slate-500">
            ไม่มีโต๊ะที่เปิดอยู่สำหรับเช็กบิล
          </div>
        ) : (
          <div className="rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 p-5 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-obsidian-700">
              <div>
                <div className="text-lg font-semibold">{getSessionLabel(selSession)}</div>
                <div className="text-xs text-slate-500 dark:text-zinc-400">
                  {selSession.status === 'BILLING' ? 'ล็อกบิลแล้ว (ลูกค้าสั่งเพิ่มไม่ได้)' : 'เปิดโต๊ะปกติ'}
                </div>
              </div>
              <button type="button" onClick={handleToggleLock} className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-obsidian-700 text-xs font-semibold">
                {selSession.status === 'BILLING' ? 'ปลดล็อกบิล' : 'ล็อกบิล (BILLING)'}
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">รายการที่ยืนยันแล้ว ({confirmedItems.length})</span>
                <button type="button" onClick={() => setShowHistoryModal(true)} className="text-xs font-semibold text-brand-500 hover:underline">
                  ดูประวัติแยกตามโต๊ะต้นทาง
                </button>
              </div>
              {confirmedItems.map((it) => {
                const qty = Number(it.ordered_qty) - Number(it.cancelled_qty);
                return (
                  <div key={it.id} className="flex justify-between text-sm">
                    <span>{it.menu_name_snapshot} × {qty}</span>
                    <span className="font-semibold tabular-nums">฿{(qty * getOrderItemUnitTotal(it)).toLocaleString()}</span>
                  </div>
                );
              })}
            </div>

            {/* Discount */}
            <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 grid grid-cols-3 gap-2">
              <select value={discountType} onChange={(e) => setDiscountType(e.target.value as DiscountType)} className="px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-xs font-semibold">
                <option value="NONE">ไม่มีส่วนลด</option>
                <option value="FIXED_AMOUNT">ลดเป็นบาท</option>
                <option value="PERCENT">ลดเป็น %</option>
              </select>
              <input type="number" min={0} disabled={discountType === 'NONE'} value={discountValue} onChange={(e) => setDiscountValue(Number(e.target.value) || 0)} className="px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-xs" />
              <input type="text" disabled={discountType === 'NONE'} placeholder="เหตุผลส่วนลด*" value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} className="px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-xs" />
            </div>

            {/* Payment Method (Cash / Transfer / Split — No slip image storage) */}
            <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {(['CASH', 'TRANSFER', 'SPLIT'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setPayMode(m);
                      if (m === 'SPLIT') {
                        const half = Math.floor(total / 2);
                        setTransferAmount(half);
                        setCashAmount(total - half);
                      }
                    }}
                    className={`py-2 rounded-xl text-xs font-semibold border ${payMode === m ? 'bg-brand-600 text-white border-brand-600' : 'border-slate-300 dark:border-obsidian-700'}`}
                  >
                    {m === 'CASH' ? 'เงินสด' : m === 'TRANSFER' ? 'เงินโอน' : 'จ่ายผสม'}
                  </button>
                ))}
              </div>
              {payMode === 'SPLIT' && (
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" min={0} value={cashAmount} onChange={(e) => setCashAmount(Number(e.target.value) || 0)} placeholder="เงินสด" className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-sm" />
                  <input type="number" min={0} value={transferAmount} onChange={(e) => setTransferAmount(Number(e.target.value) || 0)} placeholder="เงินโอน" className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-900 border border-slate-300 dark:border-obsidian-700 text-sm" />
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 flex justify-between text-lg font-semibold">
              <span>ยอดสุทธิ</span>
              <span className="text-brand-500 tabular-nums">฿{total.toLocaleString()}</span>
            </div>

            <button type="button" onClick={handleOpenConfirm} className="w-full min-h-[48px] py-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold text-sm">
              รับชำระเงิน ฿{total.toLocaleString()} และปิดโต๊ะ
            </button>
          </div>
        )}
      </div>

      {/* [TAG: DOUBLE_CHECK_MODAL] หน้าต่างยืนยันซ้ำก่อนรับชำระและปิดโต๊ะ */}
      {showConfirmModal && selSession && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-base">ยืนยันการรับชำระเงินและปิดโต๊ะ</h3>
              <button type="button" onClick={() => setShowConfirmModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-obsidian-800 space-y-1.5 text-sm">
              <div className="flex justify-between"><span>โต๊ะ</span><span className="font-semibold">{getSessionLabel(selSession)}</span></div>
              <div className="flex justify-between"><span>ยอดรับชำระสุทธิ</span><span className="font-semibold text-emerald-500">฿{total.toLocaleString()}</span></div>
              <div className="flex justify-between text-xs">
                <span>วิธีชำระ</span>
                <span className="font-semibold">
                  {payMode === 'CASH' ? 'เงินสด' : payMode === 'TRANSFER' ? 'เงินโอน' : `สด ฿${cashAmount} + โอน ฿${transferAmount}`}
                </span>
              </div>
            </div>
            <p className="text-xs text-amber-500">เมื่อยืนยันแล้ว ระบบจะปิดโต๊ะและเพิกถอน Session ของลูกค้าชุดนี้ทันที</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setShowConfirmModal(false)} className="py-2.5 rounded-xl border border-slate-300 dark:border-obsidian-700 font-semibold text-sm">กลับไปตรวจสอบ</button>
              <button type="button" disabled={busy} onClick={handleFinalizePayment} className="py-2.5 rounded-xl bg-brand-600 text-white font-semibold text-sm">ยืนยันรับชำระและปิดโต๊ะ</button>
            </div>
          </div>
        </div>
      )}

      {showHistoryModal && selSession && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-5 space-y-3 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm">ประวัติออเดอร์ — {getSessionLabel(selSession)}</h3>
              <button type="button" onClick={() => setShowHistoryModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <OrderHistoryList orders={sessionOrders} tables={tables} />
          </div>
        </div>
      )}
    </div></div>
  );
};
