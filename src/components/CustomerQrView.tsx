// [TAG: CUSTOMER_QR_PAGE] หน้าลูกค้าเมื่อสแกนป้าย QR ประจำโต๊ะ (/?qr=TBL-01)
// แสดงเมนูแบ่งเป็นหมวดหมู่เรียงลงมา + แถบหมวดหมู่ติดหนึบด้านบน + รูปสินค้าใหญ่ + ปุ่มตะกร้าลอยมุมขวาล่างตลอดการเลื่อน
import React, { useEffect, useRef, useState } from 'react';
import { BrandLogo } from './BrandLogo';
import { ChevronLeft, ChevronRight, Image as ImageIcon, ShoppingCart, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { claimQrPass, errorMessage, getQrSessionOrders, sendQrServiceRequestRpc, submitQrOrderRpc } from '../lib/api';
import { getOrderTotal, type MenuCategory, type MenuItem, type Order, type RestaurantTable } from '../types/arms';
import { OrderHistoryList } from './OrderHistoryList';

// [TAG: QR_DEVICE_PASS] บัตรผ่านประจำรอบโต๊ะ ได้มาจากการยืนยันตำแหน่งว่าอยู่ในร้าน (migration 006)
// เก็บใน localStorage ของเครื่องนี้เท่านั้น ปิดโต๊ะแล้วบัตรผ่านเก่าใช้ไม่ได้ทันที
const beerPromo = 'โปรโมชั่นเบียร์ 3 ขวด';
const categoryPriority = (name: string) => name === beerPromo ? 0 : ['เบียร์', 'เหล้า', 'เครื่องดื่มอื่นๆ'].includes(name) ? 2 : 1;

const passKey = (tableCode: string) => `arms-qr-pass:${tableCode}`;
const readStoredPass = (tableCode: string): string | null => {
  try {
    return window.localStorage.getItem(passKey(tableCode));
  } catch {
    return null;
  }
};
const writeStoredPass = (tableCode: string, pass: string | null) => {
  try {
    if (pass) window.localStorage.setItem(passKey(tableCode), pass);
    else window.localStorage.removeItem(passKey(tableCode));
  } catch {
    /* private mode / storage blocked: keep pass in memory only */
  }
};

const passErrorText = (code?: string, distance?: number) => {
  switch (code) {
    case 'OUT_OF_RANGE':
      return `สั่งได้เฉพาะในร้านเท่านั้น${distance ? ` (ตอนนี้อยู่ห่างร้านประมาณ ${distance.toLocaleString()} ม.)` : ''}`;
    case 'LOCATION_REQUIRED':
      return 'ต้องใช้ตำแหน่งเพื่อยืนยันว่าอยู่ในร้าน';
    case 'TOO_MANY_DEVICES':
      return 'มีเครื่องเชื่อมต่อโต๊ะนี้มากเกินไป กรุณาแจ้งพนักงาน';
    default:
      return `ยืนยันตำแหน่งไม่สำเร็จ (${code ?? 'UNKNOWN'})`;
  }
};

const geoErrorText = (err: GeolocationPositionError) => {
  if (err.code === err.PERMISSION_DENIED) {
    return 'กรุณากด "อนุญาต" ตำแหน่ง (Location) เพื่อยืนยันว่าอยู่ในร้าน หรือแจ้งพนักงาน';
  }
  if (err.code === err.TIMEOUT) return 'หาตำแหน่งไม่ทัน ลองใหม่อีกครั้ง หรือแจ้งพนักงาน';
  return 'หาตำแหน่งไม่ได้ กรุณาเปิด Location Services แล้วลองใหม่ หรือแจ้งพนักงาน';
};

const getPosition = () =>
  new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 30000,
    });
  });

// [TAG: QTY_LIMIT] จำนวนต่อรายการ 1–99 (ต้องตรงกับ migration 003 ฝั่ง Server)
const MAX_QTY = 99;
const clampQty = (raw: string | number) => {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(MAX_QTY, n);
};

interface CustomerQrViewProps {
  tableCode: string;
}

export const CustomerQrView: React.FC<CustomerQrViewProps> = ({ tableCode }) => {
  const [loading, setLoading] = useState(true);
  const [tableNumber, setTableNumber] = useState('-');
  const [sessionStatus, setSessionStatus] = useState<string>('CLOSED');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [subTab, setSubTab] = useState<'menu' | 'history'>('menu');
  const [activeCatId, setActiveCatId] = useState<string>('ALL');
  const [pickMenu, setPickMenu] = useState<MenuItem | null>(null);
  const [pickQty, setPickQty] = useState(1);
  const [pickNote, setPickNote] = useState('');
  const [pickModIds, setPickModIds] = useState<string[]>([]);
  const [cart, setCart] = useState<
    { key: string; menu: MenuItem; qty: number; note: string; modIds: string[]; modNames: string[]; modExtra: number }[]
  >([]);
  const [showCartModal, setShowCartModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState('');
  const [passValid, setPassValid] = useState(false);
  const [locating, setLocating] = useState(false);
  const sliderRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const passRef = useRef<string | null>(readStoredPass(tableCode));
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = (msg: string, ms = 2800) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), ms);
  };

  const setPass = (pass: string | null) => {
    passRef.current = pass;
    writeStoredPass(tableCode, pass);
    setPassValid(!!pass);
  };

  // ขอตำแหน่ง -> ให้ Server เช็กว่าอยู่ในรัศมีร้าน -> ได้บัตรผ่านของรอบโต๊ะนี้
  const ensurePass = async (force = false): Promise<string | null> => {
    if (!force && passRef.current) return passRef.current;
    if (!('geolocation' in navigator)) {
      notify('เบราว์เซอร์นี้ไม่รองรับตำแหน่ง กรุณาแจ้งพนักงาน', 6000);
      return null;
    }
    setLocating(true);
    try {
      const pos = await getPosition();
      const res = await claimQrPass(tableCode, pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy ?? null);
      if (!res.ok || !res.pass) {
        notify(passErrorText(res.error, res.distance_m), 6000);
        return null;
      }
      setPass(res.pass);
      return res.pass;
    } catch (e) {
      const geoErr = e as GeolocationPositionError;
      notify(typeof geoErr?.code === 'number' && 'PERMISSION_DENIED' in geoErr ? geoErrorText(geoErr) : `เกิดข้อผิดพลาด: ${errorMessage(e)}`, 7000);
      return null;
    } finally {
      setLocating(false);
    }
  };

  // รันคำสั่งที่ต้องใช้บัตรผ่าน ถ้าบัตรผ่านเก่า (โต๊ะรอบก่อน) ให้ยืนยันตำแหน่งใหม่แล้วลองอีกครั้ง
  const runWithPass = async <T extends { ok: boolean; error?: string }>(fn: (pass: string) => Promise<T>): Promise<T | null> => {
    let pass = await ensurePass();
    if (!pass) return null;
    let res = await fn(pass);
    if (!res.ok && res.error === 'PASS_REQUIRED') {
      setPass(null);
      pass = await ensurePass(true);
      if (!pass) return null;
      res = await fn(pass);
    }
    return res;
  };

  const loadQrData = async () => {
    try {
      const [ctx, catRes, menuRes, tblRes] = await Promise.all([
        getQrSessionOrders(tableCode, passRef.current),
        supabase.from('menu_categories').select('*').order('display_order'),
        supabase.from('menu_items').select('*, menu_modifiers(*)').eq('is_available', true),
        supabase.from('restaurant_tables').select('*'),
      ]);
      if (catRes.data) setCategories(catRes.data);
      if (menuRes.data) setMenus(menuRes.data as MenuItem[]);
      if (tblRes.data) setTables(tblRes.data);
      if (!ctx.ok) {
        setErrorCode(ctx.error || 'TABLE_CLOSED');
        // ไม่แสดงรหัสดิบจาก URL เป็นเลขโต๊ะ ถ้าหาโต๊ะไม่เจอ
        setTableNumber(ctx.table_number || '-');
        setSessionStatus('CLOSED');
      } else {
        setErrorCode(null);
        setTableNumber(ctx.table_number || '-');
        setSessionStatus(ctx.session_status || 'OPEN');
        setOrders((ctx.orders || []) as Order[]);
        if (ctx.pass_valid) {
          setPassValid(true);
        } else if (passRef.current) {
          // บัตรผ่านของรอบโต๊ะก่อน (เช่น เปิดจากประวัติลิงก์) ใช้ไม่ได้แล้ว
          setPass(null);
        }
      }
    } catch {
      // เครือข่ายล่ม: ไม่ค้างหน้า "กำลังโหลด" ตลอดไป ให้ล็อกการสั่งไว้ก่อนแล้วรอรอบถัดไป
      setErrorCode((prev) => prev ?? 'NETWORK_ERROR');
    } finally {
      setLoading(false);
    }
  };

  const sendServiceRequest = async (type: 'เรียกพนักงาน' | 'ขอเช็กบิล') => {
    try {
      const res = await runWithPass((pass) => sendQrServiceRequestRpc(tableCode, type, pass));
      if (!res) return;
      if (!res.ok) {
        notify(`ส่งคำขอไม่สำเร็จ (${res.error})`);
        return;
      }
      notify(type === 'ขอเช็กบิล' ? 'ส่งคำขอเช็กบิลให้พนักงานแล้ว' : 'แจ้งพนักงานเรียบร้อยแล้ว');
      await loadQrData();
    } catch (e) {
      notify(`เกิดข้อผิดพลาด: ${errorMessage(e)}`);
    }
  };

  useEffect(() => {
    loadQrData();
    const timer = setInterval(loadQrData, 8000);
    return () => clearInterval(timer);
  }, [tableCode]);

  // [TAG: NAVIGATE_CATEGORY] กดปุ่มหมวดหมู่ด้านบนแล้วเลื่อนหน้าจอ (Smooth Scroll) ไปที่หมวดหมู่นั้นทันที
  const navigateToCategory = (catId: string) => {
    setActiveCatId(catId);
    if (catId === 'ALL') {
      window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      return;
    }
    const target = sectionRefs.current[catId];
    if (target) {
      target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }
  };

  const isLocked = !!errorCode || sessionStatus !== 'OPEN';
  const confirmedSubtotal = orders.filter((o) => o.status === 'CONFIRMED').reduce((s, o) => s + getOrderTotal(o), 0);
  const cartTotal = cart.reduce((s, c) => s + c.qty * (Number(c.menu.price) + c.modExtra), 0);
  const cartCount = cart.reduce((s, c) => s + c.qty, 0);

  // [TAG: CATEGORY_SECTIONS] จัดกลุ่มเมนูตามหมวดหมู่เพื่อแสดงเรียงลงมาให้เลื่อนดูได้ทุกหมวด
  const categorySections = categories
    .map((cat) => ({
      category: cat,
      items: menus.filter((m) => m.category_id === cat.id),
    }))
    .filter((sec) => sec.items.length > 0)
    .sort((a, b) => categoryPriority(a.category.name) - categoryPriority(b.category.name));

  const handleAddToCart = () => {
    if (!pickMenu) return;
    const mods = (pickMenu.menu_modifiers || []).filter((m) => pickModIds.includes(m.id));
    setCart((prev) => [
      ...prev,
      {
        key: `${Date.now()}-${Math.random()}`,
        menu: pickMenu,
        qty: pickQty,
        note: pickNote.trim(),
        modIds: pickModIds,
        modNames: mods.map((m) => m.name),
        modExtra: mods.reduce((s, m) => s + Number(m.extra_price), 0),
      },
    ]);
    setPickMenu(null);
    setPickQty(1);
    setPickNote('');
    setPickModIds([]);
    notify('เพิ่มลงตะกร้าแล้ว');
  };

  const handleSubmitCart = async () => {
    if (cart.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      // คีย์ผูกกับเนื้อหาตะกร้า: กดซ้ำ/เน็ตกระตุกแล้วยิงซ้ำ จะไม่เกิดออเดอร์ซ้อน
      const res = await runWithPass((pass) =>
        submitQrOrderRpc(
          tableCode,
          cart.map((c) => ({ menu_id: c.menu.id, qty: c.qty, note: c.note, modifier_ids: c.modIds })),
          `qr-${tableCode}-${cart.map((c) => c.key).join('|')}`,
          pass
        )
      );
      if (!res) return;
      if (!res.ok) {
        notify(`ไม่สามารถสั่งอาหารได้ (${res.error})`);
        return;
      }
      setCart([]);
      setShowCartModal(false);
      notify('ส่งออเดอร์ให้พนักงานยืนยันเรียบร้อยแล้ว!');
      await loadQrData();
    } catch (e) {
      notify(`เกิดข้อผิดพลาด: ${errorMessage(e)}`);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div className="customer-page"><div className="customer-container"><BrandLogo /><div role="status" className="loading-grid"><div className="loading-tile" /><div className="loading-tile" /><span className="sr-only">กำลังโหลดข้อมูลโต๊ะ...</span></div></div></div>;
  }

  return (
    <div className="customer-page">
      <div className="customer-container">
        {/* Table Header Card */}
        <div className="customer-header space-y-4">

          <div className="flex flex-wrap items-center gap-2"><BrandLogo className="customer-logo" />
            <div>
              <div className="text-lg font-semibold">
                {errorCode === 'TABLE_NOT_FOUND' ? 'ร้านอัธยาศัย • QR ไม่ถูกต้อง' : `ร้านอัธยาศัย • โต๊ะ ${tableNumber}`}
              </div>
              <div className="text-xs text-zinc-400">
                {errorCode === 'TABLE_NOT_FOUND'
                  ? 'ไม่พบโต๊ะจาก QR นี้ กรุณาสแกนป้ายบนโต๊ะอีกครั้ง หรือแจ้งพนักงาน'
                  : errorCode === 'NETWORK_ERROR'
                  ? 'เชื่อมต่อไม่ได้ กำลังลองใหม่...'
                  : errorCode
                  ? 'โต๊ะนี้ยังไม่ได้เปิดให้บริการ กรุณาแจ้งพนักงาน'
                  : sessionStatus === 'BILLING'
                  ? 'กำลังเช็กบิล — ล็อกการสั่งเพิ่ม'
                  : `ยอดที่ยืนยันแล้ว: ฿${confirmedSubtotal.toLocaleString()}`}
              </div>
            </div>
            {!errorCode && (
              <div className="flex gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={locating}
                  onClick={() => sendServiceRequest('เรียกพนักงาน')}
                  className="px-2.5 py-2 rounded-xl bg-obsidian-700 text-xs font-semibold disabled:opacity-40"
                >
                  เรียกพนักงาน
                </button>
                <button
                  type="button"
                  disabled={sessionStatus === 'BILLING' || locating}
                  onClick={() => sendServiceRequest('ขอเช็กบิล')}
                  className="px-2.5 py-2 rounded-xl bg-obsidian-800 border border-obsidian-700 text-white text-xs font-semibold disabled:opacity-40"
                >
                  ขอเช็กบิล
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setSubTab('menu')}
              className={`py-2 rounded-xl text-xs font-semibold ${subTab === 'menu' ? 'bg-brand-600 text-white' : 'bg-obsidian-900 text-zinc-300'}`}
            >
              สั่งอาหาร
            </button>
            <button
              type="button"
              onClick={() => setSubTab('history')}
              className={`py-2 rounded-xl text-xs font-semibold ${subTab === 'history' ? 'bg-brand-600 text-white' : 'bg-obsidian-900 text-zinc-300'}`}
            >
              ประวัติออเดอร์ ({orders.length})
            </button>
          </div>

          {!errorCode && !passValid && (
            <div className="text-xs text-zinc-400 leading-snug">
              สั่งได้เฉพาะในร้าน ระบบจะขอตำแหน่งเมื่อสั่งครั้งแรก กรุณากด “อนุญาต”
            </div>
          )}
          {locating && <div className="text-xs text-brand-500 font-semibold">กำลังยืนยันตำแหน่ง...</div>}
        </div>

        {subTab === 'history' ? (
          !errorCode && !passValid ? (
            <div className="p-4 rounded-2xl bg-obsidian-800 border border-obsidian-700 text-sm text-zinc-300 space-y-3">
              <div>ประวัติออเดอร์จะแสดงหลังยืนยันว่าอยู่ในร้าน</div>
              <button
                type="button"
                disabled={locating}
                onClick={async () => {
                  if (await ensurePass(true)) await loadQrData();
                }}
                className="w-full py-2.5 rounded-xl bg-brand-600 text-white text-xs font-semibold disabled:opacity-40"
              >
                {locating ? 'กำลังยืนยันตำแหน่ง...' : 'ยืนยันตำแหน่ง'}
              </button>
            </div>
          ) : (
            <OrderHistoryList orders={orders} tables={tables} />
          )
        ) : (
          <>
            {/* [TAG: STICKY_CATEGORY_NAV] แถบหมวดหมู่ติดหนึบด้านบน กดแล้วเลื่อนไปยังหมวดหมู่นั้นทันที */}
            <div className="customer-categories">
              <button
                type="button"
                aria-label="เลื่อนหมวดหมู่ไปทางซ้าย"
                onClick={() => sliderRef.current?.scrollBy({ left: -160, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}
                className="w-8 h-8 rounded-full bg-obsidian-800 border border-obsidian-700 flex items-center justify-center shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div ref={sliderRef} className="flex-1 flex gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                {categorySections.map(({ category }) => (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => navigateToCategory(category.id)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 ${
                      activeCatId === category.id ? 'bg-brand-600 text-white' : category.name === beerPromo ? 'border border-brand-500 bg-brand-500/10 text-orange-300' : 'bg-obsidian-800 border border-obsidian-700 text-zinc-300'
                    }`}
                  >
                    {category.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => navigateToCategory('ALL')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 ${
                    activeCatId === 'ALL' ? 'bg-brand-600 text-white' : 'bg-obsidian-800 border border-obsidian-700 text-zinc-300'
                  }`}
                >
                  ทั้งหมด
                </button>
              </div>
              <button
                type="button"
                aria-label="เลื่อนหมวดหมู่ไปทางขวา"
                onClick={() => sliderRef.current?.scrollBy({ left: 160, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}
                className="w-8 h-8 rounded-full bg-obsidian-800 border border-obsidian-700 flex items-center justify-center shrink-0"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* [TAG: GROUPED_MENU_LIST] แสดงทุกหมวดหมู่เรียงลงมา + การ์ดรูปใหญ่ด้านบน (2 คอลัมน์) */}
            <div className="space-y-8">
              {categorySections.length === 0 && <div className="empty-state">{errorCode ? 'ยังโหลดเมนูไม่ได้ กรุณาลองอีกครั้งหรือแจ้งพนักงาน' : 'ยังไม่มีเมนูพร้อมให้บริการในขณะนี้'}</div>}
              {categorySections.map(({ category, items }) => (
                <section
                  key={category.id}
                  ref={(el) => {
                    sectionRefs.current[category.id] = el;
                  }}
                  className="scroll-mt-16 space-y-3"
                >
                  <div className="flex items-center justify-between py-2">
                    <h2 className="text-xl font-semibold text-zinc-100">{category.name}</h2>
                    <span className="text-xs text-zinc-500">{items.length} เมนู</span>
                  </div>

                  <div className="customer-menu-grid">
                    {items.map((m) => (
                      <div key={m.id} className="menu-card">
                        {/* [TAG: LARGE_MENU_IMAGE] ภาพสินค้าใหญ่เต็มความกว้างการ์ด (อัตราส่วน 4:3) เด่นกว่าชื่อเมนู */}
                        <div className="menu-photo">
                          {m.image_url ? (
                            <img src={m.image_url.startsWith('/menus/') ? `${import.meta.env.BASE_URL}${m.image_url.slice(1)}` : m.image_url} alt={m.name} loading="lazy" className="w-full h-full object-cover" />
                          ) : (
                            <div className="flex flex-col items-center gap-1 text-zinc-600">
                              <ImageIcon className="w-8 h-8" />
                              <span className="text-xs">รูปอาหาร</span>
                            </div>
                          )}
                        </div>

                        <div className="menu-card-content">
                          <div>
                            <div className="font-semibold text-base leading-snug">{m.name}</div>
                            <div className="text-lg text-zinc-100 font-semibold tabular-nums mt-2">฿{Number(m.price).toLocaleString()}</div>
                          </div>
                          <button
                            type="button"
                            disabled={isLocked}
                            onClick={() => setPickMenu(m)}
                            className="menu-add-button"
                          >
                            + เลือก
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </>
        )}
      </div>

      {/* [TAG: FLOATING_CART_BTN] ปุ่มตะกร้าลอยมุมขวาล่างตลอดการเลื่อนหน้าจอ */}
      {subTab === 'menu' && cart.length > 0 && (
        <button
          type="button"
          onClick={() => setShowCartModal(true)}
          aria-label={`ตะกร้า ${cartCount} รายการ ฿${cartTotal.toLocaleString()}`}
          className="customer-cart fixed bottom-5 right-5 z-40 flex items-center gap-2.5 px-4 py-3 rounded-full bg-brand-600 hover:bg-brand-700 text-white shadow-xl shadow-brand-600/30 transition-transform active:scale-95"
        >
          <div className="relative">
            <ShoppingCart className="w-5 h-5" />
            <span className="absolute -top-2 -right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
              {cartCount}
            </span>
          </div>
          <span className="text-sm font-bold tabular-nums">฿{cartTotal.toLocaleString()}</span>
        </button>
      )}

      {/* [TAG: CART_MODAL] หน้าต่างดูรายการในตะกร้าและกดส่งออเดอร์ได้ทันที */}
      {showCartModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-obsidian-900 border border-obsidian-700 p-5 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-base">ตะกร้าของคุณ ({cartCount} รายการ)</h3>
              <button type="button" onClick={() => setShowCartModal(false)} aria-label="ปิดตะกร้า">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto space-y-2.5 flex-1">
              {cart.map((c) => (
                <div key={c.key} className="p-3 rounded-xl bg-obsidian-800 flex items-start justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm">
                      {c.menu.name} × {c.qty}
                    </div>
                    {c.modNames.length > 0 && <div className="text-brand-500 mt-0.5">+{c.modNames.join(', ')}</div>}
                    {c.note && <div className="text-zinc-400 mt-0.5">หมายเหตุ: {c.note}</div>}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-semibold tabular-nums">฿{(c.qty * (Number(c.menu.price) + c.modExtra)).toLocaleString()}</span>
                    <button
                      type="button"
                      aria-label={`นำ ${c.menu.name} ออกจากตะกร้า`}
                      onClick={() => {
                        const next = cart.filter((x) => x.key !== c.key);
                        setCart(next);
                        if (next.length === 0) setShowCartModal(false);
                      }}
                      className="text-rose-400 font-semibold"
                    >
                      ลบ
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-obsidian-700 space-y-3">
              <div className="flex justify-between font-semibold text-base">
                <span>ยอดรวม</span>
                <span className="text-brand-500 tabular-nums">฿{cartTotal.toLocaleString()}</span>
              </div>
              <button
                type="button"
                onClick={handleSubmitCart}
                disabled={submitting || isLocked || locating}
                className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold text-sm disabled:opacity-50"
              >
                {locating
                  ? 'กำลังยืนยันตำแหน่ง...'
                  : submitting
                  ? 'กำลังส่ง...'
                  : `ส่งออเดอร์ให้พนักงานยืนยัน (฿${cartTotal.toLocaleString()})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pick Item + Modifiers Modal */}
      {pickMenu && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl bg-obsidian-900 border border-obsidian-700 p-5 space-y-4 max-h-[90dvh] overflow-y-auto">
            <div className="flex justify-between items-center">
              <h3 className="font-semibold">{pickMenu.name}</h3>
              <button type="button" onClick={() => setPickMenu(null)} aria-label="ปิดรายละเอียดอาหาร">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="w-full h-44 rounded-xl overflow-hidden bg-obsidian-800 border border-dashed border-obsidian-600 flex items-center justify-center">
              {pickMenu.image_url ? (
                <img src={pickMenu.image_url.startsWith('/menus/') ? `${import.meta.env.BASE_URL}${pickMenu.image_url.slice(1)}` : pickMenu.image_url} alt={pickMenu.name} className="w-full h-full object-cover" />
              ) : (
                <div className="flex flex-col items-center gap-1 text-zinc-500 text-xs">
                  <ImageIcon className="w-8 h-8" />
                  <span>พื้นที่รูปสินค้า</span>
                </div>
              )}
            </div>
            {(pickMenu.menu_modifiers || []).length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-zinc-400">ตัวเลือกเสริม</div>
                {(pickMenu.menu_modifiers || []).map((mod) => (
                  <label key={mod.id} className="flex items-center justify-between p-2.5 rounded-xl bg-obsidian-800 text-xs cursor-pointer">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={pickModIds.includes(mod.id)}
                        onChange={(e) =>
                          setPickModIds((prev) => (e.target.checked ? [...prev, mod.id] : prev.filter((id) => id !== mod.id)))
                        }
                      />
                      <span>{mod.name}</span>
                    </span>
                    <span className="text-brand-500 font-semibold">+฿{mod.extra_price}</span>
                  </label>
                ))}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                aria-label="จำนวนอาหาร"
                min={1}
                max={MAX_QTY}
                value={pickQty}
                onChange={(e) => setPickQty(clampQty(e.target.value))}
                className="px-3 py-2 rounded-xl bg-obsidian-800 border border-obsidian-700 text-sm"
              />
              <input
                type="text"
                placeholder="หมายเหตุถึงครัว"
                maxLength={200}
                value={pickNote}
                onChange={(e) => setPickNote(e.target.value)}
                className="col-span-2 px-3 py-2 rounded-xl bg-obsidian-800 border border-obsidian-700 text-sm"
              />
            </div>
            <button type="button" onClick={handleAddToCart} className="w-full py-3 rounded-xl bg-brand-600 text-white font-semibold text-sm">
              เพิ่มลงตะกร้า
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-20 left-4 right-4 max-w-md mx-auto p-3 rounded-xl bg-brand-600 text-white text-xs font-semibold text-center shadow-lg z-40">
          {toast}
        </div>
      )}
    </div>
  );
};