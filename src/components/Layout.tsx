import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  Boxes,
  CalendarDays,
  CalendarRange,
  Contact,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  Megaphone,
  Menu,
  SquareCheckBig,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet } from '../lib/api';
import { Avatar } from './ui';
import markUrl from '../assets/logo-mark-200.webp';
import wordmarkUrl from '../assets/wordmark.webp';

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  badge?: 'messages';
  end?: boolean;
};

const HOME: NavItem = { to: '/', label: 'Accueil', icon: LayoutDashboard, end: true };
const EVENTS: NavItem = { to: '/evenements', label: 'Événements', icon: CalendarRange };
const TASKS: NavItem = { to: '/taches', label: 'Tâches', icon: SquareCheckBig };
const CALENDAR: NavItem = { to: '/calendrier', label: 'Calendrier', icon: CalendarDays };

/** Trois blocs : le travail, la base du collectif, les échanges. */
const NAV: NavItem[][] = [
  [HOME, EVENTS, TASKS, CALENDAR, { to: '/idees', label: 'Idées', icon: Lightbulb }],
  [
    { to: '/reseau', label: 'Réseau', icon: Contact },
    { to: '/membres', label: 'Équipe', icon: Users },
    { to: '/finances', label: 'Finances', icon: Wallet },
    { to: '/ressources', label: 'Documents', icon: Boxes },
  ],
  [{ to: '/annonces', label: 'Annonces', icon: Megaphone }],
];

const TABS: NavItem[] = [HOME, EVENTS, TASKS, CALENDAR];

export function Layout() {
  const { user, logout } = useAuth();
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

  const Bell_ = (
    <Link to="/notifications" className="nx-bell" aria-label="Notifications">
      <Bell size={18} />
      {counts.unreadNotifications > 0 && <span>{counts.unreadNotifications > 99 ? '99+' : counts.unreadNotifications}</span>}
    </Link>
  );
  const brand = (
    <Link to="/" className="nx-brand" aria-label="NØCTRA, accueil">
      <img src={markUrl} alt="" className="nx-brand-mark" />
      <img src={wordmarkUrl} alt="NØCTRA" className="nx-brand-word" />
    </Link>
  );

  return (
    <div className="app-shell">
      {sidebarOpen && <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} />}
      <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="nx-side-head">
          {brand}
          {Bell_}
        </div>
        <nav className="sidebar-nav" aria-label="Navigation principale">
          {NAV.map((group, gi) => (
            <div className="nx-nav-group" key={gi}>
              {group.map((item) => {
                const Icon = item.icon;
                const badge = item.badge === 'messages' ? counts.unreadMessages : 0;
                return (
                  <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-item ${isActive ? 'nav-item-active' : ''}`}>
                    <Icon size={17} />
                    <span>{item.label}</span>
                    {badge > 0 && <span className="nav-badge">{badge > 99 ? '99+' : badge}</span>}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="nx-side-foot">
          <Link to="/profil" className="nx-me">
            <Avatar firstName={user?.firstName} lastName={user?.lastName} id={user?.id} size="sm" />
            <span>
              <strong>{user?.firstName}</strong>
              <small>{user?.title || 'Membre'}</small>
            </span>
          </Link>
          <button type="button" className="icon-btn" onClick={() => void logout()} aria-label="Se déconnecter" title="Se déconnecter">
            <LogOut size={16} />
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="nx-mobile-bar">
          {brand}
          {Bell_}
        </header>
        <main className="page">
          {user?.mustChangePassword && (
            <div className="info-banner" style={{ marginBottom: 14 }}>
              <span>Ton mot de passe est provisoire.</span>
              <Link to="/profil">Choisis le tien</Link>
            </div>
          )}
          <Outlet />
        </main>
      </div>

      <nav className="nx-tabbar" aria-label="Navigation rapide">
        {TABS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => (isActive ? 'active' : '')}>
              <Icon size={20} />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
        <button type="button" onClick={() => setSidebarOpen(true)} className={sidebarOpen ? 'active' : ''}>
          <Menu size={20} />
          <span>Plus</span>
        </button>
      </nav>
    </div>
  );
}
