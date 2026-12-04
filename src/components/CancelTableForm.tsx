import React, { useState } from 'react';

export function CancelTableForm({ busy, onConfirm, onBack }: {
  busy: boolean;
  onConfirm: (reason: string, waste: boolean) => void;
  onBack: () => void;
}) {
  const [reason, setReason] = useState('');
  const [waste, setWaste] = useState(false);
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    if (reason.trim()) onConfirm(reason.trim(), waste);
  }}>
    <h3 className="font-semibold text-lg">ยืนยันยกเลิกโต๊ะ</h3>
    <p className="text-sm">ออเดอร์ที่ยังไม่ชำระจะถูกยกเลิก และโต๊ะทั้งหมดในรอบที่รวมกันจะกลับเป็นโต๊ะว่าง ประวัติยังตรวจสอบย้อนหลังได้</p>
    <label className="block text-sm">เหตุผลการยกเลิก
      <textarea required maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} className="mt-2 w-full p-3 rounded-xl border border-zinc-500 bg-transparent" />
    </label>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={waste} onChange={e => setWaste(e.target.checked)} />
      รายการที่ยังไม่เสิร์ฟทำแล้ว ให้บันทึกเป็นของเสีย
    </label>
    <p className="text-xs text-slate-500 dark:text-zinc-400">ถ้าไม่เลือก จะคืนสต๊อกที่จองไว้สำหรับรายการที่ยังไม่เสิร์ฟ ส่วนรายการที่เสิร์ฟแล้วคงการใช้สต๊อกไว้</p>
    <div className="grid grid-cols-2 gap-3">
      <button type="button" disabled={busy} onClick={onBack} className="py-3 rounded-xl border border-zinc-500">กลับ</button>
      <button type="submit" disabled={busy || !reason.trim()} className="py-3 rounded-xl bg-rose-700 text-white">{busy ? 'กำลังยกเลิก…' : 'ยืนยันยกเลิกโต๊ะ'}</button>
    </div>
  </form>;
}
