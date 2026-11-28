// [TAG: ORDER_HISTORY_LIST] แสดงประวัติออเดอร์ของโต๊ะ (หากรวมโต๊ะจะแยกกลุ่มตามโต๊ะต้นทางพร้อมช่องว่างคั่น)
import React from 'react';
import { GitMerge } from 'lucide-react';
import { getOrderItemUnitTotal, getOrderTotal, type Order, type RestaurantTable } from '../types/arms';

interface OrderHistoryListProps {
  orders: Order[];
  tables: RestaurantTable[];
}

export const OrderHistoryList: React.FC<OrderHistoryListProps> = ({ orders, tables }) => {
  if (orders.length === 0) {
    return (
      <div className="p-6 rounded-2xl border border-dashed border-slate-300 dark:border-obsidian-700 text-center text-xs text-slate-500 dark:text-zinc-400">
        ยังไม่มีประวัติออเดอร์สำหรับโต๊ะนี้
      </div>
    );
  }

  // [TAG: GROUP_BY_SOURCE_TABLE] จัดกลุ่มตาม source_table_id เพื่อแยกโต๊ะต้นทางเมื่อมีการรวมโต๊ะ
  const groups = Array.from(
    orders.reduce((map, o) => {
      const list = map.get(o.source_table_id) || [];
      list.push(o);
      map.set(o.source_table_id, list);
      return map;
    }, new Map<string, Order[]>())
  );
  const isMerged = groups.length > 1;
  const totalConfirmed = orders.filter((o) => o.status === 'CONFIRMED').reduce((s, o) => s + getOrderTotal(o), 0);

  return (
    <div className="space-y-3">
      {isMerged && (
        <div className="px-3 py-2 rounded-xl bg-brand-500/10 border border-brand-500/30 text-xs text-brand-500 font-medium flex items-center gap-1.5">
          <GitMerge className="w-3.5 h-3.5 shrink-0" />
          <span>รวมโต๊ะแล้ว — แยกประวัติออเดอร์ตามโต๊ะต้นทางเพื่อตรวจสอบง่าย</span>
        </div>
      )}

      <div className="space-y-3">
        {groups.map(([srcTableId, grpOrders]) => {
          const tblNum = grpOrders[0]?.source_table_number || tables.find((t) => t.id === srcTableId)?.table_number || '-';
          const grpTotal = grpOrders.filter((o) => o.status === 'CONFIRMED').reduce((s, o) => s + getOrderTotal(o), 0);
          return (
            <div key={srcTableId} className="rounded-2xl bg-slate-100/80 dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-obsidian-700">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-lg bg-brand-500 text-white text-[11px] font-bold">โต๊ะ {tblNum}</span>
                  <span className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                    {isMerged ? `ออเดอร์จากโต๊ะต้นทาง ${tblNum}` : `ประวัติออเดอร์โต๊ะ ${tblNum}`}
                  </span>
                </div>
                <span className="text-xs font-bold text-brand-500 tabular-nums">฿{grpTotal.toLocaleString()}</span>
              </div>

              <div className="space-y-2">
                {grpOrders.map((o) => (
                  <div key={o.id} className="p-2.5 rounded-xl bg-white dark:bg-obsidian-800 border border-slate-200/80 dark:border-obsidian-700/80 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400">
                      <span>{o.source === 'CUSTOMER_QR' ? 'สั่งผ่าน QR' : 'สั่งโดยพนักงาน'}</span>
                      {o.status === 'PENDING_APPROVAL' && <span className="text-brand-500 font-bold">รอยืนยัน</span>}
                      {o.status === 'CONFIRMED' && <span className="text-emerald-500 font-bold">ยืนยันแล้ว</span>}
                      {o.status === 'REJECTED' && <span className="text-rose-500 font-bold">ปฏิเสธ ({o.reject_reason || '-'})</span>}
                    </div>
                    {(o.order_items || []).map((it) => {
                      const activeQty = Math.max(0, Number(it.ordered_qty) - Number(it.cancelled_qty));
                      const mods = it.order_item_modifiers || it.modifiers || [];
                      return (
                        <div key={it.id} className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-medium">{it.menu_name_snapshot}</span>
                            <span className="text-slate-500 dark:text-zinc-400"> × {it.ordered_qty}</span>
                            {mods.length > 0 && (
                              <span className="text-brand-500 ml-1">({mods.map((m) => `+${m.name_snapshot}`).join(', ')})</span>
                            )}
                            {it.note && <div className="text-[11px] text-slate-500 dark:text-zinc-400">หมายเหตุ: {it.note}</div>}
                          </div>
                          <span className="font-semibold tabular-nums shrink-0">
                            ฿{(activeQty * getOrderItemUnitTotal(it)).toLocaleString()}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="p-3 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 flex items-center justify-between text-sm">
        <span className="font-bold">ยอดรวมที่ยืนยันแล้ว</span>
        <span className="font-bold text-brand-500 text-base tabular-nums">฿{totalConfirmed.toLocaleString()}</span>
      </div>
    </div>
  );
};
