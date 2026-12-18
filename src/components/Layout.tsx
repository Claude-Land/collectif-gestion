import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  Boxes,
  CalendarDays,
  CalendarRange,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  ScrollText,
  Settings,
  Sparkles,
  SquareCheckBig,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet } from '../lib/api';
import { formatLongDate, roleSummary } from '../lib/format';
import { Avatar } from './ui';

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  permission?: string;
  anyPermissions?: string[];
  badge?: 'messages' | 'notifications';
  end?: boolean;
};

type NavGroup = { label: string; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Pilotage',
    items: [
      { to: '/', label: 'Tableau de bord', icon: LayoutDashboard, permission: 'dashboard.view', end: true },
      { to: '/calendrier', label: 'Calendrier', icon: CalendarDays, permission: 'events.view' },
    ],
  },
  {
    label: 'Organisation',
    items: [
      { to: '/evenements', label: 'Événements', icon: CalendarRange, permission: 'events.view' },
      { to: '/taches', label: 'Tâches', icon: SquareCheckBig, permission: 'tasks.view' },
      { to: '/finances', label: 'Finances', icon: Wallet, permission: 'finance.view' },
    ],
  },
  {
    label: 'Ressources',
    items: [
      { to: '/ressources', label: 'Ressources', icon: Boxes, permission: 'resources.view' },
      { to: '/membres', label: 'Membres & rôles', icon: Users, anyPermissions: ['members.view', 'roles.view'] },
    ],
  },
  {
    label: 'Communication',
    items: [
      { to: '/messagerie', label: 'Messagerie', icon: MessageSquare, permission: 'messages.use', badge: 'messages' },
      { to: '/annonces', label: 'Annonces', icon: Megaphone, permission: 'announcements.view' },
      { to: '/notifications', label: 'Notifications', icon: Bell, badge: 'notifications' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { to: '/journal', label: 'Journal d’activité', icon: ScrollText, permission: 'audit.view' },
      { to: '/parametres', label: 'Paramètres', icon: Settings, permission: 'settings.manage' },
    ],
  },
];

function titleForPath(pathname: string): string {
  if (pathname === '/') return 'Tableau de bord';
  if (pathname.startsWith('/evenements/')) return 'Événements';
  if (pathname.startsWith('/profil')) return 'Profil';
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      if (item.to !== '/' && pathname.startsWith(item.to)) return item.label;
    }
  }
  return 'Collectif';
}

export function Layout() {
  const { user, logout, can } = useAuth();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  const summaryQuery = useQuery({
    queryKey: ['notifications-summary'],
    queryFn: () => apiGet<{ unreadNotifications: number; unreadMessages: number }>('/api/notifications/summary'),
    refetchInterval: 15000,
  });
  const counts = summaryQuery.data ?? { unreadNotifications: 0, unreadMessages: 0 };

  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (item.permission && !can(item.permission)) return false;
      if (item.anyPermissions && !item.anyPermissions.some((p) => can(p))) return false;
      return true;
    }),
  })).filter((group) => group.items.length > 0);

  const badgeValue = (item: NavItem): number => {
    if (item.badge === 'messages') return counts.unreadMessages;
    if (item.badge === 'notifications') return counts.unreadNotifications;
    return 0;
  };

  return (
    <div className="app-shell">
      {sidebarOpen && <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} />}
      <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark">
            <Sparkles size={20} />
          </div>
          <div className="brand-text">
            <strong>Collectif</strong>
            <span>Espace de gestion</span>
          </div>
        </div>
        <nav className="sidebar-nav" aria-label="Navigation principale">
          {visibleGroups.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-label">{group.label}</div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const badge = badgeValue(item);
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => `nav-item ${isActive ? 'nav-item-active' : ''}`}
                  >
                    <Icon size={18} />
                    <span>{item.label}</span>
                    {badge > 0 && (
                      <span className={`nav-badge ${item.badge === 'notifications' ? 'nav-badge-red' : ''}`}>
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="user-card" style={{ padding: 0 }}>
            <Link to="/profil" className="user-card" style={{ flex: 1, padding: 6 }}>
              <Avatar firstName={user?.firstName} lastName={user?.lastName} id={user?.id} size="sm" />
              <div className="user-card-info">
                <strong>
                  {user?.firstName} {user?.lastName}
                </strong>
                <span>{roleSummary(user?.roles ?? [])}</span>
              </div>
            </Link>
            <button type="button" className="sidebar-logout" onClick={() => void logout()} aria-label="Se déconnecter" title="Se déconnecter">
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <button type="button" className="icon-btn menu-toggle" onClick={() => setSidebarOpen(true)} aria-label="Ouvrir le menu">
            <Menu size={20} />
          </button>
          <span className="topbar-title">{titleForPath(location.pathname)}</span>
          <div className="topbar-spacer" />
          <span className="topbar-date">{formatLongDate(new Date())}</span>
          <Link to="/notifications" className="topbar-bell" aria-label="Notifications">
            <Bell size={19} />
            {counts.unreadNotifications > 0 && (
              <span className="dot">{counts.unreadNotifications > 99 ? '99+' : counts.unreadNotifications}</span>
            )}
          </Link>
          <Link to="/profil" aria-label="Mon profil" style={{ display: 'inline-flex' }}>
            <Avatar firstName={user?.firstName} lastName={user?.lastName} id={user?.id} size="sm" />
          </Link>
        </header>
        <main className="page">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
