import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Circle,
  Flag,
  Clock,
  FilterX,
  GripVertical,
  KanbanSquare,
  List,
  ListChecks,
  MessageCircle,
  Plus,
  Search,
  SlidersHorizontal,
  SquareCheckBig,
  UserRound,
} from 'lucide-react';
import { apiGet, apiPatch, errorMessage } from '../lib/api';
import { dueMeta } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { AvatarStack, Badge, Button, Card, EmptyState, ErrorState, LoadingBlock } from './ui';
import { CalendarMonth, type CalendarItem } from './CalendarMonth';
import { TaskDetailModal } from './TaskDetailModal';
import { TaskFormModal } from './TaskFormModal';
import { TASK_PRIORITIES, labelFor } from '../../shared/permissions';

type ViewMode = 'list' | 'kanban' | 'calendar';

function priorityTone(priority: string): 'red' | 'amber' | 'blue' | 'neutral' {
  if (priority === 'urgent') return 'red';
  if (priority === 'high') return 'amber';
  if (priority === 'medium') return 'blue';
  return 'neutral';
}

/** Échéance courte pour la liste : « Aujourd’hui », « Demain » ou « 23 déc. ». */
function shortDue(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(today)) / 86400000);
  if (diff === 0) return 'Aujourd’hui';
  if (diff === 1) return 'Demain';
  if (diff === -1) return 'Hier';
  return d.toLocaleDateString('fr-CH', { day: 'numeric', month: 'short' });
}

export function TaskExplorer({ lockedEventId, lockedDomain, initialView = 'list' }: { lockedEventId?: number; lockedDomain?: string; initialView?: ViewMode }) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialUrlView = searchParams.get('view');
  const [view, setView] = useState<ViewMode>(
    initialUrlView === 'kanban' || initialUrlView === 'calendar' || initialUrlView === 'list' ? initialUrlView : initialView,
  );
  const [search, setSearch] = useState(searchParams.get('search') ?? '');
  const [eventId, setEventId] = useState(lockedEventId ? String(lockedEventId) : (searchParams.get('eventId') ?? ''));
  const [assigneeId, setAssigneeId] = useState(searchParams.get('assigneeId') ?? '');
  const [priority, setPriority] = useState(searchParams.get('priority') ?? '');
  const [statusId, setStatusId] = useState(searchParams.get('statusId') ?? '');
  const [mine, setMine] = useState(searchParams.get('mine') === '1');
  const [overdue, setOverdue] = useState(searchParams.get('overdue') === '1');
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(() => {
    const raw = searchParams.get('task');
    return raw && Number.isFinite(Number(raw)) ? Number(raw) : null;
  });
  const [newOpen, setNewOpen] = useState(searchParams.get('new') === '1');
  const savedTaskRef = useRef(false);
  const [month, setMonth] = useState(() => new Date());
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<number | null>(null);

  // Synchronise les paramètres d'URL (liens profonds : ?task=, ?new=1, ?mine=1, ?overdue=1).
  useEffect(() => {
    const rawTask = searchParams.get('task');
    const nextTask = rawTask && Number.isFinite(Number(rawTask)) ? Number(rawTask) : null;
    setSelectedTaskId(nextTask);
    if (searchParams.get('new') === '1') setNewOpen(true);
  }, [searchParams]);

  const setParam = (key: string, value: string | null) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );
  };

  const openTask = (id: number) => {
    setSelectedTaskId(id);
    setParam('task', String(id));
  };
  const closeTask = () => {
    setSelectedTaskId(null);
    setParam('task', null);
  };
  const openCreate = () => {
    setNewOpen(true);
    setParam('new', '1');
  };
  const closeCreate = () => {
    setNewOpen(false);
    // Après une création, onSaved a déjà posé `?task=ID` : ne pas réécrire l'URL avec un searchParams périmé.
    if (savedTaskRef.current) {
      savedTaskRef.current = false;
      return;
    }
    setParam('new', null);
  };
  const changeView = (next: ViewMode) => {
    setView(next);
    setParam('view', next === 'list' ? null : next);
  };

  const statusesQuery = useQuery({
    queryKey: ['task-statuses'],
    queryFn: () => apiGet<{ statuses: any[] }>('/api/task-statuses'),
    enabled: can('tasks.view'),
  });
  const eventsQuery = useQuery({
    queryKey: ['events', 'options'],
    queryFn: () => apiGet<{ events: any[] }>('/api/events?archived=include'),
    enabled: can('events.view') && !lockedEventId,
  });
  const usersQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => apiGet<{ users: any[] }>('/api/users/options'),
    staleTime: 60000,
  });

  const effectiveEventId = lockedEventId ? String(lockedEventId) : eventId;
  const params = new URLSearchParams();
  if (search.trim()) params.set('search', search.trim());
  if (effectiveEventId) params.set('eventId', effectiveEventId);
  if (assigneeId) params.set('assigneeId', assigneeId);
  if (priority) params.set('priority', priority);
  if (statusId) params.set('statusId', statusId);
  if (mine) params.set('mine', '1');
  if (lockedDomain) params.set('domain', lockedDomain);

  const tasksQuery = useQuery({
    queryKey: [
      'tasks',
      {
        lockedDomain: lockedDomain ?? null,
        lockedEventId: lockedEventId ?? null,
        search,
        eventId: effectiveEventId,
        assigneeId,
        priority,
        statusId,
        mine,
      },
    ],
    queryFn: () => apiGet<{ tasks: any[] }>(`/api/tasks?${params.toString()}`),
  });

  const statuses: any[] = (statusesQuery.data?.statuses ?? []).slice().sort((a, b) => a.position - b.position || a.id - b.id);
  const events: any[] = (eventsQuery.data?.events ?? []).filter((e: any) => !e.archivedAt || String(e.id) === eventId);
  const users: any[] = usersQuery.data?.users ?? [];

  const allTasks: any[] = tasksQuery.data?.tasks ?? [];
  const now = Date.now();
  const visibleTasks = useMemo(() => {
    if (!overdue) return allTasks;
    return allTasks.filter((t) => !t.statusIsDone && t.dueDate && new Date(t.dueDate).getTime() < now);
  }, [allTasks, overdue, now]);

  const hasActiveFilters = !!(search.trim() || (!lockedEventId && eventId) || assigneeId || priority || statusId || mine || overdue);

  const resetFilters = () => {
    setSearch('');
    if (!lockedEventId) setEventId('');
    setAssigneeId('');
    setPriority('');
    setStatusId('');
    setMine(false);
    setOverdue(false);
    const next = new URLSearchParams(searchParams);
    for (const key of ['search', 'eventId', 'assigneeId', 'priority', 'statusId', 'mine', 'overdue']) next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const toggleMine = () => {
    const next = !mine;
    setMine(next);
    setParam('mine', next ? '1' : null);
  };
  const toggleOverdue = () => {
    const next = !overdue;
    setOverdue(next);
    setParam('overdue', next ? '1' : null);
  };

  const moveMutation = useMutation({
    mutationFn: (vars: { taskId: number; statusId: number; title: string; statusName: string }) =>
      apiPatch<any>(`/api/tasks/${vars.taskId}`, { statusId: vars.statusId }),
    onSuccess: async (res, vars) => {
      toast.success(`« ${vars.title} » déplacée vers « ${vars.statusName} ».`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: ['task', vars.taskId] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({
          queryKey: ['event', res?.task?.eventId],
        }),
      ]);
    },
    onError: (err) => {
      toast.error(errorMessage(err));
    },
  });

  const handleDrop = (e: React.DragEvent, status: any) => {
    e.preventDefault();
    setDragOverStatus(null);
    const id = Number(e.dataTransfer.getData('text/plain'));
    setDraggingId(null);
    const task = visibleTasks.find((t) => t.id === id);
    if (!task || task.statusId === status.id) return;
    if (!can('tasks.edit')) {
      toast.error('Tu n’as pas la permission de modifier cette tâche.');
      return;
    }
    moveMutation.mutate({
      taskId: task.id,
      statusId: status.id,
      title: task.title,
      statusName: status.name,
    });
  };

  const calendarItems: CalendarItem[] = visibleTasks
    .filter((t) => !!t.dueDate)
    .map((t) => ({
      id: `task-${t.id}`,
      title: t.title,
      startAt: t.dueDate,
      kind: 'task',
      color: t.statusColor,
      muted: t.statusIsDone,
      onClick: () => openTask(t.id),
    }));
  const withoutDue = visibleTasks.filter((t) => !t.dueDate).length;

  const groups = useMemo(() => {
    const order = new Map(statuses.map((st: any, i: number) => [st.id, i]));
    const map = new Map<number, { key: number; name: string; color: string; done: boolean; tasks: any[] }>();
    for (const t of visibleTasks) {
      if (!map.has(t.statusId)) map.set(t.statusId, { key: t.statusId, name: t.statusName, color: t.statusColor, done: !!t.statusIsDone, tasks: [] });
      map.get(t.statusId)!.tasks.push(t);
    }
    return [...map.values()].sort((a, b) => Number(a.done) - Number(b.done) || (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99));
  }, [visibleTasks, statuses]);

  const activeSelects = [lockedEventId ? '' : eventId, assigneeId, priority, statusId].filter(Boolean).length;

  return (
    <>
      <Card className="explorer-bar">
        <div className="explorer-filters">
          <div className="search-box">
            <Search size={16} />
            <input
              className="input"
              placeholder="Rechercher une tâche…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Rechercher une tâche"
            />
          </div>
          <button
            type="button"
            className={`nx-filter-btn ${filtersOpen ? 'active' : ''}`}
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            aria-controls="task-filters"
          >
            <SlidersHorizontal size={16} /> Filtres
            {activeSelects > 0 && <b>{activeSelects}</b>}
          </button>
          <div id="task-filters" className={`explorer-selects ${filtersOpen ? 'open' : ''}`}>
            {!lockedEventId && can('events.view') && (
              <select className="select" value={eventId} onChange={(e) => setEventId(e.target.value)} aria-label="Filtrer par événement">
                <option value="">Tous les événements</option>
                {events.map((ev: any) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                    {ev.archivedAt ? ' (archivé)' : ''}
                  </option>
                ))}
              </select>
            )}
            <select className="select" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} aria-label="Filtrer par membre">
              <option value="">Tous les membres</option>
              {users.map((u: any) => (
                <option key={u.id} value={u.id}>
                  {u.firstName} {u.lastName}
                </option>
              ))}
            </select>
            <select className="select" value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filtrer par priorité">
              <option value="">Toutes priorités</option>
              {TASK_PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
            <select className="select" value={statusId} onChange={(e) => setStatusId(e.target.value)} aria-label="Filtrer par statut">
              <option value="">Tous les statuts</option>
              {statuses.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="explorer-actions">
          <button type="button" className={`filter-toggle ${mine ? 'filter-toggle-active' : ''}`} onClick={toggleMine} aria-pressed={mine}>
            <UserRound size={14} /> Mes tâches
          </button>
          <button
            type="button"
            className={`filter-toggle ${overdue ? 'filter-toggle-active filter-toggle-danger' : ''}`}
            onClick={toggleOverdue}
            aria-pressed={overdue}
          >
            <AlertTriangle size={14} /> En retard
          </button>
          {hasActiveFilters && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetFilters}>
              <FilterX size={14} /> Réinitialiser
            </button>
          )}
          <span className="grow" />
          <div className="view-switch" role="group" aria-label="Mode d’affichage">
            <button
              type="button"
              className={view === 'list' ? 'active' : ''}
              onClick={() => changeView('list')}
              aria-pressed={view === 'list'}
              aria-label="Liste"
            >
              <List size={15} /> <span className="vs-label">Liste</span>
            </button>
            <button
              type="button"
              className={view === 'kanban' ? 'active' : ''}
              onClick={() => changeView('kanban')}
              aria-pressed={view === 'kanban'}
              aria-label="Kanban"
            >
              <KanbanSquare size={15} /> <span className="vs-label">Kanban</span>
            </button>
            <button
              type="button"
              className={view === 'calendar' ? 'active' : ''}
              onClick={() => changeView('calendar')}
              aria-pressed={view === 'calendar'}
              aria-label="Calendrier"
            >
              <CalendarDays size={15} /> <span className="vs-label">Calendrier</span>
            </button>
          </div>
          {can('tasks.create') && (
            <Button size="sm" className="explorer-new" icon={<Plus size={15} />} onClick={openCreate}>
              Nouvelle tâche
            </Button>
          )}
        </div>
      </Card>
      {can('tasks.create') &&
        createPortal(
          <button type="button" className="btn btn-primary nx-fab" onClick={openCreate}>
            <Plus size={18} /> Nouvelle tâche
          </button>,
          document.body,
        )}

      <div className="mt-16">
        {tasksQuery.isLoading ? (
          <Card>
            <LoadingBlock label="Chargement des tâches…" />
          </Card>
        ) : tasksQuery.isError ? (
          <Card>
            <ErrorState message={errorMessage(tasksQuery.error)} onRetry={() => void tasksQuery.refetch()} />
          </Card>
        ) : visibleTasks.length === 0 ? (
          <Card>
            <EmptyState
              art="enceinte"
              icon={<SquareCheckBig size={24} />}
              title={hasActiveFilters ? 'Aucune tâche ne correspond à ces filtres' : 'Aucune tâche pour le moment'}
              action={
                hasActiveFilters ? (
                  <Button variant="secondary" icon={<FilterX size={15} />} onClick={resetFilters}>
                    Réinitialiser les filtres
                  </Button>
                ) : can('tasks.create') ? (
                  <Button icon={<Plus size={15} />} onClick={openCreate}>
                    Créer une tâche
                  </Button>
                ) : undefined
              }
            />
          </Card>
        ) : view === 'list' ? (
          <Card className="tl-card">
            <div className="tl-head" aria-hidden="true">
              <span>Tâche</span>
              <span>Qui</span>
              <span>Pour le</span>
            </div>
            {groups.map((group) => (
              <section key={group.key} className="tl-group" aria-label={`${group.name} : ${group.tasks.length}`}>
                <h3 className="tl-group-head">
                  <i style={{ background: group.color }} />
                  {group.name}
                  <span>{group.tasks.length}</span>
                </h3>
                <ul className="tl-list">
                  {group.tasks.map((task) => {
                    const due = dueMeta(task.dueDate);
                    const late = !task.statusIsDone && due.overdue;
                    const names = task.assignees.map((a: any) => a.firstName).join(', ');
                    return (
                      <li key={task.id}>
                        <button type="button" className={`tl-row ${task.statusIsDone ? 'tl-done' : ''}`} onClick={() => openTask(task.id)}>
                          <span className="tl-status" style={{ color: task.statusColor }} title={task.statusName} aria-hidden="true">
                            {task.statusIsDone ? <CheckCircle2 size={18} /> : <Circle size={18} />}
                          </span>
                          <span className="tl-main">
                            <span className="tl-title">
                              {(task.priority === 'urgent' || task.priority === 'high') && (
                                <Flag size={13} className={`tl-flag tl-flag-${task.priority}`} aria-label={labelFor(TASK_PRIORITIES, task.priority)} />
                              )}
                              {task.title}
                            </span>
                            <span className="tl-meta">
                              <span>{task.eventName ?? 'Collectif'}</span>
                              {task.subtaskCount > 0 && (
                                <span title="Sous-tâches">
                                  <ListChecks size={12} /> {task.doneSubtaskCount}/{task.subtaskCount}
                                </span>
                              )}
                              {task.commentCount > 0 && (
                                <span title="Commentaires">
                                  <MessageCircle size={12} /> {task.commentCount}
                                </span>
                              )}
                            </span>
                          </span>
                          <span className="tl-who" title={names || 'Personne'}>
                            {task.assignees.length ? <AvatarStack users={task.assignees} max={3} size="xs" /> : <span className="tl-none">—</span>}
                            <span className="sr-only">{names || 'Personne'}</span>
                          </span>
                          <span className={`tl-due ${late ? 'tl-late' : due.tone === 'today' || due.tone === 'soon' ? 'tl-soon' : ''}`}>
                            {task.dueDate ? shortDue(task.dueDate) : <span className="tl-none">—</span>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </Card>
        ) : view === 'kanban' ? (
          <>
            <div className="kanban-board">
              {statuses.map((status) => {
                const columnTasks = visibleTasks.filter((t) => t.statusId === status.id);
                return (
                  <div
                    key={status.id}
                    className={`kanban-col ${dragOverStatus === status.id ? 'kanban-col-over' : ''}`}
                    onDragOver={(e) => {
                      if (draggingId == null) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverStatus !== status.id) setDragOverStatus(status.id);
                    }}
                    onDragLeave={(e) => {
                      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                      if (dragOverStatus === status.id) setDragOverStatus(null);
                    }}
                    onDrop={(e) => handleDrop(e, status)}
                  >
                    <div className="kanban-col-head">
                      <span className="kanban-col-dot" style={{ background: status.color }} />
                      <strong>{status.name}</strong>
                      <span className="kanban-col-count">{columnTasks.length}</span>
                      {status.isDone && <Badge tone="green">Terminé</Badge>}
                    </div>
                    <div className="kanban-col-body">
                      {columnTasks.length === 0 ? (
                        <div className="kanban-empty">Aucune tâche</div>
                      ) : (
                        columnTasks.map((task) => {
                          const due = dueMeta(task.dueDate);
                          return (
                            <article
                              key={task.id}
                              className={`kanban-card ${draggingId === task.id ? 'kanban-card-dragging' : ''}`}
                              draggable={can('tasks.edit')}
                              onDragStart={(e) => {
                                e.dataTransfer.setData('text/plain', String(task.id));
                                e.dataTransfer.effectAllowed = 'move';
                                setDraggingId(task.id);
                              }}
                              onDragEnd={() => {
                                setDraggingId(null);
                                setDragOverStatus(null);
                              }}
                              onClick={() => openTask(task.id)}
                            >
                              <div className="kanban-card-top">
                                <Badge tone={priorityTone(task.priority)}>{labelFor(TASK_PRIORITIES, task.priority)}</Badge>
                                <span className="grow" />
                                {can('tasks.edit') && <GripVertical size={15} className="kanban-grip" />}
                              </div>
                              <h4>{task.title}</h4>
                              {task.eventName && <div className="kanban-event">{task.eventName}</div>}
                              <div className="kanban-card-meta">
                                {task.dueDate && (
                                  <span className={`due-pill due-${task.statusIsDone ? 'normal' : due.tone}`}>
                                    <Clock size={12} /> {due.label}
                                  </span>
                                )}
                                {task.subtaskCount > 0 && (
                                  <span className="small muted">
                                    {task.doneSubtaskCount}/{task.subtaskCount} étapes
                                  </span>
                                )}
                              </div>
                              <div className="kanban-card-foot">
                                {task.assignees.length > 0 ? (
                                  <AvatarStack users={task.assignees} max={4} size="xs" />
                                ) : (
                                  <span className="small muted">Non assignée</span>
                                )}
                                {task.commentCount > 0 && (
                                  <span className="small muted">
                                    {task.commentCount} commentaire
                                    {task.commentCount > 1 ? 's' : ''}
                                  </span>
                                )}
                              </div>
                            </article>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <div className="stack">
            <Card className="calendar-card">
              <CalendarMonth month={month} onMonthChange={setMonth} items={calendarItems} />
            </Card>
            <div className="calendar-legend">
              <span className="small muted">
                Les tâches sont placées à leur date d’échéance et colorées selon leur statut. Clique sur une tâche pour l’ouvrir.
                {withoutDue > 0
                  ? ` ${withoutDue} tâche${withoutDue > 1 ? 's' : ''} sans échéance ne figure${withoutDue > 1 ? 'nt' : ''} pas dans le calendrier.`
                  : ''}
              </span>
            </div>
          </div>
        )}
      </div>

      <TaskFormModal
        open={newOpen}
        onClose={closeCreate}
        defaultEventId={lockedEventId ?? (eventId ? Number(eventId) : null)}
        defaultDomain={lockedDomain}
        onSaved={(detail) => {
          savedTaskRef.current = true;
          setNewOpen(false);
          setSelectedTaskId(detail.task.id);
          setSearchParams(
            (prev) => {
              const next = new URLSearchParams(prev);
              next.delete('new');
              next.set('task', String(detail.task.id));
              return next;
            },
            { replace: true },
          );
        }}
      />
      <TaskDetailModal
        taskId={selectedTaskId}
        open={selectedTaskId != null}
        onClose={closeTask}
        onChanged={() => {
          void queryClient.invalidateQueries({ queryKey: ['tasks'] });
        }}
        onOpenTask={(id) => {
          setSelectedTaskId(id);
          setParam('task', String(id));
        }}
      />
    </>
  );
}
