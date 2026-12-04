import { usePhoneLayout } from '../usePhoneLayout';
// [TAG: APPROVALS_VIEW] หน้าจอรอยืนยันออเดอร์จาก QR และแจ้งเตือนลูกค้าเรียกพนักงาน
import React from 'react';
import { BellRing } from 'lucide-react';
import type { Order, RestaurantTable, ServiceRequest } from '../types/arms';

interface ApprovalsViewProps {
  orders: Order[];
  tables: RestaurantTable[];
  serviceRequests: ServiceRequest[];
  onConfirmOrder: (orderId: string) => void;
  onRejectOrder: (orderId: string) => void;
  onResolveRequest: (reqId: string) => void;
}

export const ApprovalsView: React.FC<ApprovalsViewProps> = ({
  orders,
  tables,
  serviceRequests,
  onConfirmOrder,
  onRejectOrder,
  onResolveRequest,
}) => {
  const phone = usePhoneLayout();
  const pendingOrders = orders.filter((o) => o.status === 'PENDING_APPROVAL');
  const openReqs = serviceRequests.filter((r) => r.status === 'OPEN');
  const tableNum = (id: string) => tables.find((t) => t.id === id)?.table_number || '-';

  if (phone) return (
    <div className="max-w-2xl mx-auto space-y-5">
      {/* [TAG: SERVICE_REQUEST_BANNER] แถบแจ้งเตือนลูกค้าเรียกพนักงาน */}
      {openReqs.length > 0 && (
        <div className="space-y-2">
          {openReqs.map((req) => (
            <div key={req.id} className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between">
              <div className="font-bold text-sm">โต๊ะ {tableNum(req.table_id)} — {req.request_type}</div>
              <button
                type="button"
                onClick={() => onResolveRequest(req.id)}
                className="px-3.5 py-2 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs"
              >
                รับเรื่อง
              </button>
            </div>
          ))}
        </div>
      )}

      {/* [TAG: PENDING_ORDERS_LIST] รายการการ์ดออเดอร์รอยืนยัน */}
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold flex items-center gap-2">
          <BellRing className="w-5 h-5 text-brand-500" />
          <span>ออเดอร์รอยืนยัน</span>
        </h1>
        <span className="text-lg font-bold text-brand-500 tabular-nums">{pendingOrders.length}</span>
      </div>

      {pendingOrders.map((order) => {
        const total = order.order_items.reduce((s, it) => s + it.ordered_qty * it.unit_price, 0);
        return (
          <article key={order.id} className="rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between pb-3 border-b border-slate-200 dark:border-obsidian-700">
              <div>
                <div className="text-xl font-bold">โต๊ะ {tableNum(order.source_table_id)}</div>
                <div className="text-xs text-slate-500 dark:text-zinc-400">Customer QR Order</div>
              </div>
              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-brand-500/15 text-brand-500">รอยืนยัน</span>
            </div>

            <div className="space-y-2">
              {order.order_items.map((it) => (
                <div key={it.id} className="flex items-start justify-between gap-3 text-sm sm:text-base">
                  <div>
                    <div className="font-medium">{it.menu_name_snapshot}</div>
                    {it.note && <div className="text-xs text-slate-500 dark:text-zinc-400">หมายเหตุ: {it.note}</div>}
                  </div>
                  <div className="flex items-center gap-3 tabular-nums shrink-0">
                    <span className="text-slate-500 dark:text-zinc-400">× {it.ordered_qty}</span>
                    <span className="font-semibold w-16 text-right">฿{(it.ordered_qty * it.unit_price).toLocaleString()}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 flex items-center justify-between">
              <span className="text-sm font-bold">ยอดรวม</span>
              <span className="text-xl font-bold text-brand-500 tabular-nums">฿{total.toLocaleString()}</span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => onRejectOrder(order.id)} className="min-h-[44px] rounded-full border border-slate-300 dark:border-zinc-600 font-bold text-sm">
                ปฏิเสธ
              </button>
              <button type="button" onClick={() => onConfirmOrder(order.id)} className="min-h-[44px] rounded-full bg-emerald-600 text-white font-bold text-sm">
                ยืนยันออเดอร์
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
  return (
    <div className="space-y-6">
      {/* [TAG: SERVICE_REQUEST_BANNER] แถบแจ้งเตือนลูกค้าเรียกพนักงาน */}
      {openReqs.length > 0 && (
        <div className="space-y-2">
          {openReqs.map((req) => (
            <div key={req.id} className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between">
              <div className="font-semibold text-sm">โต๊ะ {tableNum(req.table_id)} — {req.request_type}</div>
              <button
                type="button"
                onClick={() => onResolveRequest(req.id)}
                className="px-3.5 py-2 rounded-xl bg-amber-500 text-slate-950 font-semibold text-xs"
              >
                รับเรื่อง
              </button>
            </div>
          ))}
        </div>
      )}

      {/* [TAG: PENDING_ORDERS_LIST] รายการการ์ดออเดอร์รอยืนยัน */}
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold flex items-center gap-2">
          <BellRing className="w-5 h-5 text-brand-500" />
          <span>ออเดอร์รอยืนยัน</span>
        </h1>
        <span className="text-lg font-semibold text-brand-500 tabular-nums">{pendingOrders.length}</span>
      </div>

      {pendingOrders.length === 0 && <div className="empty-state">ไม่มีออเดอร์รอยืนยันในขณะนี้</div>}
      {pendingOrders.map((order) => {
        const total = order.order_items.reduce((s, it) => s + it.ordered_qty * it.unit_price, 0);
        return (
          <article key={order.id} className="rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between pb-3 border-b border-slate-200 dark:border-obsidian-700">
              <div>
                <div className="text-xl font-semibold">โต๊ะ {tableNum(order.source_table_id)}</div>
                <div className="text-xs text-slate-500 dark:text-zinc-400">ออเดอร์จากลูกค้า</div>
              </div>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-brand-500/15 text-brand-500">รอยืนยัน</span>
            </div>

            <div className="space-y-2">
              {order.order_items.map((it) => (
                <div key={it.id} className="flex items-start justify-between gap-3 text-sm sm:text-base">
                  <div>
                    <div className="font-medium">{it.menu_name_snapshot}</div>
                    {it.note && <div className="text-xs text-slate-500 dark:text-zinc-400">หมายเหตุ: {it.note}</div>}
                  </div>
                  <div className="flex items-center gap-3 tabular-nums shrink-0">
                    <span className="text-slate-500 dark:text-zinc-400">× {it.ordered_qty}</span>
                    <span className="font-semibold w-16 text-right">฿{(it.ordered_qty * it.unit_price).toLocaleString()}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 flex items-center justify-between">
              <span className="text-sm font-semibold">ยอดรวม</span>
              <span className="text-xl font-semibold text-brand-500 tabular-nums">฿{total.toLocaleString()}</span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => onRejectOrder(order.id)} className="min-h-[44px] rounded-full border border-slate-300 dark:border-zinc-600 font-semibold text-sm">
                ปฏิเสธ
              </button>
              <button type="button" onClick={() => onConfirmOrder(order.id)} className="min-h-[44px] rounded-full bg-brand-600 text-white font-semibold text-sm">
                ยืนยันออเดอร์
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
};
