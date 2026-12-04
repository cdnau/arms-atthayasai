import { CancelTableForm } from './CancelTableForm';
import { usePhoneLayout } from '../usePhoneLayout';
// [TAG: TABLES_VIEW] หน้าผังโต๊ะ 10 โต๊ะ: เปิดโต๊ะ, สั่งแทนลูกค้า, ดู QR ป้ายโต๊ะ, ดูประวัติออเดอร์, ย้ายโต๊ะ, รวมโต๊ะ
import React, { useEffect, useRef, useState } from 'react';
import { QrCode, PlusCircle, ClipboardList, Receipt, X } from 'lucide-react';
import {
  cancelTableSession,
  createStaffOrder,
  errorMessage,
  mergeTableSessions,
  openTableSession,
  transferTableSession,
} from '../lib/api';
import { getOrderTotal, type MenuItem, type Order, type RestaurantTable, type TableSession } from '../types/arms';
import { OrderHistoryList } from './OrderHistoryList';

interface TablesViewProps {
  tables: RestaurantTable[];
  sessions: TableSession[];
  orders: Order[];
  menus: MenuItem[];
  onRefresh: () => Promise<void>;
  onGoToBilling: (sessionId: string) => void;
  onNotify: (msg: string) => void;
}

export const TablesView: React.FC<TablesViewProps> = ({
  tables,
  sessions,
  orders,
  menus,
  onRefresh,
  onGoToBilling,
  onNotify,
}) => {
  const phone = usePhoneLayout();
  const drawerRef = useRef<HTMLDivElement>(null);
  const [selectedTable, setSelectedTable] = useState<RestaurantTable | null>(null);
  const [modalMode, setModalMode] = useState<'actions' | 'qr' | 'history' | 'staffOrder' | 'cancel'>('actions');
  const [staffMenuId, setStaffMenuId] = useState<string>('');
  const [staffQty, setStaffQty] = useState<number>(1);
  const [staffNote, setStaffNote] = useState<string>('');
  const [targetTableId, setTargetTableId] = useState<string>('');
  const [mergeTargetSessionId, setMergeTargetSessionId] = useState<string>('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!selectedTable) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    drawerRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelectedTable(null);
      if (event.key !== 'Tab') return;
      const controls = drawerRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
      if (!controls?.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === drawerRef.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === drawerRef.current)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = previousOverflow; previousFocus?.focus(); };
  }, [selectedTable]);

  const getActiveSession = (tableId: string) =>
    sessions.find(
      (s) =>
        (s.status === 'OPEN' || s.status === 'BILLING') &&
        (s.session_tables || []).some((st) => st.table_id === tableId && !st.released_at)
    );

  const getSessionLabel = (s: TableSession) => {
    const nums = (s.session_tables || [])
      .filter((st) => !st.released_at)
      .map((st) => tables.find((t) => t.id === st.table_id)?.table_number || '-')
      .sort();
    return nums.length > 1 ? `โต๊ะ ${nums.join(' + ')}` : `โต๊ะ ${nums[0] || '-'}`;
  };

  const getSessionSubtotal = (sessionId: string) =>
    orders.filter((o) => o.session_id === sessionId && o.status === 'CONFIRMED').reduce((sum, o) => sum + getOrderTotal(o), 0);

  const getSessionPending = (sessionId: string) =>
    orders.filter((o) => o.session_id === sessionId && o.status === 'PENDING_APPROVAL').length;

  const activeSession = selectedTable ? getActiveSession(selectedTable.id) : undefined;
  const freeTables = tables.filter((t) => !getActiveSession(t.id));
  const otherOpenSessions = sessions.filter((s) => s.status === 'OPEN' && s.id !== activeSession?.id);
  const availableMenus = menus.filter((m) => m.is_available);

  const runAction = async (fn: () => Promise<void>) => {
    try {
      setBusy(true);
      await fn();
      await onRefresh();
    } catch (e) {
      onNotify(`เกิดข้อผิดพลาด: ${errorMessage(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const qrFullUrl = selectedTable
    ? `${window.location.origin}${window.location.pathname}?qr=${encodeURIComponent(selectedTable.table_code)}`
    : '';

  if (phone) return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">ผังโต๊ะร้านอัธยาศัย ({tables.length} โต๊ะ)</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            แตะที่โต๊ะเพื่อเปิดโต๊ะ ดูป้าย QR สั่งอาหารแทนลูกค้า ย้ายโต๊ะ รวมโต๊ะ หรือไปหน้าเช็กบิล
          </p>
        </div>
      </div>

      {/* [TAG: TABLE_GRID] ตารางการ์ด 10 โต๊ะ */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
        {tables.map((tbl) => {
          const sess = getActiveSession(tbl.id);
          if (!sess) {
            return (
              <button
                key={tbl.id} data-phone-table
                type="button"
                onClick={() => {
                  setSelectedTable(tbl);
                  setModalMode('actions');
                }}
                className="p-4 rounded-2xl border border-dashed border-slate-300 dark:border-obsidian-700 bg-white/60 dark:bg-obsidian-900/60 hover:border-brand-500 text-left flex flex-col justify-between min-h-[120px]"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-lg font-bold">โต๊ะ {tbl.table_number}</span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] bg-slate-200 dark:bg-obsidian-800 text-slate-500">ว่าง</span>
                </div>
                <div className="text-xs text-slate-400 mt-4">แตะเพื่อเปิดโต๊ะ</div>
              </button>
            );
          }

          const pending = getSessionPending(sess.id);
          const subtotal = getSessionSubtotal(sess.id);
          const isBilling = sess.status === 'BILLING';
          const ring = pending > 0
            ? 'border-brand-500 bg-brand-500/10'
            : isBilling
            ? 'border-amber-500/60 bg-amber-500/10'
            : 'border-emerald-500/50 bg-emerald-500/5';

          return (
            <button
              key={tbl.id} data-phone-table
              type="button"
              onClick={() => {
                setSelectedTable(tbl);
                setModalMode('actions');
                setTargetTableId(freeTables[0]?.id || '');
                setMergeTargetSessionId(otherOpenSessions[0]?.id || '');
                setStaffMenuId(availableMenus[0]?.id || '');
              }}
              className={`p-4 rounded-2xl border-2 ${ring} text-left flex flex-col justify-between min-h-[120px]`}
            >
              <div className="flex items-start justify-between gap-1 w-full">
                <div>
                  <div className="text-lg font-bold">โต๊ะ {tbl.table_number}</div>
                  {(sess.session_tables || []).filter((x) => !x.released_at).length > 1 && (
                    <div className="text-[11px] text-brand-500 font-semibold">{getSessionLabel(sess)}</div>
                  )}
                </div>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${pending > 0 ? 'bg-brand-500 text-white' : isBilling ? 'bg-amber-500/20 text-amber-400' : 'bg-emerald-500/20 text-emerald-400'}`}>
                  {pending > 0 ? `รอยืนยัน ${pending}` : isBilling ? 'เช็กบิล' : 'เปิดอยู่'}
                </span>
              </div>
              <div className="mt-4 w-full flex items-end justify-between">
                <span className="text-[11px] text-slate-500 dark:text-zinc-400">{tbl.table_code}</span>
                <span className="text-base font-bold text-brand-500 tabular-nums">฿{subtotal.toLocaleString()}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* [TAG: TABLE_MODAL] หน้าต่างจัดการโต๊ะที่เลือก */}
      {selectedTable && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div ref={drawerRef} tabIndex={-1} role="dialog" aria-label="รายละเอียดโต๊ะ" className="w-full sm:max-w-lg bg-white dark:bg-obsidian-900 border border-slate-200 dark:border-obsidian-700 rounded-t-2xl sm:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-obsidian-700 flex items-center justify-between">
              <h3 className="font-bold text-base">
                {activeSession ? getSessionLabel(activeSession) : `โต๊ะ ${selectedTable.table_number}`}
              </h3>
              <button type="button" onClick={() => setSelectedTable(null)} className="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-obsidian-800 flex items-center justify-center">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {!activeSession ? (
                <div className="space-y-4">
                  <p className="text-sm text-slate-500 dark:text-zinc-400">
                    โต๊ะนี้ว่างอยู่ กดเปิดโต๊ะเพื่อเริ่ม Session ใหม่และเปิดรับออเดอร์จากป้าย QR ({selectedTable.table_code})
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        await openTableSession(selectedTable.id);
                        onNotify(`เปิดโต๊ะ ${selectedTable.table_number} เรียบร้อย`);
                        setSelectedTable(null);
                      })
                    }
                    className="w-full py-3 rounded-xl bg-brand-600 text-white font-bold text-sm"
                  >
                    เปิดโต๊ะ {selectedTable.table_number}
                  </button>
                </div>
              ) : modalMode === 'cancel' ? (
                <CancelTableForm busy={busy} onBack={() => setModalMode('actions')} onConfirm={(reason, waste) => runAction(async () => {
                  await cancelTableSession(activeSession.id, reason, waste);
                  onNotify('ยกเลิกโต๊ะเรียบร้อย');
                  setSelectedTable(null);
                })} />
              ) : modalMode === 'qr' ? (
                <div className="space-y-4 text-center">
                  <div className="p-4 rounded-2xl bg-slate-100 dark:bg-obsidian-800 space-y-2">
                    <div className="text-sm font-bold">ลิงก์ป้าย QR ถาวรประจำโต๊ะ {selectedTable.table_number}</div>
                    <div className="text-xs font-mono break-all text-brand-500">{qrFullUrl}</div>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                      นำลิงก์นี้ไปสร้างป้าย QR วางติดโต๊ะไว้ได้เลย ใช้ซ้ำได้ตลอดทุกรอบลูกค้า
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setModalMode('actions')} className="py-2.5 rounded-xl border border-slate-300 dark:border-obsidian-700 text-xs font-bold">
                      กลับ
                    </button>
                    <a href={qrFullUrl} target="_blank" rel="noreferrer" className="py-2.5 rounded-xl bg-brand-600 text-white text-xs font-bold flex items-center justify-center">
                      เปิดหน้าลูกค้าโต๊ะนี้
                    </a>
                  </div>
                </div>
              ) : modalMode === 'history' ? (
                <div className="space-y-3">
                  <OrderHistoryList
                    orders={orders.filter((o) => o.session_id === activeSession.id)}
                    tables={tables}
                  />
                  <button type="button" onClick={() => setModalMode('actions')} className="w-full py-2.5 rounded-xl border border-slate-300 dark:border-obsidian-700 text-xs font-bold">
                    กลับ
                  </button>
                </div>
              ) : modalMode === 'staffOrder' ? (
                <div className="space-y-3">
                  <div className="text-xs text-emerald-500 font-semibold">ออเดอร์จากพนักงานจะเข้าคิวครัวทันที</div>
                  <select
                    value={staffMenuId || availableMenus[0]?.id || ''}
                    onChange={(e) => setStaffMenuId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-sm"
                  >
                    {availableMenus.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} (฿{m.price})
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="number"
                      min={1}
                      value={staffQty}
                      onChange={(e) => setStaffQty(Math.max(1, Number(e.target.value) || 1))}
                      className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-sm"
                    />
                    <input
                      type="text"
                      placeholder="หมายเหตุ (เช่น ไม่เผ็ด)"
                      value={staffNote}
                      onChange={(e) => setStaffNote(e.target.value)}
                      className="col-span-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setModalMode('actions')} className="py-2.5 rounded-xl border border-slate-300 dark:border-obsidian-700 text-xs font-bold">
                      กลับ
                    </button>
                    <button
                      type="button"
                      disabled={busy || availableMenus.length === 0}
                      onClick={() =>
                        runAction(async () => {
                          const mid = staffMenuId || availableMenus[0]?.id;
                          if (!mid) return;
                          await createStaffOrder(activeSession.id, selectedTable.id, [{ menu_id: mid, qty: staffQty, note: staffNote }]);
                          setStaffQty(1);
                          setStaffNote('');
                          onNotify('ส่งออเดอร์เข้าคิวครัวแล้ว');
                          setModalMode('actions');
                        })
                      }
                      className="py-2.5 rounded-xl bg-brand-600 text-white text-xs font-bold"
                    >
                      ส่งเข้าคิวครัว
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setModalMode('staffOrder')} className="py-2.5 px-3 rounded-xl bg-brand-600 text-white font-semibold text-sm flex items-center justify-center gap-1.5">
                      <PlusCircle className="w-4 h-4" /> สั่งแทนลูกค้า
                    </button>
                    <button type="button" onClick={() => setModalMode('qr')} className="py-2.5 px-3 rounded-xl bg-obsidian-800 border border-obsidian-700 text-white font-semibold text-sm flex items-center justify-center gap-1.5">
                      <QrCode className="w-4 h-4" /> QR โต๊ะนี้
                    </button>
                    <button type="button" onClick={() => setModalMode('history')} className="py-2.5 px-3 rounded-xl border border-slate-300 dark:border-obsidian-700 font-semibold text-sm flex items-center justify-center gap-1.5">
                      <ClipboardList className="w-4 h-4" /> ประวัติออเดอร์
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const sid = activeSession.id;
                        setSelectedTable(null);
                        onGoToBilling(sid);
                      }}
                      className="py-2.5 px-3 rounded-xl bg-emerald-600 text-white font-semibold text-sm flex items-center justify-center gap-1.5"
                    >
                      <Receipt className="w-4 h-4" /> เช็กบิล
                    </button>
                  </div>

                  <button type="button" onClick={() => setModalMode('cancel')} className="w-full py-3 rounded-xl border border-rose-600 text-rose-500">ยกเลิกโต๊ะ</button>

                  {freeTables.length > 0 && (
                    <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 space-y-2">
                      <div className="text-xs font-bold text-slate-500 dark:text-zinc-400">ย้ายโต๊ะ (Transfer)</div>
                      <div className="flex gap-2">
                        <select
                          value={targetTableId || freeTables[0].id}
                          onChange={(e) => setTargetTableId(e.target.value)}
                          className="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-xs"
                        >
                          {freeTables.map((ft) => (
                            <option key={ft.id} value={ft.id}>
                              ย้ายไป โต๊ะ {ft.table_number}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            runAction(async () => {
                              await transferTableSession(activeSession.id, selectedTable.id, targetTableId || freeTables[0].id);
                              onNotify('ย้ายโต๊ะเรียบร้อย');
                              setSelectedTable(null);
                            })
                          }
                          className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-obsidian-700 text-xs font-bold"
                        >
                          ย้ายโต๊ะ
                        </button>
                      </div>
                    </div>
                  )}

                  {otherOpenSessions.length > 0 && activeSession.status === 'OPEN' && (
                    <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 space-y-2">
                      <div className="text-xs font-bold text-slate-500 dark:text-zinc-400">รวมโต๊ะ (Merge — แยกประวัติตามโต๊ะต้นทาง)</div>
                      <div className="flex gap-2">
                        <select
                          value={mergeTargetSessionId || otherOpenSessions[0].id}
                          onChange={(e) => setMergeTargetSessionId(e.target.value)}
                          className="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-xs"
                        >
                          {otherOpenSessions.map((os) => (
                            <option key={os.id} value={os.id}>
                              รวมเข้ากับ {getSessionLabel(os)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            runAction(async () => {
                              const res = await mergeTableSessions(activeSession.id, mergeTargetSessionId || otherOpenSessions[0].id);
                              if (res?.ok === false) {
                                onNotify('ยังมีออเดอร์รอยืนยันค้างอยู่ กรุณาจัดการก่อนรวมโต๊ะ');
                                return;
                              }
                              onNotify('รวมโต๊ะเรียบร้อย');
                              setSelectedTable(null);
                            })
                          }
                          className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-obsidian-700 text-xs font-bold"
                        >
                          รวมโต๊ะ
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">ผังโต๊ะ</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            เลือกโต๊ะเพื่อจัดการออเดอร์และเช็กบิล
          </p>
        </div>
        <div className="table-summary"><span>เปิดอยู่ <strong>{tables.length - freeTables.length} / {tables.length}</strong> โต๊ะ</span><span>ว่าง <strong>{freeTables.length}</strong> โต๊ะ</span></div>
      </div>
      {tables.length === 0 && <div className="empty-state">ยังไม่มีข้อมูลโต๊ะ กรุณาตรวจสอบการตั้งค่าร้าน</div>}

      {/* [TAG: TABLE_GRID] ตารางการ์ด 10 โต๊ะ */}
      <div className="table-grid">
        {tables.map((tbl) => {
          const sess = getActiveSession(tbl.id);
          if (!sess) {
            return (
              <button
                key={tbl.id}
                type="button"
                onClick={() => {
                  setSelectedTable(tbl);
                  setModalMode('actions');
                }}
                className={`table-tile table-free ${selectedTable?.id === tbl.id ? 'is-selected' : ''}`}
                aria-label={`โต๊ะ ${tbl.table_number} ว่าง`}
                aria-pressed={selectedTable?.id === tbl.id}
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-lg font-semibold">โต๊ะ {tbl.table_number}</span>
                  <span className="px-2 py-0.5 rounded-full text-xs bg-slate-200 dark:bg-obsidian-800 text-slate-600 dark:text-zinc-400">ว่าง</span>
                </div>
                <div className="text-sm text-slate-500 dark:text-zinc-400 mt-4">แตะเพื่อเปิดโต๊ะ</div>
              </button>
            );
          }

          const pending = getSessionPending(sess.id);
          const subtotal = getSessionSubtotal(sess.id);
          const isBilling = sess.status === 'BILLING';


          return (
            <button
              key={tbl.id}
              type="button"
              onClick={() => {
                setSelectedTable(tbl);
                setModalMode('actions');
                setTargetTableId(freeTables[0]?.id || '');
                setMergeTargetSessionId(otherOpenSessions[0]?.id || '');
                setStaffMenuId(availableMenus[0]?.id || '');
              }}
              className={`table-tile table-open ${pending > 0 ? 'needs-attention' : ''} ${selectedTable?.id === tbl.id ? 'is-selected' : ''}`}
              aria-pressed={selectedTable?.id === tbl.id}
            >
              <div className="flex flex-col items-start gap-3 w-full">
                <div>
                  <div className="text-lg font-semibold">โต๊ะ {tbl.table_number}</div>
                  {(sess.session_tables || []).filter((x) => !x.released_at).length > 1 && (
                    <div className="text-xs text-brand-500 font-semibold">{getSessionLabel(sess)}</div>
                  )}
                </div>
                <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${pending > 0 ? 'bg-brand-500/10 text-brand-500' : isBilling ? 'bg-amber-500/20 text-amber-400' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'}`}>
                  {pending > 0 ? `รอยืนยัน ${pending}` : isBilling ? 'เช็กบิล' : 'เปิดอยู่'}
                </span>
              </div>
              <div className="mt-4 w-full flex items-end justify-between">
                <span className="text-xs text-slate-500 dark:text-zinc-400">{tbl.table_code}</span>
                <span className="text-base font-semibold text-brand-500 tabular-nums">฿{subtotal.toLocaleString()}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* [TAG: TABLE_MODAL] หน้าต่างจัดการโต๊ะที่เลือก */}
      {selectedTable && (
        <div className="table-drawer-backdrop" onClick={(e) => { if (e.target === e.currentTarget) setSelectedTable(null); }}>
          <div ref={drawerRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="table-detail-title" className="table-drawer">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-obsidian-700 flex items-center justify-between">
              <h3 id="table-detail-title" className="font-semibold text-xl">
                {activeSession ? getSessionLabel(activeSession) : `โต๊ะ ${selectedTable.table_number}`}
              </h3>
              <button type="button" onClick={() => setSelectedTable(null)} aria-label="ปิดรายละเอียดโต๊ะ" className="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-obsidian-800 flex items-center justify-center">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {!activeSession ? (
                <div className="space-y-4">
                  <p className="text-sm text-slate-500 dark:text-zinc-400">
                    โต๊ะนี้ว่างอยู่ กดเปิดโต๊ะเพื่อเริ่ม Session ใหม่และเปิดรับออเดอร์จากป้าย QR ({selectedTable.table_code})
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        await openTableSession(selectedTable.id);
                        onNotify(`เปิดโต๊ะ ${selectedTable.table_number} เรียบร้อย`);
                        setSelectedTable(null);
                      })
                    }
                    className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold text-sm"
                  >
                    เปิดโต๊ะ {selectedTable.table_number}
                  </button>
                </div>
              ) : modalMode === 'cancel' ? (
                <CancelTableForm busy={busy} onBack={() => setModalMode('actions')} onConfirm={(reason, waste) => runAction(async () => {
                  await cancelTableSession(activeSession.id, reason, waste);
                  onNotify('ยกเลิกโต๊ะเรียบร้อย');
                  setSelectedTable(null);
                })} />
              ) : modalMode === 'qr' ? (
                <div className="space-y-4 text-center">
                  <div className="p-4 rounded-2xl bg-slate-100 dark:bg-obsidian-800 space-y-2">
                    <div className="text-sm font-semibold">ลิงก์ป้าย QR ถาวรประจำโต๊ะ {selectedTable.table_number}</div>
                    <div className="text-xs font-mono break-all text-brand-500">{qrFullUrl}</div>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                      นำลิงก์นี้ไปสร้างป้าย QR วางติดโต๊ะไว้ได้เลย ใช้ซ้ำได้ตลอดทุกรอบลูกค้า
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setModalMode('actions')} className="py-2.5 rounded-xl border border-slate-300 dark:border-obsidian-700 text-xs font-semibold">
                      กลับ
                    </button>
                    <a href={qrFullUrl} target="_blank" rel="noreferrer" className="py-2.5 rounded-xl bg-brand-600 text-white text-xs font-semibold flex items-center justify-center">
                      เปิดหน้าลูกค้าโต๊ะนี้
                    </a>
                  </div>
                </div>
              ) : modalMode === 'history' ? (
                <div className="space-y-3">
                  <OrderHistoryList
                    orders={orders.filter((o) => o.session_id === activeSession.id)}
                    tables={tables}
                  />
                  <button type="button" onClick={() => setModalMode('actions')} className="w-full py-2.5 rounded-xl border border-slate-300 dark:border-obsidian-700 text-xs font-semibold">
                    กลับ
                  </button>
                </div>
              ) : modalMode === 'staffOrder' ? (
                <div className="space-y-3">
                  <div className="text-xs text-emerald-500 font-semibold">ออเดอร์จากพนักงานจะเข้าคิวครัวทันที</div>
                  <select
                    value={staffMenuId || availableMenus[0]?.id || ''}
                    onChange={(e) => setStaffMenuId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-sm"
                  >
                    {availableMenus.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} (฿{m.price})
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="number"
                      min={1}
                      value={staffQty}
                      onChange={(e) => setStaffQty(Math.max(1, Number(e.target.value) || 1))}
                      className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-sm"
                    />
                    <input
                      type="text"
                      placeholder="หมายเหตุ (เช่น ไม่เผ็ด)"
                      value={staffNote}
                      onChange={(e) => setStaffNote(e.target.value)}
                      className="col-span-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setModalMode('actions')} className="py-2.5 rounded-xl border border-slate-300 dark:border-obsidian-700 text-xs font-semibold">
                      กลับ
                    </button>
                    <button
                      type="button"
                      disabled={busy || availableMenus.length === 0}
                      onClick={() =>
                        runAction(async () => {
                          const mid = staffMenuId || availableMenus[0]?.id;
                          if (!mid) return;
                          await createStaffOrder(activeSession.id, selectedTable.id, [{ menu_id: mid, qty: staffQty, note: staffNote }]);
                          setStaffQty(1);
                          setStaffNote('');
                          onNotify('ส่งออเดอร์เข้าคิวครัวแล้ว');
                          setModalMode('actions');
                        })
                      }
                      className="py-2.5 rounded-xl bg-brand-600 text-white text-xs font-semibold"
                    >
                      ส่งเข้าคิวครัว
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-6">
                  <div className="space-y-4">
                    <p className="text-sm text-slate-500 dark:text-zinc-400">รายการที่ยืนยันแล้ว</p>
                    <div className="space-y-3">{orders.filter((o) => o.session_id === activeSession.id && o.status === 'CONFIRMED').flatMap((o) => o.order_items).filter((it) => Number(it.ordered_qty) > Number(it.cancelled_qty)).map((it) => <div key={it.id} className="flex justify-between gap-3 text-sm"><span>{it.menu_name_snapshot}</span><span className="tabular-nums shrink-0">× {Number(it.ordered_qty) - Number(it.cancelled_qty)}</span></div>)}</div>
                    <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-obsidian-700"><span>ยอดรวม</span><strong className="text-2xl tabular-nums">฿{getSessionSubtotal(activeSession.id).toLocaleString()}</strong></div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setModalMode('staffOrder')} className="py-2.5 px-3 rounded-xl bg-brand-600 text-white font-semibold text-sm flex items-center justify-center gap-1.5">
                      <PlusCircle className="w-4 h-4" /> สั่งแทนลูกค้า
                    </button>
                    <button type="button" onClick={() => setModalMode('qr')} className="py-2.5 px-3 rounded-xl bg-obsidian-800 border border-obsidian-700 text-white font-semibold text-sm flex items-center justify-center gap-1.5">
                      <QrCode className="w-4 h-4" /> QR โต๊ะนี้
                    </button>
                    <button type="button" onClick={() => setModalMode('history')} className="py-2.5 px-3 rounded-xl border border-slate-300 dark:border-obsidian-700 font-semibold text-sm flex items-center justify-center gap-1.5">
                      <ClipboardList className="w-4 h-4" /> ประวัติออเดอร์
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const sid = activeSession.id;
                        setSelectedTable(null);
                        onGoToBilling(sid);
                      }}
                      className="py-2.5 px-3 rounded-xl bg-brand-600 text-white font-semibold text-sm flex items-center justify-center gap-1.5"
                    >
                      <Receipt className="w-4 h-4" /> เช็กบิล
                    </button>
                  </div>

                  <button type="button" onClick={() => setModalMode('cancel')} className="w-full py-3 rounded-xl border border-rose-600 text-rose-500">ยกเลิกโต๊ะ</button>

                  {freeTables.length > 0 && (
                    <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 space-y-2">
                      <div className="text-xs font-semibold text-slate-500 dark:text-zinc-400">ย้ายโต๊ะ (Transfer)</div>
                      <div className="flex gap-2">
                        <select
                          value={targetTableId || freeTables[0].id}
                          onChange={(e) => setTargetTableId(e.target.value)}
                          className="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-xs"
                        >
                          {freeTables.map((ft) => (
                            <option key={ft.id} value={ft.id}>
                              ย้ายไป โต๊ะ {ft.table_number}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            runAction(async () => {
                              await transferTableSession(activeSession.id, selectedTable.id, targetTableId || freeTables[0].id);
                              onNotify('ย้ายโต๊ะเรียบร้อย');
                              setSelectedTable(null);
                            })
                          }
                          className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-obsidian-700 text-xs font-semibold"
                        >
                          ย้ายโต๊ะ
                        </button>
                      </div>
                    </div>
                  )}

                  {otherOpenSessions.length > 0 && activeSession.status === 'OPEN' && (
                    <div className="pt-3 border-t border-slate-200 dark:border-obsidian-700 space-y-2">
                      <div className="text-xs font-semibold text-slate-500 dark:text-zinc-400">รวมโต๊ะ (Merge — แยกประวัติตามโต๊ะต้นทาง)</div>
                      <div className="flex gap-2">
                        <select
                          value={mergeTargetSessionId || otherOpenSessions[0].id}
                          onChange={(e) => setMergeTargetSessionId(e.target.value)}
                          className="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-obsidian-800 border border-slate-300 dark:border-obsidian-700 text-xs"
                        >
                          {otherOpenSessions.map((os) => (
                            <option key={os.id} value={os.id}>
                              รวมเข้ากับ {getSessionLabel(os)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            runAction(async () => {
                              const res = await mergeTableSessions(activeSession.id, mergeTargetSessionId || otherOpenSessions[0].id);
                              if (res?.ok === false) {
                                onNotify('ยังมีออเดอร์รอยืนยันค้างอยู่ กรุณาจัดการก่อนรวมโต๊ะ');
                                return;
                              }
                              onNotify('รวมโต๊ะเรียบร้อย');
                              setSelectedTable(null);
                            })
                          }
                          className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-obsidian-700 text-xs font-semibold"
                        >
                          รวมโต๊ะ
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
