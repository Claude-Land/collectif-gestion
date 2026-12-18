import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import { apiGet, errorMessage } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Card, Checkbox, ErrorState, LoadingBlock, PageHeader } from '../components/ui';
import { CalendarMonth, type CalendarItem } from '../components/CalendarMonth';
import { TaskDetailModal } from '../components/TaskDetailModal';

const EVENT_COLORS: Record<string, string> = {
  draft: '#64748b',
  planned: '#2563eb',
  ongoing: '#d97706',
  completed: '#16a34a',
  cancelled: '#dc2626',
};

export default function CalendarPage() {
  const { can } = useAuth();
  const [month, setMonth] = useState(() => new Date());
  const [showEvents, setShowEvents] = useState(true);
  const [showTasks, setShowTasks] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);

  const canEvents = can('events.view');
  const canTasks = can('tasks.view');

  const eventsQuery = useQuery({
    queryKey: ['events', 'calendar'],
    queryFn: () => apiGet<{ events: any[] }>('/api/events?archived=include'),
    enabled: canEvents,
  });
  const tasksQuery = useQuery({
    queryKey: ['tasks', 'calendar'],
    queryFn: () => apiGet<{ tasks: any[] }>('/api/tasks'),
    enabled: canTasks,
  });

  const isLoading = (canEvents && eventsQuery.isLoading) || (canTasks && tasksQuery.isLoading);
  const error = eventsQuery.error ?? tasksQuery.error;

  const events: any[] = eventsQuery.data?.events ?? [];
  const tasks: any[] = tasksQuery.data?.tasks ?? [];

  const items: CalendarItem[] = [];
  if (showEvents) {
    for (const ev of events) {
      if (ev.archivedAt && !showArchived) continue;
      items.push({
        id: `event-${ev.id}`,
        title: ev.name,
        startAt: ev.startAt,
        endAt: ev.endAt,
        kind: 'event',
        color: EVENT_COLORS[ev.status] ?? '#2563eb',
        href: `/evenements/${ev.id}`,
        muted: !!ev.archivedAt || ev.status === 'cancelled',
      });
    }
  }
  if (showTasks && canTasks) {
    for (const task of tasks) {
      if (!task.dueDate) continue;
      items.push({
        id: `task-${task.id}`,
        title: task.title,
        startAt: task.dueDate,
        kind: 'task',
        color: task.statusColor,
        muted: task.statusIsDone,
        onClick: () => setSelectedTaskId(task.id),
      });
    }
  }

  return (
    <>
      <PageHeader
        title="Calendrier"
        subtitle="Tous les événements du collectif et les échéances des tâches, sur un même calendrier."
      />
      <Card className="calendar-card">
        <div className="calendar-toolbar">
          <div className="row-wrap">
            <Checkbox checked={showEvents} onChange={setShowEvents} label="Événements" />
            <Checkbox checked={showTasks} onChange={setShowTasks} label="Échéances des tâches" disabled={!canTasks} />
            <Checkbox checked={showArchived} onChange={setShowArchived} label="Inclure les événements archivés" disabled={!showEvents} />
          </div>
          <div className="calendar-legend-inline small muted">
            <span>
              <i className="legend-swatch" style={{ background: '#2563eb' }} /> Événement
            </span>
            <span>
              <i className="legend-swatch" style={{ background: '#d97706' }} /> Échéance de tâche
            </span>
          </div>
        </div>
        {isLoading ? (
          <LoadingBlock label="Chargement du calendrier…" />
        ) : error ? (
          <ErrorState
            message={errorMessage(error)}
            onRetry={() => {
              if (canEvents) void eventsQuery.refetch();
              if (canTasks) void tasksQuery.refetch();
            }}
          />
        ) : (
          <CalendarMonth month={month} onMonthChange={setMonth} items={items} />
        )}
      </Card>
      <p className="small muted mt-12">
        <CalendarDays size={14} /> Les événements s’étendent sur toute leur durée ; les tâches apparaissent à leur date
        d’échéance et s’ouvrent au clic. Les événements passés à « annulé » et les tâches terminées sont grisés.
      </p>
      <TaskDetailModal
        taskId={selectedTaskId}
        open={selectedTaskId != null}
        onClose={() => setSelectedTaskId(null)}
      />
    </>
  );
}
