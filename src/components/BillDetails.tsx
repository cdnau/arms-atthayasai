import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { getOrderItemUnitTotal, type Bill, type Order } from '../types/arms';

export function BillDetails({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    setLoading(true); setLoaded(false); setError('');
    async function load() {
      try {
        const [items, owner] = await Promise.all([
          supabase.from('orders').select('*, order_items(*, order_item_modifiers(*))').eq('session_id', bill.session_id).eq('status', 'CONFIRMED'),
          supabase.from('bills').select('*').eq('id', bill.id).single(),
        ]);
        if (items.error || owner.error) throw items.error || owner.error;
        if (active) { setOrders(items.data as Order[]); setName(owner.data.customer_name || ''); setLoaded(true); }
      } catch { if (active) setError('โหลดรายละเอียดไม่สำเร็จ กรุณาปิดแล้วเปิดบิลอีกครั้ง'); }
      finally { if (active) setLoading(false); }
    }
    load();
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', close);
    return () => { active = false; document.removeEventListener('keydown', close); };
  }, [bill.id, bill.session_id, onClose]);

  async function save() {
    setSaving(true); setError(''); setSaved(false);
    try {
      const result = await supabase.from('bills').update({ customer_name: name.trim() || null }).eq('id', bill.id).select('id').single();
      if (result.error) throw result.error;
      setSaved(true);
    } catch { setError('บันทึกชื่อไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อและการตั้งค่าฐานข้อมูล'); }
    finally { setSaving(false); }
  }
  return <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3">
    <section role="dialog" aria-modal="true" aria-label={bill.bill_number} className="w-full max-w-lg max-h-[90dvh] overflow-y-auto p-5 rounded-2xl bg-white dark:bg-obsidian-900 space-y-4">
      <header className="flex justify-between items-center gap-3"><h2 className="font-semibold">{bill.bill_number}</h2><button onClick={onClose} className="p-2">ปิด</button></header>
      {loading ? <p role="status">กำลังโหลดรายการ…</p> : loaded ? <>
        <label className="block text-sm">ชื่อเจ้าของบิล<input value={name} maxLength={200} onChange={e => { setName(e.target.value); setSaved(false); }} className="block w-full mt-2 p-3 rounded-xl border border-zinc-500 bg-transparent" /></label>
        <button disabled={saving} onClick={save} className="px-4 py-2 bg-brand-600 text-white rounded-xl">{saving ? 'กำลังบันทึก…' : 'บันทึกชื่อ'}</button>
        {saved && <p role="status">บันทึกชื่อแล้ว</p>}
        <div className="space-y-3">{orders.flatMap(o => o.order_items || []).filter(it => Number(it.ordered_qty) > Number(it.cancelled_qty)).map(it => {
          const quantity = Number(it.ordered_qty) - Number(it.cancelled_qty);
          const unit = getOrderItemUnitTotal(it);
          return <div key={it.id} className="flex justify-between gap-3 border-b border-zinc-500/30 pb-3">
            <div><p>{it.menu_name_snapshot}</p><p className="text-sm text-zinc-500">{quantity} × ฿{unit.toLocaleString()}</p>{(it.order_item_modifiers || []).map((mod, i) => <p key={i} className="text-sm">{mod.name_snapshot} +฿{mod.extra_price_snapshot}</p>)}{it.note && <p className="text-sm">{it.note}</p>}</div>
            <span className="tabular-nums">฿{(quantity * unit).toLocaleString()}</span>
          </div>;
        })}</div>
        <div className="flex justify-between"><span>ก่อนส่วนลด</span><span>฿{Number(bill.subtotal).toLocaleString()}</span></div>
        <div className="flex justify-between"><span>ส่วนลด</span><span>฿{Number(bill.discount_amount).toLocaleString()}</span></div>
        <div className="flex justify-between font-semibold"><span>ยอดสุทธิ</span><span>฿{Number(bill.total).toLocaleString()}</span></div>
      </> : null}
      {error && <p role="alert" className="text-rose-500">{error}</p>}
    </section>
  </div>;
}
