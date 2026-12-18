import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, errorMessage } from '../lib/api';
import { fromDateTimeLocal } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Button, Field, Modal } from './ui';
import { TASK_PRIORITIES } from '../../shared/permissions';
import { taskCreateSchema } from '../../shared/schemas';
import type { MemberOption } from './MentionTextarea';

export function TaskFormModal({
  open,
  onClose,
  defaultEventId,
  defaultPhaseId,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  defaultEventId?: number | null;
  defaultPhaseId?: number | null;
  onSaved?: (detail: any) => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [eventId, setEventId] = useState('');
  const [phaseId, setPhaseId] = useState('');
  const [statusId, setStatusId] = useState('');
  const [priority, setPriority] = useState('medium');
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [assigneeIds, setAssigneeIds] = useState<number[]>([]);
  const [dependsOnIds, setDependsOnIds] = useState<number[]>([]);
  const [depFilter, setDepFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const statusesQuery = useQuery({
    queryKey: ['task-statuses'],
    queryFn: () => apiGet<{ statuses: any[] }>('/api/task-statuses'),
    enabled: open && can('tasks.view'),
  });
  const usersQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => apiGet<{ users: MemberOption[] }>('/api/users/options'),
    enabled: open,
    staleTime: 60000,
  });
  const eventsQuery = useQuery({
    queryKey: ['events', 'options'],
    queryFn: () => apiGet<{ events: any[] }>('/api/events?archived=include'),
    enabled: open && can('events.view'),
  });
  const eventDetailQuery = useQuery({
    queryKey: ['event', eventId, 'phases-for-task'],
    queryFn: () => apiGet<any>(`/api/events/${eventId}`),
    enabled: open && !!eventId && can('events.view'),
  });
  const tasksQuery = useQuery({
    queryKey: ['tasks', 'for-dependencies'],
    queryFn: () => apiGet<{ tasks: any[] }>('/api/tasks'),
    enabled: open && can('tasks.view'),
  });

  const statuses = statusesQuery.data?.statuses ?? [];
  const users = usersQuery.data?.users ?? [];
  const events = (eventsQuery.data?.events ?? []).filter((e: any) => !e.archivedAt || String(e.id) === eventId);
  const phases: any[] = eventDetailQuery.data?.phases ?? [];

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setDescription('');
    setEventId(defaultEventId ? String(defaultEventId) : '');
    setPhaseId(defaultPhaseId ? String(defaultPhaseId) : '');
    setPriority('medium');
    setStartDate('');
    setDueDate('');
    setAssigneeIds([]);
    setDependsOnIds([]);
    setDepFilter('');
    setError(null);
    setStatusId('');
  }, [open, defaultEventId, defaultPhaseId]);

  useEffect(() => {
    if (!open) return;
    if (!statusId && statuses.length) {
      const def = statuses.find((s: any) => s.isDefault) ?? statuses[0];
      setStatusId(String(def.id));
    }
  }, [open, statuses, statusId]);

  const candidateDependencies = useMemo(() => {
    const q = depFilter.trim().toLowerCase();
    return (tasksQuery.data?.tasks ?? [])
      .filter((t: any) => !t.statusIsDone)
      .filter((t: any) => !q || `${t.title} ${t.eventName ?? ''}`.toLowerCase().includes(q));
  }, [tasksQuery.data, depFilter]);

  const toggleId = (list: number[], id: number, checked: boolean, setter: (next: number[]) => void) => {
    setter(checked ? (list.includes(id) ? list : [...list, id]) : list.filter((x) => x !== id));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const startIso = startDate ? fromDateTimeLocal(startDate) : null;
    const dueIso = dueDate ? fromDateTimeLocal(dueDate) : null;
    if (startIso && dueIso && dueIso < startIso) {
      setError('L’échéance doit être postérieure à la date de début.');
      return;
    }
    const payload = {
      title: title.trim(),
      description: description.trim(),
      eventId: eventId ? Number(eventId) : null,
      phaseId: phaseId ? Number(phaseId) : null,
      statusId: statusId ? Number(statusId) : undefined,
      priority,
      startDate: startIso,
      dueDate: dueIso,
      assigneeIds,
      dependsOnIds,
    };
    const parsed = taskCreateSchema.safeParse(payload);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Vérifiez les informations saisies.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiPost<any>('/api/tasks', parsed.data);
      queryClient.setQueryData(['task', res.task.id], res);
      toast.success('Tâche créée.');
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

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title="Nouvelle tâche"
      subtitle="Décrivez la tâche, fixez son échéance et attribuez-la à un ou plusieurs membres."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Annuler
          </Button>
          <Button type="submit" form="task-create-form" loading={saving}>
            Créer la tâche
          </Button>
        </>
      }
    >
      <form id="task-create-form" className="stack" onSubmit={submit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            {error}
          </div>
        )}
        <div className="form-grid">
          <Field label="Titre de la tâche" required full>
            <input
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex. Préparer le planning des bénévoles"
              maxLength={200}
              autoFocus
              required
            />
          </Field>
          <Field label="Description" full>
            <textarea
              className="textarea"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Contexte, attendus, liens utiles…"
              maxLength={5000}
            />
          </Field>
          <Field label="Événement" hint="Optionnel — rattache la tâche à un événement et à ses phases.">
            <select
              className="select"
              value={eventId}
              onChange={(e) => {
                setEventId(e.target.value);
                setPhaseId('');
              }}
              disabled={!can('events.view')}
            >
              <option value="">Aucun événement (tâche du collectif)</option>
              {events.map((ev: any) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                  {ev.archivedAt ? ' (archivé)' : ''}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Phase de préparation" hint={eventId ? 'Regroupe la tâche dans une phase de l’événement.' : 'Choisissez d’abord un événement.'}>
            <select className="select" value={phaseId} onChange={(e) => setPhaseId(e.target.value)} disabled={!eventId}>
              <option value="">Aucune phase</option>
              {phases.map((p: any) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Statut">
            <select className="select" value={statusId} onChange={(e) => setStatusId(e.target.value)}>
              {statuses.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priorité">
            <select className="select" value={priority} onChange={(e) => setPriority(e.target.value)}>
              {TASK_PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Date de début">
            <input className="input" type="datetime-local" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Échéance">
            <input className="input" type="datetime-local" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
        </div>

        <div className="form-section">
          <div className="form-section-title">Membres assignés</div>
          <p className="small muted" style={{ marginTop: -4, marginBottom: 8 }}>
            Les membres assignés reçoivent une notification et retrouvent la tâche dans « Mes tâches ».
          </p>
          {users.length === 0 ? (
            <p className="small muted">Aucun membre actif disponible.</p>
          ) : (
            <div className="checkbox-grid">
              {users.map((u) => (
                <label className="check" key={u.id}>
                  <input
                    type="checkbox"
                    checked={assigneeIds.includes(u.id)}
                    onChange={(e) => toggleId(assigneeIds, u.id, e.target.checked, setAssigneeIds)}
                  />
                  <span>
                    {u.firstName} {u.lastName}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        {can('tasks.view') && (
          <div className="form-section">
            <div className="form-section-title">Dépendances (optionnel)</div>
            <p className="small muted" style={{ marginTop: -4, marginBottom: 8 }}>
              La tâche ne pourra pas être terminée tant que les tâches prérequises ne le sont pas. Les cycles sont refusés.
            </p>
            <input
              className="input input-sm"
              style={{ maxWidth: 300, marginBottom: 8 }}
              placeholder="Filtrer les tâches prérequises…"
              value={depFilter}
              onChange={(e) => setDepFilter(e.target.value)}
            />
            <div className="checkbox-grid">
              {candidateDependencies.length === 0 ? (
                <span className="small muted">Aucune tâche ouverte disponible.</span>
              ) : (
                candidateDependencies.map((t: any) => (
                  <label className="check" key={t.id}>
                    <input
                      type="checkbox"
                      checked={dependsOnIds.includes(t.id)}
                      onChange={(e) => toggleId(dependsOnIds, t.id, e.target.checked, setDependsOnIds)}
                    />
                    <span>
                      {t.title}
                      {t.eventName ? <span className="muted small"> · {t.eventName}</span> : null}
                    </span>
                  </label>
                ))
              )}
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
}
