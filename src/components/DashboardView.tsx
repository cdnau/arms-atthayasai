import { BillDetails } from './BillDetails';
import { usePhoneLayout } from '../usePhoneLayout';
// [TAG: DASHBOARD_VIEW] หน้าภาพรวมยอดขาย แยกรายวัน/รายสัปดาห์/รายปี พร้อมปฏิทินเลือกวัน (ไม่เก็บรูปสลิป)
import React, { useState, useCallback } from 'react';
import { Receipt } from 'lucide-react';
import type { Bill } from '../types/arms';

interface DashboardViewProps {
  bills: Bill[];
  activeSessionCount: number;
  unbilledTotal: number;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  bills,
  activeSessionCount,
  unbilledTotal,
}) => {
  const [selectedBill, setSelectedBill] = useState<Bill | null>(null);
  const closeBill = useCallback(() => setSelectedBill(null), []);
  const phone = usePhoneLayout();
  const [period, setPeriod] = useState<'day' | 'week' | 'year'>('day');
  const [selectedDate, setSelectedDate] = useState<string>(new Date().toISOString().slice(0, 10));

  // [TAG: PERIOD_FILTER] กรองบิลที่ชำระแล้วตามช่วงเวลา (รายวัน / รายสัปดาห์ / รายปี)
  const filteredBills = bills.filter((b) => {
    const paidDay = (b.paid_at || '').slice(0, 10);
    if (!paidDay) return false;
    if (period === 'day') return paidDay === selectedDate;
    if (period === 'year') return paidDay.startsWith(selectedDate.slice(0, 4));
    const target = new Date(selectedDate);
    const day = target.getDay();
    const mon = new Date(target);
    mon.setDate(target.getDate() + (day === 0 ? -6 : 1 - day));
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    return paidDay >= iso(mon) && paidDay <= iso(sun);
  });

  // [TAG: KPI_CALCULATION] คำนวณรายได้สุทธิ เงินสด และเงินโอนจากบิลที่กรองได้
  let netRevenue = 0;
  let cashTotal = 0;
  let transferTotal = 0;
  filteredBills.forEach((b) => {
    netRevenue += Number(b.total || 0);
    (b.payments || []).forEach((p) => {
      if (p.method === 'CASH') cashTotal += Number(p.amount);
      if (p.method === 'TRANSFER') transferTotal += Number(p.amount);
    });
  });

  if (phone) return (
    <div className="space-y-5">
      {selectedBill && <BillDetails bill={selectedBill} onClose={closeBill} />}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold">ภาพรวมยอดขาย (Dashboard)</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            โต๊ะเปิดอยู่ตอนนี้ {activeSessionCount} / 10 โต๊ะ
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-slate-100 dark:bg-obsidian-800 p-1 rounded-xl border border-slate-200 dark:border-obsidian-700">
            {([
              { id: 'day', label: 'รายวัน' },
              { id: 'week', label: 'รายสัปดาห์' },
              { id: 'year', label: 'รายปี' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setPeriod(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                  period === t.id ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-zinc-400'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="px-3 py-1.5 rounded-xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 text-xs font-semibold"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-obsidian-800 border border-emerald-500/30">
          <div className="text-xs text-slate-500 dark:text-zinc-400">รายได้สุทธิ</div>
          <div className="text-2xl font-bold text-emerald-500 tabular-nums">฿{netRevenue.toLocaleString()}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700">
          <div className="text-xs text-slate-500 dark:text-zinc-400">ยอดค้างชำระในร้าน</div>
          <div className="text-2xl font-bold text-amber-500 tabular-nums">฿{unbilledTotal.toLocaleString()}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700">
          <div className="text-xs text-slate-500 dark:text-zinc-400">รับชำระเงินสด</div>
          <div className="text-2xl font-bold text-brand-500 tabular-nums">฿{cashTotal.toLocaleString()}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700">
          <div className="text-xs text-slate-500 dark:text-zinc-400">รับชำระเงินโอน</div>
          <div className="text-2xl font-bold text-sky-500 tabular-nums">฿{transferTotal.toLocaleString()}</div>
        </div>
      </div>

      <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 space-y-3">
        <h2 className="font-bold text-sm flex items-center gap-2">
          <Receipt className="w-4 h-4 text-emerald-500" />
          รายการบิลที่ปิดแล้ว ({filteredBills.length})
        </h2>
        <div className="space-y-2">
          {filteredBills.map((b) => (
            <button type="button" onClick={() => setSelectedBill(b)} key={b.id} className="w-full text-left p-3 rounded-xl bg-slate-100 dark:bg-obsidian-900 flex items-center justify-between text-xs">
              <div>
                <div className="font-bold">{b.bill_number}</div>
                {b.customer_name && <div className="text-sm">{b.customer_name}</div>}
                <div className="text-slate-500 dark:text-zinc-400">
                  {(b.payments || []).map((p) => `${p.method === 'CASH' ? 'เงินสด' : 'โอน'} ฿${p.amount}`).join(' + ')}
                </div>
              </div>
              <div className="font-bold text-emerald-500 tabular-nums text-sm">฿{Number(b.total).toLocaleString()}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
  return (
    <div className="space-y-5">
      {selectedBill && <BillDetails bill={selectedBill} onClose={closeBill} />}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">ภาพรวมยอดขาย</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            โต๊ะเปิดอยู่ตอนนี้ {activeSessionCount} / 10 โต๊ะ
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-slate-100 dark:bg-obsidian-800 p-1 rounded-xl border border-slate-200 dark:border-obsidian-700">
            {([
              { id: 'day', label: 'รายวัน' },
              { id: 'week', label: 'รายสัปดาห์' },
              { id: 'year', label: 'รายปี' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setPeriod(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  period === t.id ? 'bg-brand-600 text-white' : 'text-slate-600 dark:text-zinc-400'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="px-3 py-1.5 rounded-xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 text-xs font-semibold"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700">
          <div className="text-xs text-slate-500 dark:text-zinc-400">รายได้สุทธิ</div>
          <div className="text-2xl font-semibold text-brand-500 tabular-nums">฿{netRevenue.toLocaleString()}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700">
          <div className="text-xs text-slate-500 dark:text-zinc-400">ยอดค้างชำระในร้าน</div>
          <div className="text-2xl font-semibold text-slate-900 dark:text-zinc-100 tabular-nums">฿{unbilledTotal.toLocaleString()}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700">
          <div className="text-xs text-slate-500 dark:text-zinc-400">รับชำระเงินสด</div>
          <div className="text-2xl font-semibold text-brand-500 tabular-nums">฿{cashTotal.toLocaleString()}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700">
          <div className="text-xs text-slate-500 dark:text-zinc-400">รับชำระเงินโอน</div>
          <div className="text-2xl font-semibold text-slate-900 dark:text-zinc-100 tabular-nums">฿{transferTotal.toLocaleString()}</div>
        </div>
      </div>

      <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-obsidian-800 border border-slate-200 dark:border-obsidian-700 space-y-3">
        <h2 className="font-semibold text-sm flex items-center gap-2">
          <Receipt className="w-4 h-4 text-brand-500" />
          รายการบิลที่ปิดแล้ว ({filteredBills.length})
        </h2>
        <div className="space-y-2">
          {filteredBills.length === 0 && <div className="empty-state">ยังไม่มีบิลที่ชำระแล้วในช่วงเวลานี้</div>}
          {filteredBills.map((b) => (
            <button type="button" onClick={() => setSelectedBill(b)} key={b.id} className="w-full text-left p-3 rounded-xl bg-slate-100 dark:bg-obsidian-900 flex items-center justify-between text-xs">
              <div>
                <div className="font-semibold">{b.bill_number}</div>
                {b.customer_name && <div className="text-sm">{b.customer_name}</div>}
                <div className="text-slate-500 dark:text-zinc-400">
                  {(b.payments || []).map((p) => `${p.method === 'CASH' ? 'เงินสด' : 'โอน'} ฿${p.amount}`).join(' + ')}
                </div>
              </div>
              <div className="font-semibold text-brand-500 tabular-nums text-sm">฿{Number(b.total).toLocaleString()}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
