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

export const Navbar: React.FC<NavbarProps> = ({ activeTab, onSelectTab, staffName, badges, darkMode, onToggleDark, onLogout }) => (
  <header className="staff-sidebar">
    <a href={window.location.pathname} className="sidebar-brand" aria-label="ร้านอัธยาศัย หน้าหลัก"><BrandLogo /></a>
    <div className="sidebar-caption">จัดการร้านอัธยาศัย</div>
    <nav aria-label="เมนูพนักงาน" className="staff-nav">
      {staffTabs.map(({ id, label, icon: Icon }) => {
        const count = id === 'dashboard' ? undefined : badges[id];
        return (
          <button key={id} type="button" aria-current={activeTab === id ? 'page' : undefined}
            className={`staff-nav-item ${activeTab === id ? 'is-active' : ''}`} onClick={() => onSelectTab(id)}>
            <Icon size={20} strokeWidth={1.75} /><span>{label}</span>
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
