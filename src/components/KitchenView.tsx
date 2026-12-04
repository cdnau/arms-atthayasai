import { usePhoneLayout } from '../usePhoneLayout';
// [TAG: KITCHEN_VIEW] หน้าคิวครัวรวม (อาหารและเครื่องดื่ม) รองรับเสิร์ฟบางส่วนและยกเลิกรายการพร้อมเหตุผล
import React, { useState } from 'react';
import { ChefHat, X } from 'lucide-react';
import { cancelOrderItem, errorMessage, markItemServed } from '../lib/api';
import type { Order, OrderItem, RestaurantTable, TableSession } from '../types/arms';

interface KitchenViewProps {
  orders: Order[];
  sessions: TableSession[];
  tables: RestaurantTable[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const KitchenView: React.FC<KitchenViewProps> = ({
  orders,
  sessions,
  tables,
  onRefresh,
  onNotify,
}) => {
  const phone = usePhoneLayout();
  const [cancelTarget, setCancelTarget] = useState<{ item: OrderItem; remaining: number } | null>(null);
  const [cancelQty, setCancelQty] = useState(1);
  const [isWaste, setIsWaste] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const openSessionIds = new Set(sessions.filter((s) => s.status === 'OPEN' || s.status === 'BILLING').map((s) => s.id));
  const queueItems: { order: Order; item: OrderItem; remaining: number }[] = [];
  orders
    .filter((o) => o.status === 'CONFIRMED' && openSessionIds.has(o.session_id))
    .forEach((order) => {
      (order.order_items || []).forEach((item) => {
        const remaining = Number(item.ordered_qty) - Number(item.served_qty) - Number(item.cancelled_qty);
        if (remaining > 0) queueItems.push({ order, item, remaining });
      });
    });

  const tableNum = (tid: string) => tables.find((t) => t.id === tid)?.table_number || '-';

  const handleServe = async (itemId: string, qty: number) => {
    try {
      await markItemServed(itemId, qty);
      onNotify(`เสิร์ฟแล้ว × ${qty}`);
      await onRefresh();
    } catch (e) {
      onNotify(`เกิดข้อผิดพลาด: ${errorMessage(e)}`);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    if (!cancelReason.trim()) {
      onNotify('กรุณาระบุเหตุผลในการยกเลิก');
      return;
    }
    try {
      await cancelOrderItem(cancelTarget.item.id, cancelQty, isWaste, cancelReason.trim());
      onNotify(`ยกเลิก ${cancelTarget.item.menu_name_snapshot} × ${cancelQty} แล้ว`);
      setCancelTarget(null);
      setCancelReason('');
      await onRefresh();
    } catch (e) {
      onNotify(`เกิดข้อผิดพลาด: ${errorMessage(e)}`);
    }
  };

  if (phone) return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold flex items-center gap-2">
            <ChefHat className="w-5 h-5 text-brand-500" />
            <span>คิวครัวรวม</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">รองรับเสิร์ฟบางส่วน และแยกยกเลิกคืนสต๊อก / บันทึกของเสีย</p>
        </div>
        <span className="px-3 py-1 rounded-full bg-brand-500/15 text-brand-500 font-bold text-sm tabular-nums">
          ค้าง {queueItems.length} รายการ
        </span>
      </div>

      {queueItems.length === 0 ? (
        <div className="p-10 rounded-2xl border border-dashed border-slate-300 dark:border-obsidian-700 text-center text-sm text-slate-500">
          ไม่มีรายการค้างทำในคิวครัวขณะนี้
        </div>
      ) : (
        <div className="space-y-3">
          {queueItems.map(({ order, item, remaining }) => (
            <div key={item.id} className="p-4 rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-lg bg-brand-500 text-white text-xs font-bold">
                    โต๊ะ {tableNum(order.source_table_id)}
                  </span>
                  <span className="font-bold text-base">{item.menu_name_snapshot}</span>
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-obsidian-700 tabular-nums">
                    ค้าง {remaining} / {item.ordered_qty}
                  </span>
                </div>
                {item.note && <div className="text-xs text-amber-500">หมายเหตุ: {item.note}</div>}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {remaining > 1 && (
                  <button type="button" onClick={() => handleServe(item.id, 1)} className="min-h-[42px] px-3 py-2 rounded-xl bg-amber-500/15 text-amber-500 font-bold text-xs">
                    เสิร์ฟ +1
                  </button>
                )}
                <button type="button" onClick={() => handleServe(item.id, remaining)} className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-bold text-xs">
                  เสิร์ฟครบ ({remaining})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCancelTarget({ item, remaining });
                    setCancelQty(1);
                    setIsWaste(false);
                    setCancelReason('');
                  }}
                  className="min-h-[42px] px-3 py-2 rounded-xl border border-rose-500/40 text-rose-500 font-bold text-xs"
                >
                  ยกเลิก
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">ยกเลิกรายการ: {cancelTarget.item.menu_name_snapshot}</h3>
              <button type="button" onClick={() => setCancelTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <input
              type="number"
              min={1}
              max={cancelTarget.remaining}
              value={cancelQty}
              onChange={(e) => setCancelQty(Math.max(1, Math.min(cancelTarget.remaining, Number(e.target.value) || 1)))}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-sm"
            />
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button type="button" onClick={() => setIsWaste(false)} className={`p-2.5 rounded-xl border font-bold ${!isWaste ? 'border-brand-500 bg-brand-500/10' : 'border-slate-300 dark:border-obsidian-700'}`}>
                ยังไม่เริ่มทำ (คืนสต๊อก)
              </button>
              <button type="button" onClick={() => setIsWaste(true)} className={`p-2.5 rounded-xl border font-bold ${isWaste ? 'border-rose-500 bg-rose-500/10' : 'border-slate-300 dark:border-obsidian-700'}`}>
                ทำไปแล้ว (บันทึกของเสีย)
              </button>
            </div>
            <input
              type="text"
              placeholder="เหตุผลในการยกเลิก *"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-sm"
            />
            <button type="button" onClick={handleConfirmCancel} className="w-full py-2.5 rounded-xl bg-rose-600 text-white font-bold text-sm">
              ยืนยันยกเลิกรายการ
            </button>
          </div>
        </div>
      )}
    </div>
  );
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold flex items-center gap-2">
            <ChefHat className="w-5 h-5 text-brand-500" />
            <span>คิวครัวรวม</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">รองรับเสิร์ฟบางส่วน และแยกยกเลิกคืนสต๊อก / บันทึกของเสีย</p>
        </div>
        <span className="px-3 py-1 rounded-full bg-brand-500/15 text-brand-500 font-semibold text-sm tabular-nums">
          ค้าง {queueItems.length} รายการ
        </span>
      </div>

      {queueItems.length === 0 ? (
        <div className="p-10 rounded-2xl border border-dashed border-slate-300 dark:border-obsidian-700 text-center text-sm text-slate-500">
          ไม่มีรายการค้างทำในคิวครัวขณะนี้
        </div>
      ) : (
        <div className="space-y-3">
          {queueItems.map(({ order, item, remaining }) => (
            <div key={item.id} className="p-4 rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-lg bg-brand-500 text-white text-xs font-semibold">
                    โต๊ะ {tableNum(order.source_table_id)}
                  </span>
                  <span className="font-semibold text-base">{item.menu_name_snapshot}</span>
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-obsidian-700 tabular-nums">
                    ค้าง {remaining} / {item.ordered_qty}
                  </span>
                </div>
                {item.note && <div className="text-xs text-amber-500">หมายเหตุ: {item.note}</div>}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {remaining > 1 && (
                  <button type="button" onClick={() => handleServe(item.id, 1)} className="min-h-[42px] px-3 py-2 rounded-xl bg-amber-500/15 text-amber-500 font-semibold text-xs">
                    เสิร์ฟ +1
                  </button>
                )}
                <button type="button" onClick={() => handleServe(item.id, remaining)} className="min-h-[42px] px-3.5 py-2 rounded-xl bg-brand-600 text-white font-semibold text-xs">
                  เสิร์ฟครบ ({remaining})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCancelTarget({ item, remaining });
                    setCancelQty(1);
                    setIsWaste(false);
                    setCancelReason('');
                  }}
                  className="min-h-[42px] px-3 py-2 rounded-xl border border-rose-500/40 text-rose-500 font-semibold text-xs"
                >
                  ยกเลิก
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm">ยกเลิกรายการ: {cancelTarget.item.menu_name_snapshot}</h3>
              <button type="button" onClick={() => setCancelTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <input
              type="number"
              min={1}
              max={cancelTarget.remaining}
              value={cancelQty}
              onChange={(e) => setCancelQty(Math.max(1, Math.min(cancelTarget.remaining, Number(e.target.value) || 1)))}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-sm"
            />
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button type="button" onClick={() => setIsWaste(false)} className={`p-2.5 rounded-xl border font-semibold ${!isWaste ? 'border-brand-500 bg-brand-500/10' : 'border-slate-300 dark:border-obsidian-700'}`}>
                ยังไม่เริ่มทำ (คืนสต๊อก)
              </button>
              <button type="button" onClick={() => setIsWaste(true)} className={`p-2.5 rounded-xl border font-semibold ${isWaste ? 'border-rose-500 bg-rose-500/10' : 'border-slate-300 dark:border-obsidian-700'}`}>
                ทำไปแล้ว (บันทึกของเสีย)
              </button>
            </div>
            <input
              type="text"
              placeholder="เหตุผลในการยกเลิก *"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-sm"
            />
            <button type="button" onClick={handleConfirmCancel} className="w-full py-2.5 rounded-xl bg-rose-600 text-white font-semibold text-sm">
              ยืนยันยกเลิกรายการ
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
