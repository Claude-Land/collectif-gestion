import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  Clock,
  ListTodo,
  MapPin,
  Megaphone,
  SquareCheckBig,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet } from '../lib/api';
import {
  dueMeta,
  formatCents,
  formatEventPeriod,
  formatTime,
  relativeTime,
  roleSummary,
} from '../lib/format';
import { truncateMention } from '../lib/mentions';
import {
  Avatar,
  AvatarStack,
  Badge,
  BadgeWithColor,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
  ProgressBar,
  SectionTitle,
} from '../components/ui';
import { EVENT_STATUSES, TASK_PRIORITIES, labelFor } from '../../shared/permissions';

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

function PriorityBadge({ priority }: { priority: string }) {
  const p = TASK_PRIORITIES.find((item) => item.value === priority);
  const tone = priority === 'urgent' ? 'red' : priority === 'high' ? 'amber' : priority === 'medium' ? 'blue' : 'neutral';
  return <Badge tone={tone}>{p?.label ?? priority}</Badge>;
}

function TaskRow({ task, showEvent = true, showAssignees = false, overdue = false }: TaskLinkProps) {
  const due = dueMeta(task.dueDate);
  return (
    <Link to={`/taches?task=${task.id}`} className="dash-task">
      <span className={`dash-task-check ${overdue ? 'dash-task-check-late' : ''}`}>
        {overdue ? <AlertTriangle size={15} /> : <SquareCheckBig size={15} />}
      </span>
      <div className="dash-task-main">
        <div className="dash-task-title">{task.title}</div>
        <div className="dash-task-meta">
          <PriorityBadge priority={task.priority} />
          <BadgeWithColor color={task.statusColor}>{task.statusName}</BadgeWithColor>
          {showEvent && task.eventName && (
            <span className="dash-task-event">
              <CalendarDays size={12} /> {task.eventName}
            </span>
          )}
          {task.subtaskCount > 0 && (
            <span className="muted small">
              {task.doneSubtaskCount}/{task.subtaskCount} sous-tâches
            </span>
          )}
        </div>
      </div>
      <div className="dash-task-side">
        {task.dueDate && (
          <span className={`due-pill due-${overdue ? 'overdue' : due.tone}`}>
            <Clock size={12} /> {overdue ? due.label : due.label}
          </span>
        )}
        {showAssignees && <AvatarStack users={task.assignees} max={3} size="xs" />}
      </div>
    </Link>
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

export default function DashboardPage() {
  const { user, can } = useAuth();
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
  const isExternal = !can('tasks.view_all') && can('tasks.view');

  const stats = [
    {
      label: 'Mes tâches ouvertes',
      value: cards.myTasks,
      icon: SquareCheckBig,
      tone: 'green',
      href: '/taches?mine=1',
      hint: cards.myTasks ? 'À traiter ou en cours' : 'Rien ne vous est assigné',
      hidden: !can('tasks.view'),
    },
    {
      label: 'Tâches en retard',
      value: cards.overdueTasks,
      icon: AlertTriangle,
      tone: cards.overdueTasks > 0 ? 'red' : 'green',
      href: '/taches?overdue=1',
      hint: cards.overdueTasks ? 'Échéance dépassée' : 'Aucun retard',
      hidden: !can('tasks.view'),
    },
    {
      label: 'Tâches en cours',
      value: cards.openTasks,
      icon: ListTodo,
      tone: 'blue',
      href: '/taches',
      hint: isExternal ? 'Vos tâches à réaliser' : 'Toutes les tâches ouvertes',
      hidden: !can('tasks.view'),
    },
    {
      label: 'Événements à venir',
      value: cards.upcomingEvents,
      icon: CalendarRange,
      tone: 'amber',
      href: '/evenements',
      hint: can('events.view_all') ? 'Tous les événements actifs' : 'Événements qui vous concernent',
      hidden: !can('events.view'),
    },
  ].filter((s) => !s.hidden);

  return (
    <>
      <PageHeader
        title={`Bonjour, ${user?.firstName} 👋`}
        subtitle={
          <>
            {roleSummary(user?.roles ?? [])} · Voici l’activité du collectif et les sujets qui comptent aujourd’hui.
          </>
        }
        actions={
          <>
            {can('tasks.create') && (
              <Link to="/taches?new=1" className="btn btn-secondary">
                <SquareCheckBig size={16} /> Nouvelle tâche
              </Link>
            )}
            {can('events.create') && (
              <Link to="/evenements?new=1" className="btn btn-primary">
                <CalendarDays size={16} /> Nouvel événement
              </Link>
            )}
          </>
        }
      />

      {stats.length > 0 && (
        <div className="dash-stats" style={{ gridTemplateColumns: `repeat(${Math.min(stats.length, 4)}, minmax(0, 1fr))` }}>
          {stats.map((stat) => {
            const Icon = stat.icon;
            return (
              <Link key={stat.label} to={stat.href} className={`dash-stat dash-stat-${stat.tone}`}>
                <div className="dash-stat-top">
                  <span className="dash-stat-icon">
                    <Icon size={19} />
                  </span>
                  <span className="dash-stat-value">{stat.value}</span>
                </div>
                <div className="dash-stat-label">{stat.label}</div>
                <div className="dash-stat-hint">{stat.hint}</div>
              </Link>
            );
          })}
        </div>
      )}

      {data.financeSummary && can('finance.view') && (
        <Card className="dash-finance-strip">
          <div className="dash-finance-intro">
            <span className="dash-finance-icon">
              <Wallet size={19} />
            </span>
            <div>
              <strong>Vue financière</strong>
              <span>
                {data.financeSummary.eventsCount} événement{data.financeSummary.eventsCount > 1 ? 's' : ''} actif
                {data.financeSummary.eventsCount > 1 ? 's' : ''}
              </span>
            </div>
          </div>
          <div className="dash-finance-metric">
            <span>Budget prévisionnel</span>
            <strong>{formatCents(data.financeSummary.plannedCents)}</strong>
          </div>
          <div className="dash-finance-metric">
            <span>Dépenses engagées</span>
            <strong>{formatCents(data.financeSummary.expenseCents)}</strong>
          </div>
          <div className="dash-finance-metric">
            <span>Recettes</span>
            <strong>{formatCents(data.financeSummary.incomeCents)}</strong>
          </div>
          <Link to="/finances" className="btn btn-secondary btn-sm">
            Voir les finances <ArrowRight size={14} />
          </Link>
        </Card>
      )}

      <div className="grid grid-main-side">
        <div className="stack">
          <section>
            <SectionTitle
              title="Prochains événements"
              subtitle="Avancement global calculé à partir des tâches terminées."
              action={
                can('events.view') ? (
                  <Link to="/evenements" className="link-btn small">
                    Tous les événements
                  </Link>
                ) : undefined
              }
            />
            {data.upcomingEvents.length === 0 ? (
              <Card>
                <EmptyState
                  icon={<CalendarDays size={22} />}
                  title="Aucun événement à venir"
                  description="Créez un événement pour lancer la préparation et répartir les tâches."
                  action={
                    can('events.create') ? (
                      <Link to="/evenements?new=1" className="btn btn-primary btn-sm">
                        Créer un événement
                      </Link>
                    ) : undefined
                  }
                />
              </Card>
            ) : (
              <div className="dash-events">
                {data.upcomingEvents.map((event: any) => {
                  const start = new Date(event.startAt);
                  const month = start.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');
                  return (
                    <Card key={event.id} className="dash-event">
                      <Link to={`/evenements/${event.id}`} className="dash-event-date" aria-label={`Voir ${event.name}`}>
                        <span className="dash-event-day">{start.getDate()}</span>
                        <span className="dash-event-month">{month}</span>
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
                              {event.location && (
                                <span>
                                  <MapPin size={13} /> {event.location}
                                </span>
                              )}
                            </div>
                          </div>
                          <Badge tone={statusTone(event.status)} dot>
                            {labelFor(EVENT_STATUSES, event.status)}
                          </Badge>
                        </div>
                        <div className="dash-event-foot">
                          <div className="dash-progress">
                            <div className="row-between small">
                              <span className="muted">Avancement</span>
                              <span className="strong">
                                {event.progress}% · {event.doneCount}/{event.taskCount} tâches
                              </span>
                            </div>
                            <ProgressBar value={event.progress} color={event.progress === 100 ? '#157a43' : undefined} />
                          </div>
                          <div className="dash-event-info">
                            {event.manager && (
                              <span className="dash-event-person">
                                <Avatar
                                  firstName={event.manager.firstName}
                                  lastName={event.manager.lastName}
                                  id={event.manager.id}
                                  size="xs"
                                />
                                {event.manager.firstName} {event.manager.lastName}
                              </span>
                            )}
                            <span className="muted small">
                              <Users size={13} /> {event.teamCount} membre{event.teamCount > 1 ? 's' : ''}
                            </span>
                          </div>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </section>

          {can('tasks.view') && (
            <section>
              <SectionTitle
                title="Mes tâches"
                subtitle="Les tâches qui vous sont personnellement assignées."
                action={
                  <Link to="/taches?mine=1" className="link-btn small">
                    Voir mes tâches
                  </Link>
                }
              />
              <Card>
                {data.myTasks.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<CheckCircle2 size={22} />}
                    title="Aucune tâche ouverte ne vous est assignée"
                    description="Vos tâches terminées restent consultables dans la page Tâches."
                  />
                ) : (
                  <div className="dash-task-list">
                    {data.myTasks.map((task: TaskLite) => (
                      <TaskRow key={task.id} task={task} showAssignees={false} />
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
                subtitle={isExternal ? 'Vos tâches dont l’échéance est dépassée.' : 'Les échéances dépassées à traiter en priorité.'}
                action={
                  <Link to="/taches?overdue=1" className="link-btn small">
                    Voir les retards
                  </Link>
                }
              />
              <Card>
                {data.overdueTasks.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<CheckCircle2 size={22} />}
                    title="Aucune tâche en retard"
                    description="Toutes les échéances sont respectées. Continuez ainsi !"
                  />
                ) : (
                  <div className="dash-task-list">
                    {data.overdueTasks.map((task: TaskLite) => (
                      <TaskRow key={task.id} task={task} overdue showAssignees />
                    ))}
                  </div>
                )}
              </Card>
            </section>
          )}
        </div>

        <div className="stack">
          <Card>
            <div className="card-head">
              <h2 className="row" style={{ gap: 7 }}>
                <Bell size={16} /> Notifications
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

          {can('tasks.view') && (
            <Card>
              <div className="card-head">
                <h2 className="row" style={{ gap: 7 }}>
                  <Clock size={16} /> Échéances proches
                </h2>
                <span className="small muted">7 jours</span>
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
                              ? new Date(task.dueDate).toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')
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

          {can('announcements.view') && (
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

          <Card>
            <div className="card-head">
              <h2 className="row" style={{ gap: 7 }}>
                <Activity size={16} /> Dernières activités
              </h2>
              {can('audit.view') && (
                <Link to="/journal" className="link-btn small">
                  Journal
                </Link>
              )}
            </div>
            {data.recentActivity.length === 0 ? (
              <EmptyState compact icon={<Activity size={20} />} title="Aucune activité récente" />
            ) : (
              <div className="dash-activity">
                {data.recentActivity.map((item: any) => {
                  const target = item.taskId
                    ? `/taches?task=${item.taskId}`
                    : item.eventId
                      ? `/evenements/${item.eventId}`
                      : null;
                  return (
                    <div className="dash-activity-item" key={item.id}>
                      {item.actor ? (
                        <Avatar firstName={item.actor.firstName} lastName={item.actor.lastName} id={item.actor.id} size="xs" />
                      ) : (
                        <span className="avatar avatar-xs avatar-more">
                          <TrendingUp size={11} />
                        </span>
                      )}
                      <div className="grow">
                        <p>
                          {target ? (
                            <Link to={target}>{item.summary}</Link>
                          ) : (
                            item.summary
                          )}
                        </p>
                        <span className="small muted">
                          {relativeTime(item.createdAt)}
                          {item.eventName && !item.taskId ? ` · ${item.eventName}` : ''}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
