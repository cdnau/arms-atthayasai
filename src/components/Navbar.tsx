import { usePhoneLayout } from '../usePhoneLayout';
import React from 'react';
import { BarChart3, BellRing, Grid2x2, ChefHat, Receipt, Sun, Moon, LogOut } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

export type StaffTab = 'dashboard' | 'approvals' | 'tables' | 'kitchen' | 'billing';
interface NavbarProps {
  activeTab: StaffTab;
  onSelectTab: (tab: StaffTab) => void;
  staffName: string;
  badges: { approvals: number; tables: number; kitchen: number; billing: number };
  darkMode: boolean;
  onToggleDark: () => void;
  onLogout: () => void;
}

export const staffTabs = [
  { id: 'dashboard' as const, label: 'ภาพรวม', icon: BarChart3 },
  { id: 'approvals' as const, label: 'รอยืนยัน', icon: BellRing },
  { id: 'tables' as const, label: 'ผังโต๊ะ', icon: Grid2x2 },
  { id: 'kitchen' as const, label: 'คิวครัว', icon: ChefHat },
  { id: 'billing' as const, label: 'เช็กบิล', icon: Receipt },
];

export const Navbar: React.FC<NavbarProps> = ({ activeTab, onSelectTab, staffName, badges, darkMode, onToggleDark, onLogout }) => {
  const phone = usePhoneLayout();
  if (phone) return (
    <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-obsidian-700 bg-white/95 dark:bg-obsidian-900/95 backdrop-blur">
      {/* [TAG: TOP_BAR] แถบบนแสดงโลโก้ร้าน ชื่อผู้ดูแลที่ล็อกอิน และปุ่มสลับธีม/ออกจากระบบ */}
      <div className="max-w-6xl mx-auto px-3 sm:px-5 h-16 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <BrandLogo className="!w-9 !h-9" />
          <div>
            <div className="font-bold text-sm sm:text-base">
              ร้านอัธยาศัย <span className="text-brand-500">ARMS</span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-zinc-400">ผู้ดูแล: {staffName}</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleDark}
            title="สลับโหมดมืด/สว่าง"
            className="w-9 h-9 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-100 dark:bg-obsidian-800 flex items-center justify-center"
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
          </button>
          <button
            type="button"
            onClick={onLogout}
            title="ออกจากระบบ"
            className="px-3 h-9 rounded-lg border border-slate-200 dark:border-obsidian-700 bg-slate-100 dark:bg-obsidian-800 text-xs font-semibold flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">ออก</span>
          </button>
        </div>
      </div>

      {/* [TAG: STAFF_TABS] แถบสลับหน้าจอหลัก 5 หน้า */}
      <nav aria-label="เมนูพนักงาน" className="border-t border-slate-200 dark:border-obsidian-700 bg-white dark:bg-obsidian-900">
        <div className="max-w-6xl mx-auto px-2 sm:px-5 flex items-center gap-1 overflow-x-auto no-scrollbar">
          {/* [TAG: STANDOUT_DASHBOARD_BTN] ปุ่มภาพรวมสีเขียวเด่นพร้อมพื้นหลังและกรอบ */}
          <button
            type="button"
            onClick={() => onSelectTab('dashboard')}
            className={`px-3.5 py-1.5 my-1.5 rounded-xl text-xs sm:text-sm font-bold border transition-all flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'dashboard'
                ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/40'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>ภาพรวม</span>
          </button>

          {[
            { id: 'approvals' as const, label: 'รอยืนยัน', icon: BellRing, count: badges.approvals },
            { id: 'tables' as const, label: 'ผังโต๊ะ', icon: Grid2x2, count: badges.tables },
            { id: 'kitchen' as const, label: 'คิวครัว', icon: ChefHat, count: badges.kitchen },
            { id: 'billing' as const, label: 'เช็กบิล', icon: Receipt, count: badges.billing },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`px-3 sm:px-4 py-3 text-xs sm:text-sm font-semibold border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  active
                    ? 'border-brand-500 text-brand-500'
                    : 'border-transparent text-slate-500 dark:text-zinc-400'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
                <span className="px-1.5 py-0.5 text-[11px] rounded-full bg-slate-200 dark:bg-obsidian-700 font-bold tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </header>
  );
  return (
  <header className="staff-sidebar">
    <a href={window.location.pathname} className="sidebar-brand" aria-label="ร้านอัธยาศัย หน้าหลัก"><BrandLogo /></a>
    <div className="sidebar-caption">จัดการร้านอัธยาศัย</div>
    <nav aria-label="เมนูพนักงาน" className="staff-nav">
      {staffTabs.map(({ id, label, icon: Icon }) => {
        const count = id === 'dashboard' ? undefined : badges[id];
        return (
          <button key={id} type="button" aria-current={activeTab === id ? 'page' : undefined}
            className={id === 'dashboard'
              ? `px-3.5 py-1.5 my-1.5 rounded-[12px] text-[12px] sm:text-[14px] font-bold border transition-colors flex items-center gap-1.5 whitespace-nowrap ${activeTab === 'dashboard'
                ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/40'}`
              : `staff-nav-item ${activeTab === id ? 'is-active' : ''}`} onClick={() => onSelectTab(id)}>
            <Icon size={id === 'dashboard' ? 16 : 20} strokeWidth={1.75} /><span>{label}</span>
            {count !== undefined && count > 0 && <span className="nav-count tabular-nums">{count}</span>}
          </button>
        );
      })}
    </nav>
    <div className="sidebar-account">
      <div className="staff-identity"><span>พนักงาน</span><span title={staffName}>{staffName}</span></div>
      <div className="sidebar-controls">
        <button type="button" onClick={onToggleDark} aria-label="สลับโหมดมืด/สว่าง" title="สลับโหมดมืด/สว่าง" className="icon-button">
          {darkMode ? <Sun size={19} /> : <Moon size={19} />}
        </button>
        <button type="button" onClick={onLogout} className="logout-button"><LogOut size={18} /><span>ออกจากระบบ</span></button>
      </div>
    </div>
  </header>
);
};
