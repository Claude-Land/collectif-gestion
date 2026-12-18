import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, errorMessage } from '../lib/api';
import { fromDateTimeLocal } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Avatar, Eye } from './ui';
import { ChoiceGrid, Wizard, type WizardStep } from './Wizard';
import { taskCreateSchema } from '../../shared/schemas';
import type { MemberOption } from './MentionTextarea';

const pad = (n: number) => String(n).padStart(2, '0');
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return isoDay(d);
};
const nextSaturday = () => {
  const d = new Date();
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7));
  return isoDay(d);
};

type When = 'today' | 'tomorrow' | 'weekend' | 'week' | 'pick' | 'none';

/** Nouvelle tâche, en quatre questions simples. */
export function TaskFormModal({
  open,
  onClose,
  defaultEventId,
  defaultDomain,
  defaultPhaseId,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  defaultEventId?: number | null;
  defaultDomain?: string;
  defaultPhaseId?: number | null;
  onSaved?: (detail: any) => void;
}) {
  const { can, user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const [eventId, setEventId] = useState<number | 0>(0);
  const [assigneeIds, setAssigneeIds] = useState<number[]>([]);
  const [when, setWhen] = useState<When>('none');
  const [pickedDay, setPickedDay] = useState('');
  const [priority, setPriority] = useState('medium');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const usersQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => apiGet<{ users: MemberOption[] }>('/api/users/options'),
    enabled: open,
    staleTime: 60000,
  });
  const eventsQuery = useQuery({
    queryKey: ['events', 'options'],
    queryFn: () => apiGet<{ events: any[] }>('/api/events?archived=include'),
    enabled: open && can('events.view') && !defaultEventId,
  });

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setDescription('');
    setShowDetails(false);
    setEventId(defaultEventId ?? 0);
    setAssigneeIds([]);
    setWhen('none');
    setPickedDay('');
    setPriority('medium');
    setError(null);
  }, [open, defaultEventId]);

  const users = [...(usersQuery.data?.users ?? [])].sort((a, b) => (a.id === user?.id ? -1 : b.id === user?.id ? 1 : a.firstName.localeCompare(b.firstName)));
  const events = (eventsQuery.data?.events ?? []).filter((e: any) => !e.archivedAt && e.status !== 'cancelled' && e.status !== 'completed');

  const dueDay = when === 'today' ? inDays(0) : when === 'tomorrow' ? inDays(1) : when === 'weekend' ? nextSaturday() : when === 'week' ? inDays(7) : when === 'pick' ? pickedDay : '';

  const finish = async () => {
    setError(null);
    const payload = {
      title: title.trim(),
      description: description.trim(),
      eventId: eventId || null,
      phaseId: eventId && eventId === defaultEventId && defaultPhaseId ? defaultPhaseId : null,
      priority,
      domain: defaultDomain ?? 'general',
      startDate: null,
      dueDate: dueDay ? fromDateTimeLocal(`${dueDay}T20:00`) : null,
      assigneeIds,
      dependsOnIds: [],
    };
    const parsed = taskCreateSchema.safeParse(payload);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Il manque quelque chose.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiPost<any>('/api/tasks', parsed.data);
      queryClient.setQueryData(['task', res.task.id], res);
      toast.success('C’est noté !');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['event', res.task.eventId] }),
        queryClient.invalidateQueries({ queryKey: ['notifications-summary'] }),
      ]);
      onSaved?.(res);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const steps: WizardStep[] = [
    {
      key: 'title',
      title: 'Qu’est-ce qu’il faut faire ?',
      canNext: title.trim().length > 0,
      content: (
        <>
          <input
            className="input wz-big-input"
            autoFocus
            maxLength={200}
            placeholder="Ex. réserver la sono"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="La tâche"
          />
          {showDetails ? (
            <textarea
              className="textarea"
              rows={4}
              placeholder="Les détails utiles"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              aria-label="Détails"
            />
          ) : (
            <button type="button" className="link-btn wz-link" onClick={() => setShowDetails(true)}>
              + Ajouter des détails
            </button>
          )}
        </>
      ),
    },
  ];

  if (!defaultEventId && can('events.view')) {
    steps.push({
      key: 'event',
      title: 'C’est pour quel événement ?',
      content: (
        <ChoiceGrid
          columns={1}
          value={eventId}
          onChange={setEventId}
          options={[
            { value: 0, label: 'Aucun en particulier', hint: 'Une tâche du collectif' },
            ...events.map((ev: any) => {
              const start = new Date(ev.startAt);
              return {
                value: ev.id as number,
                label: ev.name,
                hint: start.toLocaleDateString('fr-CH', { day: 'numeric', month: 'long' }),
                icon: (
                  <Eye size={40} tone={ev.status === 'draft' ? 'bleu' : 'or'}>
                    {start.getDate()}
                  </Eye>
                ),
              };
            }),
          ]}
        />
      ),
    });
  }

  steps.push(
    {
      key: 'who',
      title: 'Qui s’en occupe ?',
      optional: true,
      content: (
        <ChoiceGrid
          multiple
          columns={2}
          value={assigneeIds}
          onChange={setAssigneeIds}
          options={users.map((u) => ({
            value: u.id,
            label: u.id === user?.id ? `${u.firstName} (moi)` : u.firstName,
            icon: <Avatar firstName={u.firstName} lastName={u.lastName} id={u.id} size="sm" />,
          }))}
        />
      ),
    },
    {
      key: 'when',
      title: 'Pour quand ?',
      canNext: when !== 'pick' || !!pickedDay,
      content: (
        <>
          <ChoiceGrid
            columns={2}
            value={when}
            onChange={setWhen}
            options={[
              { value: 'today', label: 'Aujourd’hui' },
              { value: 'tomorrow', label: 'Demain' },
              { value: 'weekend', label: 'Ce week-end' },
              { value: 'week', label: 'Dans une semaine' },
              { value: 'pick', label: 'Choisir une date' },
              { value: 'none', label: 'Pas de date' },
            ]}
          />
          {when === 'pick' && (
            <input
              type="date"
              className="input"
              min={inDays(0)}
              value={pickedDay}
              onChange={(e) => setPickedDay(e.target.value)}
              aria-label="Date"
              autoFocus
            />
          )}
          <div className="wz-inline">
            <span>C’est pressé ?</span>
            <ChoiceGrid
              columns={3}
              value={priority}
              onChange={setPriority}
              options={[
                { value: 'medium', label: 'Normal' },
                { value: 'high', label: 'Important' },
                { value: 'urgent', label: 'Urgent' },
              ]}
            />
          </div>
        </>
      ),
    },
  );

  return (
    <Wizard
      open={open}
      onClose={onClose}
      title="Nouvelle tâche"
      steps={steps}
      onFinish={finish}
      finishLabel="Créer la tâche"
      saving={saving}
      error={error}
    />
  );
}
