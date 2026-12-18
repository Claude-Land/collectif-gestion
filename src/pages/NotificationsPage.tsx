import { useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  AtSign,
  Bell,
  CalendarDays,
  CheckCheck,
  CheckSquare,
  Megaphone,
  MessageCircle,
  MessageSquare,
  MailOpen,
} from 'lucide-react';
import { apiGet, apiPost, errorMessage } from '../lib/api';
import { formatDateTime, relativeTime } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { Button, EmptyState, ErrorState, LoadingBlock, PageHeader, Tabs } from '../components/ui';
import '../styles-comms.css';

type NotificationItem = {
  id: number;
  type: string;
  title: string;
  body: string;
  link: string;
  isRead: boolean;
  createdAt: string;
};

type NotificationsResponse = {
  notifications: NotificationItem[];
  unreadCount: number;
};

function iconForType(type: string): ReactNode {
  switch (type) {
    case 'announcement':
      return <Megaphone size={18} />;
    case 'mention':
      return <AtSign size={18} />;
    case 'message':
      return <MessageSquare size={18} />;
    case 'task_assigned':
    case 'task_updated':
    case 'task_unassigned':
      return <CheckSquare size={18} />;
    case 'comment':
      return <MessageCircle size={18} />;
    case 'event_team':
    case 'event_manager':
    case 'reservation':
      return <CalendarDays size={18} />;
    default:
      return <Bell size={18} />;
  }
}

function toneForType(type: string): string {
  switch (type) {
    case 'announcement':
      return 'amber';
    case 'mention':
      return 'purple';
    case 'message':
      return 'blue';
    case 'task_assigned':
    case 'task_updated':
    case 'task_unassigned':
      return 'green';
    case 'comment':
      return 'teal';
    case 'event_team':
    case 'event_manager':
    case 'reservation':
      return 'amber';
    default:
      return 'neutral';
  }
}

export default function NotificationsPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const query = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiGet<NotificationsResponse>('/api/notifications'),
    refetchInterval: 30000,
  });

  const notifications = query.data?.notifications ?? [];
  const unreadCount = query.data?.unreadCount ?? 0;
  const filtered = useMemo(
    () => (filter === 'unread' ? notifications.filter((n) => !n.isRead) : notifications),
    [notifications, filter],
  );

  const refreshSummaries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
      queryClient.invalidateQueries({ queryKey: ['notifications-summary'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    ]);
  };

  const openNotification = async (n: NotificationItem) => {
    if (busyId !== null) return;
    const hasLink = typeof n.link === 'string' && n.link.startsWith('/');
    if (!n.isRead) {
      setBusyId(n.id);
      try {
        await apiPost(`/api/notifications/${n.id}/read`);
        await refreshSummaries();
      } catch (error) {
        toast.error(errorMessage(error));
        setBusyId(null);
        return;
      }
      setBusyId(null);
    }
    if (hasLink) navigate(n.link);
  };

  const markAllRead = async () => {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      await apiPost('/api/notifications/read-all');
      await refreshSummaries();
      toast.success('Toutes les notifications sont marquées comme lues.');
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <div className="page comms-page">
      <PageHeader
        title="Notifications"
        subtitle="Retrouvez ici les attributions, mentions, commentaires et annonces qui vous concernent."
        actions={
          <Button
            variant="secondary"
            icon={<CheckCheck size={16} />}
            loading={markingAll}
            disabled={unreadCount === 0}
            onClick={() => void markAllRead()}
          >
            Tout marquer comme lu
          </Button>
        }
      />

      <div className="comms-notif-layout">
        <Tabs
          active={filter}
          onChange={(key) => setFilter(key as 'all' | 'unread')}
          tabs={[
            { key: 'all', label: 'Toutes', count: notifications.length },
            { key: 'unread', label: 'Non lues', count: unreadCount },
          ]}
        />

        {query.isLoading && (
          <div className="card">
            <LoadingBlock label="Chargement des notifications…" />
          </div>
        )}
        {query.isError && (
          <div className="card">
            <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
          </div>
        )}
        {query.isSuccess && filtered.length === 0 && (
          <div className="card">
            {filter === 'unread' ? (
              <EmptyState
                icon={<CheckCheck size={22} />}
                title="Vous êtes à jour"
                description="Aucune notification non lue. Les nouvelles activités apparaîtront ici."
                action={
                  notifications.length > 0 ? (
                    <Button variant="secondary" size="sm" icon={<MailOpen size={14} />} onClick={() => setFilter('all')}>
                      Voir toutes les notifications
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <EmptyState
                icon={<Bell size={22} />}
                title="Aucune notification"
                description="Vous serez prévenu ici lorsqu’une tâche vous est attribuée, qu’on vous mentionne ou qu’une annonce est publiée."
              />
            )}
          </div>
        )}

        {query.isSuccess && filtered.length > 0 && (
          <div className="card comms-notif-list">
            {filtered.map((n) => (
              <button
                key={n.id}
                type="button"
                className={`comms-notif-item ${n.isRead ? 'read' : 'unread'} ${busyId === n.id ? 'busy' : ''}`}
                onClick={() => void openNotification(n)}
                disabled={busyId === n.id}
                aria-label={`${n.title}${n.isRead ? '' : ' — non lue'}`}
              >
                <span className={`comms-notif-icon tone-${toneForType(n.type)}`} aria-hidden="true">
                  {iconForType(n.type)}
                </span>
                <span className="comms-notif-content">
                  <span className="comms-notif-top">
                    <span className="comms-notif-title">{n.title}</span>
                    <span className="comms-notif-time" title={formatDateTime(n.createdAt)}>
                      {relativeTime(n.createdAt)}
                    </span>
                  </span>
                  {n.body && <span className="comms-notif-body">{n.body}</span>}
                  <span className="comms-notif-foot">
                    <span className="comms-notif-date">{formatDateTime(n.createdAt)}</span>
                    {n.link && n.link.startsWith('/') && <span className="comms-notif-link">Ouvrir →</span>}
                  </span>
                </span>
                {!n.isRead && <span className="comms-notif-dot" aria-label="Non lue" />}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
