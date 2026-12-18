import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Flag,
  AlertTriangle,
  Bell,
  CalendarDays,
  CheckCircle2,
  Clock,
  MapPin,
  Megaphone,
  Plus,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet, apiPatch, errorMessage } from '../lib/api';
import { useToast } from '../context/ToastContext';
import { dueMeta, formatEventPeriod, formatTime, relativeTime } from '../lib/format';
import { truncateMention } from '../lib/mentions';
import {
  Avatar,
  AvatarStack,
  Badge,
  Card,
  EmptyState,
  Eye,
  ErrorState,
  LoadingBlock,
  ProgressBar,
  SectionTitle,
} from '../components/ui';
import { EVENT_STATUSES, labelFor } from '../../shared/permissions';

type TaskLite = {
  id: number;
  title: string;
  priority: string;
  dueDate: string | null;
  eventId: number | null;
  eventName: string | null;
  statusId: number;
  statusName: string;
  statusColor: string;
  statusIsDone: boolean;
  subtaskCount: number;
  doneSubtaskCount: number;
  assignees: { id: number; firstName: string; lastName: string }[];
};

type TaskLinkProps = {
  task: TaskLite;
  showEvent?: boolean;
  showAssignees?: boolean;
  overdue?: boolean;
};

function TaskRow({ task, showEvent = true, showAssignees = false, overdue = false, onDone }: TaskLinkProps & { onDone?: (task: any) => void }) {
  const due = dueMeta(task.dueDate);
  return (
    <div className="dash-task">
      {onDone ? (
        <button
          type="button"
          className={`nx-check ${overdue ? 'nx-check-late' : ''}`}
          onClick={() => onDone(task)}
          aria-label={`Marquer « ${task.title} » comme terminée`}
          title="Terminer"
        >
          <Check size={14} strokeWidth={3} />
        </button>
      ) : (
        <span className={`dash-task-check ${overdue ? 'dash-task-check-late' : ''}`}>
          <AlertTriangle size={15} />
        </span>
      )}
      <Link to={`/taches?task=${task.id}`} className="dash-task-main">
        <span className="dash-task-title">
          {(task.priority === 'urgent' || task.priority === 'high') && (
            <Flag size={13} className={`tl-flag tl-flag-${task.priority}`} aria-label={task.priority === 'urgent' ? 'Urgente' : 'Haute'} />
          )}
          {task.title}
        </span>
        <span className="dash-task-meta">
          {showEvent && task.eventName && <span className="dash-task-event">{task.eventName}</span>}
          {task.subtaskCount > 0 && (
            <span className="muted small">
              {task.doneSubtaskCount}/{task.subtaskCount}
            </span>
          )}
        </span>
      </Link>
      <div className="dash-task-side">
        {task.dueDate && <span className={`tl-due ${overdue || due.overdue ? 'tl-late' : due.tone === 'today' || due.tone === 'soon' ? 'tl-soon' : ''}`}>{shortDay(task.dueDate)}</span>}
        {showAssignees && <AvatarStack users={task.assignees} max={3} size="xs" />}
      </div>
    </div>
  );
}

const statusTone = (status: string): 'neutral' | 'green' | 'blue' | 'amber' | 'red' => {
  switch (status) {
    case 'planned':
      return 'blue';
    case 'ongoing':
      return 'amber';
    case 'completed':
      return 'green';
    case 'cancelled':
      return 'red';
    default:
      return 'neutral';
  }
};

/** « Aujourd’hui », « Demain » ou « 23 déc. ». */
function shortDay(iso: string): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(new Date())) / 86400000);
  if (diff === 0) return 'Aujourd’hui';
  if (diff === 1) return 'Demain';
  if (diff === -1) return 'Hier';
  return d.toLocaleDateString('fr-CH', { day: 'numeric', month: 'short' });
}

/** Compte à rebours jusqu’au début de l’événement, en jours calendaires. */
function countdown(startAt: string, endAt: string): { value: string; unit: string; aria: string } {
  const now = new Date();
  const start = new Date(startAt);
  if (now >= start && now <= new Date(endAt)) return { value: 'Live', unit: 'en cours', aria: 'en cours' };
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(start) - day(now)) / 86400000);
  if (days <= 0)
    return {
      value: formatTime(startAt),
      unit: 'ce soir',
      aria: `ce soir à ${formatTime(startAt)}`,
    };
  if (days === 1) return { value: '1', unit: 'jour', aria: 'demain' };
  return { value: String(days), unit: 'jours', aria: `dans ${days} jours` };
}

export default function DashboardPage() {
  const { user, can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const statusesQuery = useQuery({
    queryKey: ['task-statuses'],
    queryFn: () => apiGet<{ statuses: any[] }>('/api/task-statuses'),
  });
  const dashboardQuery = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => apiGet<any>('/api/dashboard'),
    refetchInterval: 60000,
  });

  if (dashboardQuery.isLoading) return <LoadingBlock label="Préparation de votre tableau de bord…" />;
  if (dashboardQuery.isError) {
    return <ErrorState message={(dashboardQuery.error as Error).message} onRetry={() => void dashboardQuery.refetch()} />;
  }
  const data = dashboardQuery.data;
  const cards = data.cards;

  const stats = [
    {
      label: 'À faire pour moi',
      value: cards.myTasks,
      href: '/taches?mine=1',
      alert: false,
    },
    {
      label: 'En retard',
      value: cards.overdueTasks,
      href: '/taches?overdue=1',
      alert: cards.overdueTasks > 0,
    },
    {
      label: 'Ouvertes',
      value: cards.openTasks,
      href: '/taches',
      alert: false,
    },
    {
      label: 'À venir',
      value: cards.upcomingEvents,
      href: '/evenements',
      alert: false,
    },
  ];
  const finishTask = async (task: any) => {
    const done = statusesQuery.data?.statuses.find((s: any) => s.isDone);
    if (!done) return;
    try {
      await apiPatch(`/api/tasks/${task.id}`, { statusId: done.id });
      toast.success('Tâche terminée.');
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  const hour = new Date().getHours();
  const hello = hour >= 18 || hour < 5 ? 'Bonsoir' : 'Bonjour';
  const next = data.upcomingEvents[0] as any | undefined;
  const others = data.upcomingEvents.slice(1);
  const team = (data.team ?? []) as {
    id: number;
    firstName: string;
    lastName: string;
    title: string;
    openTasks: number;
  }[];

  return (
    <>
      <header className="nx-hello">
        <h1>
          {hello} {user?.firstName}
        </h1>
        <div className="page-actions">
          <Link to="/taches?new=1" className="btn btn-secondary">
            <Plus size={16} /> Tâche
          </Link>
          <Link to="/evenements?new=1" className="btn btn-primary">
            <Plus size={16} /> Événement
          </Link>
        </div>
      </header>

      {next ? (
        <section className="nx-next" aria-label="Prochain événement">
          <Link to={`/evenements/${next.id}`} className="nx-next-dial" aria-label={`${next.name}, ${countdown(next.startAt, next.endAt).aria}`}>
            <Eye size={150} tone={next.status === 'draft' ? 'bleu' : 'or'}>
              {countdown(next.startAt, next.endAt).value}
            </Eye>
          </Link>
          <div className="nx-next-main">
            <span className="nx-next-kicker">
              Prochain événement · <b>{countdown(next.startAt, next.endAt).aria}</b>
            </span>
            <Link to={`/evenements/${next.id}`} className="nx-next-name">
              {next.name}
            </Link>
            <div className="nx-next-meta">
              <span>
                <CalendarDays size={15} /> {formatEventPeriod(next.startAt, next.endAt)}
              </span>
              {(next.venueName || next.location) && (
                <span>
                  <MapPin size={15} /> {[next.venueName, next.location].filter(Boolean).join(' · ')}
                </span>
              )}
            </div>
            {next.lineup?.length > 0 && (
              <ul className="nx-lineup" aria-label="Line-up">
                {next.lineup.map((a: any) => (
                  <li key={a.id} className={a.status === 'confirme' ? '' : 'nx-pending'}>
                    {a.setStart && <small>{formatTime(a.setStart)}</small>}
                    {a.name}
                    {a.status !== 'confirme' && <span className="sr-only"> (à confirmer)</span>}
                  </li>
                ))}
              </ul>
            )}
            <div className="nx-next-progress">
              <ProgressBar value={next.progress} label="Préparation" />
              <span>
                {next.doneCount}/{next.taskCount} tâches
              </span>
            </div>
          </div>
        </section>
      ) : (
        <Card className="mb-16">
          <EmptyState
            art="platine"
            title="Aucun événement à venir"
            action={
              <Link to="/evenements?new=1" className="btn btn-primary btn-sm">
                Créer un événement
              </Link>
            }
          />
        </Card>
      )}

      <div className="nx-stats">
        {stats.map((stat) => (
          <Link key={stat.label} to={stat.href} className={`nx-stat ${stat.alert ? 'nx-stat-alert' : ''}`}>
            <strong>{stat.value}</strong>
            <span>{stat.label}</span>
          </Link>
        ))}
      </div>

      <div className="grid grid-main-side">
        <div className="stack">
          {can('tasks.view') && (
            <section>
              <SectionTitle
                title="Mes tâches"
                action={
                  <Link to="/taches?mine=1" className="link-btn small">
                    Voir mes tâches
                  </Link>
                }
              />
              <Card>
                {data.myTasks.length === 0 ? (
                  <EmptyState compact icon={<CheckCircle2 size={22} />} title="Aucune tâche ouverte ne vous est assignée" />
                ) : (
                  <div className="dash-task-list">
                    {data.myTasks.map((task: TaskLite) => (
                      <TaskRow key={task.id} task={task} showAssignees={false} onDone={finishTask} />
                    ))}
                  </div>
                )}
              </Card>
            </section>
          )}

          {can('tasks.view') && (
            <section>
              <SectionTitle
                title="Tâches en retard"
                action={
                  <Link to="/taches?overdue=1" className="link-btn small">
                    Voir les retards
                  </Link>
                }
              />
              <Card>
                {data.overdueTasks.length === 0 ? (
                  <EmptyState compact icon={<CheckCircle2 size={22} />} title="Aucune tâche en retard" />
                ) : (
                  <div className="dash-task-list">
                    {data.overdueTasks.map((task: TaskLite) => (
                      <TaskRow key={task.id} task={task} overdue showAssignees onDone={finishTask} />
                    ))}
                  </div>
                )}
              </Card>
            </section>
          )}
          {others.length > 0 && (
            <section>
              <SectionTitle
                title="Ensuite"
                action={
                  can('events.view') ? (
                    <Link to="/evenements" className="link-btn small">
                      Tous les événements
                    </Link>
                  ) : undefined
                }
              />
              {others.length === 0 ? (
                <Card>
                  <EmptyState
                    icon={<CalendarDays size={22} />}
                    title="Rien d’autre de prévu pour l’instant"
                    action={
                      can('events.create') ? (
                        <Link to="/idees" className="btn btn-secondary btn-sm">
                          Boîte à idées
                        </Link>
                      ) : undefined
                    }
                  />
                </Card>
              ) : (
                <div className="dash-events">
                  {others.map((event: any) => {
                    const start = new Date(event.startAt);
                    const month = start.toLocaleDateString('fr-CH', { month: 'short' }).replace('.', '');
                    return (
                      <Card key={event.id} className="dash-event">
                        <Link to={`/evenements/${event.id}`} className="nx-date" aria-label={`${event.name}, ${start.getDate()} ${month}`}>
                          <Eye size={60} tone={event.status === 'draft' ? 'bleu' : 'or'}>
                            {start.getDate()}
                          </Eye>
                          <span>{month}</span>
                        </Link>
                        <div className="dash-event-body">
                          <div className="dash-event-head">
                            <div>
                              <Link to={`/evenements/${event.id}`} className="dash-event-title">
                                {event.name}
                              </Link>
                              <div className="dash-event-meta">
                                <span>
                                  <CalendarDays size={13} /> {formatEventPeriod(event.startAt, event.endAt)}
                                </span>
                                {(event.venueName || event.location) && (
                                  <span>
                                    <MapPin size={13} /> {event.venueName || event.location}
                                  </span>
                                )}
                              </div>
                            </div>
                            <Badge tone={statusTone(event.status)} dot>
                              {labelFor(EVENT_STATUSES, event.status)}
                            </Badge>
                          </div>
                          <div className="ev-foot">
                            <ProgressBar value={event.progress} color={event.progress === 100 ? '#8fd6a8' : undefined} label="Préparation" />
                            <span className="ev-count">
                              {event.doneCount}/{event.taskCount}
                            </span>
                            {event.manager && (
                              <span title={`Responsable : ${event.manager.firstName}`}>
                                <Avatar firstName={event.manager.firstName} lastName={event.manager.lastName} id={event.manager.id} size="xs" />
                              </span>
                            )}
                            <span className="ev-team" title="Équipe">
                              <Users size={13} /> {event.teamCount}
                            </span>
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>

        <div className="stack">
          <Card>
            <div className="card-head">
              <h2 className="row" style={{ gap: 7 }}>
                <Users size={15} /> L’équipe
              </h2>
              <Link to="/membres" className="link-btn small">
                Tout le monde
              </Link>
            </div>
            <div className="card-body">
              <div className="nx-crew">
                {team.map((m) => (
                  <Link key={m.id} to={`/profil/${m.id}`}>
                    <Avatar firstName={m.firstName} lastName={m.lastName} id={m.id} size="sm" />
                    <span>
                      <strong>
                        {m.firstName} {m.lastName}
                      </strong>
                      <small>{m.title || 'Membre'}</small>
                    </span>
                    <span className={`nx-load ${m.openTasks === 0 ? 'nx-load-free' : ''}`}>
                      {m.openTasks === 0 ? 'Disponible' : `${m.openTasks} tâche${m.openTasks > 1 ? 's' : ''}`}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          </Card>
          {data.notifications.some((n: any) => !n.isRead) && (
            <Card>
              <div className="card-head">
                <h2 className="row" style={{ gap: 7 }}>
                  <Bell size={16} /> Non lu
                </h2>
                <Link to="/notifications" className="link-btn small">
                  Tout voir
                </Link>
              </div>
              {data.notifications.length === 0 ? (
                <EmptyState compact icon={<Bell size={20} />} title="Aucune notification" />
              ) : (
                <div className="dash-notifs">
                  {data.notifications.map((n: any) => (
                    <Link key={n.id} to={n.link || '/notifications'} className={`dash-notif ${n.isRead ? '' : 'dash-notif-unread'}`}>
                      <span className="dash-notif-dot" />
                      <span className="dash-notif-body">
                        <strong>{n.title}</strong>
                        {n.body && <span>{truncateMention(n.body, 90)}</span>}
                        <em>{relativeTime(n.createdAt)}</em>
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </Card>
          )}

          {can('tasks.view') && data.upcomingDeadlines.length > 0 && (
            <Card>
              <div className="card-head">
                <h2 className="row" style={{ gap: 7 }}>
                  <Clock size={16} /> Cette semaine
                </h2>
              </div>
              {data.upcomingDeadlines.length === 0 ? (
                <EmptyState compact icon={<Clock size={20} />} title="Aucune échéance dans les 7 jours" />
              ) : (
                <div className="dash-deadlines">
                  {data.upcomingDeadlines.map((task: TaskLite) => {
                    const due = dueMeta(task.dueDate);
                    return (
                      <Link key={task.id} to={`/taches?task=${task.id}`} className="dash-deadline">
                        <span className={`dash-deadline-date due-${due.tone}`}>
                          <strong>{task.dueDate ? new Date(task.dueDate).getDate() : '—'}</strong>
                          <small>
                            {task.dueDate
                              ? new Date(task.dueDate)
                                  .toLocaleDateString('fr-CH', {
                                    month: 'short',
                                  })
                                  .replace('.', '')
                              : ''}
                          </small>
                        </span>
                        <span className="dash-deadline-body">
                          <strong>{task.title}</strong>
                          <span className="muted small">
                            {due.label}
                            {task.eventName ? ` · ${task.eventName}` : ''}
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </Card>
          )}

          {can('announcements.view') && data.announcements.length > 0 && (
            <Card>
              <div className="card-head">
                <h2 className="row" style={{ gap: 7 }}>
                  <Megaphone size={16} /> Annonces
                </h2>
                <Link to="/annonces" className="link-btn small">
                  Toutes
                </Link>
              </div>
              {data.announcements.length === 0 ? (
                <EmptyState compact icon={<Megaphone size={20} />} title="Aucune annonce publiée" />
              ) : (
                <div className="dash-announcements">
                  {data.announcements.map((a: any) => (
                    <Link key={a.id} to="/annonces" className="dash-announcement">
                      <div className="row-wrap" style={{ marginBottom: 4 }}>
                        {a.pinned && <Badge tone="amber">Épinglée</Badge>}
                        <span className="small muted">
                          {a.author ? `${a.author.firstName} ${a.author.lastName}` : 'Collectif'} · {relativeTime(a.createdAt)}
                        </span>
                      </div>
                      <strong>{a.title}</strong>
                      <p>{truncateMention(a.body, 130)}</p>
                    </Link>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
