import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from '../lib/api';
import { fromDateTimeLocal, toDateTimeLocal } from '../lib/format';
import { FormModal } from '../components/FormModal';
import { useAuth } from '../context/AuthContext';
import { Button, Card, ErrorState, LoadingBlock, PageHeader } from '../components/ui';
import { CalendarMonth, type CalendarItem } from '../components/CalendarMonth';
import { TaskDetailModal } from '../components/TaskDetailModal';

const EVENT_COLORS: Record<string, string> = {
  draft: '#8b8476',
  planned: '#e6c88e',
  ongoing: '#f0c7bb',
  completed: '#8fd6a8',
  cancelled: '#ef8476',
};

/** Puce à bascule : sert à la fois de filtre et de légende. */
function FilterChip({ label, color, on, onToggle }: { label: string; color?: string; on: boolean; onToggle: (v: boolean) => void }) {
  return (
    <button type="button" className={`cal-chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => onToggle(!on)}>
      {color && <i style={{ background: color }} />}
      {label}
    </button>
  );
}

export default function CalendarPage() {
  const { can } = useAuth();
  const [month, setMonth] = useState(() => new Date());
  const [showEvents, setShowEvents] = useState(true);
  const [showTasks, setShowTasks] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [showMeetings, setShowMeetings] = useState(true);
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [meeting, setMeeting] = useState<any | null>(null);
  const queryClient = useQueryClient();
  const meetings = useQuery({ queryKey: ['meetings'], queryFn: () => apiGet<{ meetings: any[] }>('/api/meetings') }).data?.meetings ?? [];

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
        color: EVENT_COLORS[ev.status] ?? '#e6c88e',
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
        color: '#9fd6e4',
        muted: task.statusIsDone,
        onClick: () => setSelectedTaskId(task.id),
      });
    }
  }

  for (const m of showMeetings ? meetings : []) {
    items.push({ id: `meeting-${m.id}`, title: m.title, startAt: m.startAt, kind: 'event', color: '#cbb0f2', onClick: () => setMeeting(m) });
  }
  const blank = { title: '', startAt: '', location: '', notes: '' };

  return (
    <>
      <PageHeader
        title="Calendrier"
        actions={
          <Button icon={<Plus size={16} />} onClick={() => setMeeting(blank)}>
            Réunion
          </Button>
        }
      />
      <Card className="calendar-card">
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
          <CalendarMonth
            month={month}
            onMonthChange={setMonth}
            items={items}
            toolbar={
              <div className="cal-filters" role="group" aria-label="Afficher">
                <FilterChip color="#e6c88e" on={showEvents} onToggle={setShowEvents} label="Événements" />
                {canTasks && <FilterChip color="#9fd6e4" on={showTasks} onToggle={setShowTasks} label="Tâches" />}
                <FilterChip color="#cbb0f2" on={showMeetings} onToggle={setShowMeetings} label="Réunions" />
                {showEvents && <FilterChip on={showArchived} onToggle={setShowArchived} label="Archivés" />}
              </div>
            }
          />
        )}
      </Card>
      <FormModal
        open={meeting !== null}
        title={meeting?.id ? 'Modifier la réunion' : 'Nouvelle réunion'}
        fields={[
          { name: 'title', label: 'Titre', required: true },
          { name: 'startAt', label: 'Date et heure', type: 'datetime-local', required: true },
          { name: 'location', label: 'Lieu ou lien' },
          { name: 'notes', label: 'Ordre du jour, notes', type: 'textarea' },
        ]}
        initial={meeting ? { title: meeting.title, startAt: toDateTimeLocal(meeting.startAt || null), location: meeting.location, notes: meeting.notes } : blank}
        onClose={() => setMeeting(null)}
        onDelete={
          meeting?.id
            ? async () => {
                await apiDelete(`/api/meetings/${meeting.id}`);
                await queryClient.invalidateQueries({ queryKey: ['meetings'] });
              }
            : undefined
        }
        onSubmit={async (v) => {
          const body = { ...v, startAt: fromDateTimeLocal(v.startAt), eventId: meeting.eventId ?? null };
          if (meeting.id) await apiPatch(`/api/meetings/${meeting.id}`, body);
          else await apiPost('/api/meetings', body);
          await queryClient.invalidateQueries({ queryKey: ['meetings'] });
        }}
      />
      <TaskDetailModal
        taskId={selectedTaskId}
        open={selectedTaskId != null}
        onClose={() => setSelectedTaskId(null)}
      />
    </>
  );
}
