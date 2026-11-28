// [TAG: MAIN_APP] ตัวควบคุมหลักของระบบ ARMS ครบทุกหน้าจอ (รองรับ ?qr=TBL-XX และหน้าผู้ดูแลทั้ง 5 แท็บ)
import React, { useEffect, useState } from 'react';
import { supabase } from './lib/supabase';
import { confirmOrder, errorMessage, rejectOrder } from './lib/api';
import { Navbar, type StaffTab } from './components/Navbar';
import { DashboardView } from './components/DashboardView';
import { ApprovalsView } from './components/ApprovalsView';
import { TablesView } from './components/TablesView';
import { KitchenView } from './components/KitchenView';
import { BillingView } from './components/BillingView';
import { CustomerQrView } from './components/CustomerQrView';
import {
  getOrderTotal,
  type Bill,
  type MenuItem,
  type Order,
  type RestaurantTable,
  type ServiceRequest,
  type TableSession,
} from './types/arms';

export default function App() {
  // [TAG: QR_ROUTE_CHECK] หากเปิดผ่านลิงก์ป้ายโต๊ะ (?qr=TBL-01) ให้เข้าหน้าลูกค้าทันทีโดยไม่ต้องล็อกอิน
  // แยกเป็นคนละคอมโพเนนต์ เพื่อไม่ให้ return ก่อนเรียก Hooks (ผิด Rules of Hooks)
  const qrTableCode = new URLSearchParams(window.location.search).get('qr')?.trim();
  if (qrTableCode) {
    return <CustomerQrView tableCode={qrTableCode} />;
  }
  return <StaffApp />;
}

function StaffApp() {
  const [darkMode, setDarkMode] = useState(true);
  const [activeTab, setActiveTab] = useState<StaffTab>('tables');
  const [billingSessionId, setBillingSessionId] = useState<string | null>(null);
  const [sessionUser, setSessionUser] = useState<{ email?: string } | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [toast, setToast] = useState('');

  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [sessions, setSessions] = useState<TableSession[]>([]);
  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([]);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSessionUser(data.session?.user ?? null));
    const { data: sub } = supabase.auth.onAuthStateChange((_ev, sess) => {
      setSessionUser(sess?.user ?? null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const loadData = async () => {
    const [tRes, sRes, mRes, oRes, bRes, srRes] = await Promise.all([
      supabase.from('restaurant_tables').select('*').order('table_number'),
      supabase.from('table_sessions').select('*, session_tables(*)').order('opened_at', { ascending: false }),
      supabase.from('menu_items').select('*, menu_modifiers(*)').order('name'),
      supabase.from('orders').select('*, order_items(*, order_item_modifiers(*))').order('created_at', { ascending: false }),
      supabase.from('bills').select('*, payments(*), refunds(*)').order('created_at', { ascending: false }),
      supabase.from('service_requests').select('*').order('created_at', { ascending: false }),
    ]);
    if (tRes.data) setTables(tRes.data as RestaurantTable[]);
    if (sRes.data) setSessions(sRes.data as TableSession[]);
    if (mRes.data) setMenus(mRes.data as MenuItem[]);
    if (oRes.data) setOrders(oRes.data as Order[]);
    if (bRes.data) setBills(bRes.data as Bill[]);
    if (srRes.data) setServiceRequests(srRes.data as ServiceRequest[]);
  };

  useEffect(() => {
    if (!sessionUser) return;
    loadData();
    const channel = supabase
      .channel('arms-realtime-all')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'table_sessions' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'service_requests' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bills' }, loadData)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [sessionUser]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setAuthError(error.message);
  };

  if (!sessionUser) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-obsidian-950 text-zinc-100">
        <form onSubmit={handleLogin} className="w-full max-w-sm p-6 rounded-2xl bg-obsidian-900 border border-obsidian-700 space-y-4">
          <div className="text-center">
            <div className="text-xl font-bold text-brand-500">ร้านอัธยาศัย ARMS</div>
            <div className="text-xs text-zinc-400 mt-1">เข้าสู่ระบบผู้ดูแล (4 บัญชี)</div>
          </div>
          {authError && <div className="p-2.5 rounded-xl bg-rose-500/20 text-rose-300 text-xs">{authError}</div>}
          <input type="email" required placeholder="อีเมลผู้ดูแล" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl bg-obsidian-800 border border-obsidian-700 text-sm" />
          <input type="password" required placeholder="รหัสผ่าน" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl bg-obsidian-800 border border-obsidian-700 text-sm" />
          <button type="submit" className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold text-sm">เข้าสู่ระบบ</button>
        </form>
      </div>
    );
  }

  const activeSessions = sessions.filter((s) => s.status === 'OPEN' || s.status === 'BILLING');
  const activeSessionIds = new Set(activeSessions.map((s) => s.id));
  const unbilledTotal = orders
    .filter((o) => o.status === 'CONFIRMED' && activeSessionIds.has(o.session_id))
    .reduce((sum, o) => sum + getOrderTotal(o), 0);

  let kitchenPending = 0;
  orders
    .filter((o) => o.status === 'CONFIRMED' && activeSessionIds.has(o.session_id))
    .forEach((o) => {
      (o.order_items || []).forEach((it) => {
        if (Number(it.ordered_qty) - Number(it.served_qty) - Number(it.cancelled_qty) > 0) kitchenPending++;
      });
    });

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        staffName={sessionUser.email || 'ผู้ดูแล'}
        badges={{
          approvals: orders.filter((o) => o.status === 'PENDING_APPROVAL').length + serviceRequests.filter((r) => r.status === 'OPEN').length,
          tables: activeSessions.length,
          kitchen: kitchenPending,
          billing: sessions.filter((s) => s.status === 'BILLING').length,
        }}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode(!darkMode)}
        onLogout={() => supabase.auth.signOut()}
      />

      <main className="flex-1 max-w-6xl w-full mx-auto px-3 sm:px-5 py-5 pb-20">
        {activeTab === 'dashboard' && (
          <DashboardView bills={bills} activeSessionCount={activeSessions.length} unbilledTotal={unbilledTotal} />
        )}
        {activeTab === 'approvals' && (
          <ApprovalsView
            orders={orders}
            tables={tables}
            serviceRequests={serviceRequests}
            onConfirmOrder={async (id) => {
              try {
                let res = await confirmOrder(id, false);
                let overridden = false;
                if (!res.ok && res.error === 'INSUFFICIENT_STOCK') {
                  res = await confirmOrder(id, true);
                  overridden = true;
                }
                if (!res.ok) {
                  notify(`ยืนยันออเดอร์ไม่สำเร็จ (${res.error})`);
                } else {
                  notify(overridden ? 'ยืนยันออเดอร์แบบ Override สต๊อกเข้าคิวครัวแล้ว' : 'ยืนยันออเดอร์ส่งเข้าคิวครัวแล้ว');
                }
              } catch (e) {
                notify(`ยืนยันออเดอร์ไม่สำเร็จ: ${errorMessage(e)}`);
              }
              await loadData();
            }}
            onRejectOrder={async (id) => {
              try {
                await rejectOrder(id, 'ปฏิเสธโดยผู้ดูแล');
                notify('ปฏิเสธออเดอร์เรียบร้อย');
              } catch (e) {
                notify(`ปฏิเสธออเดอร์ไม่สำเร็จ: ${errorMessage(e)}`);
              }
              await loadData();
            }}
            onResolveRequest={async (id) => {
              const { error } = await supabase.from('service_requests').update({ status: 'RESOLVED' }).eq('id', id);
              notify(error ? `รับเรื่องไม่สำเร็จ: ${error.message}` : 'รับเรื่องลูกค้าแล้ว');
              await loadData();
            }}
          />
        )}
        {activeTab === 'tables' && (
          <TablesView
            tables={tables}
            sessions={sessions}
            orders={orders}
            menus={menus}
            onRefresh={loadData}
            onGoToBilling={(sid) => {
              setBillingSessionId(sid);
              setActiveTab('billing');
            }}
            onNotify={notify}
          />
        )}
        {activeTab === 'kitchen' && (
          <KitchenView orders={orders} sessions={sessions} tables={tables} onRefresh={loadData} onNotify={notify} />
        )}
        {activeTab === 'billing' && (
          <BillingView
            sessions={sessions}
            tables={tables}
            orders={orders}
            bills={bills}
            initialSessionId={billingSessionId}
            onRefresh={loadData}
            onNotify={notify}
          />
        )}
      </main>

      {toast && (
        <div className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-80 z-50 px-4 py-3 rounded-xl bg-emerald-600 text-white text-sm font-semibold shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
