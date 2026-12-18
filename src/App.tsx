import { lazy, Suspense } from 'react';
import type { ReactNode } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { Layout } from './components/Layout';
import { Card, EmptyState, Spinner } from './components/ui';
// Chargement différé de chaque page : le bundle initial reste léger et chaque module
// (finances, ressources, événements…) n'est téléchargé que lorsqu'il est visité.
const LoginPage = lazy(() => import('./pages/LoginPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const EventsPage = lazy(() => import('./pages/EventsPage'));
const EventDetailPage = lazy(() => import('./pages/EventDetailPage'));
const TasksPage = lazy(() => import('./pages/TasksPage'));
const FinancePage = lazy(() => import('./pages/FinancePage'));
const ResourcesPage = lazy(() => import('./pages/ResourcesPage'));
const CalendarPage = lazy(() => import('./pages/CalendarPage'));
const MembersPage = lazy(() => import('./pages/MembersPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const MessagesPage = lazy(() => import('./pages/MessagesPage'));
const AnnouncementsPage = lazy(() => import('./pages/AnnouncementsPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const ActivityPage = lazy(() => import('./pages/ActivityPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

function FullScreenLoader() {
  return (
    <div className="app-loading">
      <Spinner size={28} />
      <p>Chargement de votre espace…</p>
    </div>
  );
}

function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullScreenLoader />;
  if (!user) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  return <Outlet />;
}

function AccessDenied() {
  const { can } = useAuth();
  return (
    <Card>
      <EmptyState
        icon={<ShieldAlert size={26} />}
        title="Accès refusé"
        description="Votre rôle ne vous autorise pas à consulter cette page. Si vous pensez qu’il s’agit d’une erreur, rapprochez-vous d’un administrateur du collectif."
        action={
          can('dashboard.view') ? (
            <Link to="/" className="btn btn-primary btn-md">
              Retour au tableau de bord
            </Link>
          ) : undefined
        }
      />
    </Card>
  );
}

function RequirePerm({
  permission,
  anyOf,
  children,
}: {
  permission?: string;
  anyOf?: string[];
  children: ReactNode;
}) {
  const { can } = useAuth();
  const allowed = permission ? can(permission) : anyOf ? anyOf.some((p) => can(p)) : true;
  if (!allowed) return <AccessDenied />;
  return <>{children}</>;
}

function LoginRoute() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullScreenLoader />;
  if (user) {
    const state = location.state as { from?: string } | null;
    const target = state?.from && state.from.startsWith('/') && !state.from.startsWith('/login') ? state.from : '/';
    return <Navigate to={target} replace />;
  }
  return <LoginPage />;
}

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <Suspense fallback={<FullScreenLoader />}>
        <Routes>
          <Route path="/login" element={<LoginRoute />} />
          <Route element={<RequireAuth />}>
            <Route element={<Layout />}>
              <Route
                index
                element={
                  <RequirePerm permission="dashboard.view">
                    <DashboardPage />
                  </RequirePerm>
                }
              />
              <Route
                path="calendrier"
                element={
                  <RequirePerm permission="events.view">
                    <CalendarPage />
                  </RequirePerm>
                }
              />
              <Route
                path="evenements"
                element={
                  <RequirePerm permission="events.view">
                    <EventsPage />
                  </RequirePerm>
                }
              />
              <Route
                path="evenements/:id"
                element={
                  <RequirePerm permission="events.view">
                    <EventDetailPage />
                  </RequirePerm>
                }
              />
              <Route
                path="taches"
                element={
                  <RequirePerm permission="tasks.view">
                    <TasksPage />
                  </RequirePerm>
                }
              />
              <Route
                path="finances"
                element={
                  <RequirePerm permission="finance.view">
                    <FinancePage />
                  </RequirePerm>
                }
              />
              <Route
                path="ressources"
                element={
                  <RequirePerm permission="resources.view">
                    <ResourcesPage />
                  </RequirePerm>
                }
              />
              <Route
                path="membres"
                element={
                  <RequirePerm anyOf={['members.view', 'members.manage', 'roles.view', 'roles.manage']}>
                    <MembersPage />
                  </RequirePerm>
                }
              />
              <Route path="profil" element={<ProfilePage />} />
              <Route path="profil/:id" element={<ProfilePage />} />
              <Route
                path="messagerie"
                element={
                  <RequirePerm permission="messages.use">
                    <MessagesPage />
                  </RequirePerm>
                }
              />
              <Route
                path="annonces"
                element={
                  <RequirePerm permission="announcements.view">
                    <AnnouncementsPage />
                  </RequirePerm>
                }
              />
              <Route path="notifications" element={<NotificationsPage />} />
              <Route
                path="journal"
                element={
                  <RequirePerm permission="audit.view">
                    <ActivityPage />
                  </RequirePerm>
                }
              />
              <Route
                path="parametres"
                element={
                  <RequirePerm permission="settings.manage">
                    <SettingsPage />
                  </RequirePerm>
                }
              />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Route>
        </Routes>
        </Suspense>
      </AuthProvider>
    </ToastProvider>
  );
}
