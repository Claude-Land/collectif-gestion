import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays,
  Check,
  Clock,
  ExternalLink,
  GitBranch,
  History,
  Link2,
  ListChecks,
  Lock,
  Pencil,
  Plus,
  Save,
  Trash2,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from '../lib/api';
import { dueMeta, formatDateTime, toDateTimeLocal, fromDateTimeLocal, formatDateShort } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  AvatarStack,
  Badge,
  BadgeWithColor,
  Button,
  DetailRow,
  ErrorState,
  Field,
  LoadingBlock,
  Modal,
  ProgressBar,
} from './ui';
import { AttachmentsSection } from './AttachmentsSection';
import { CommentsSection } from './CommentsSection';
import { taskUpdateSchema } from '../../shared/schemas';
import { TASK_PRIORITIES, labelFor } from '../../shared/permissions';
import type { MemberOption } from './MentionTextarea';

type TaskFormState = {
  title: string;
  description: string;
  statusId: string;
  priority: string;
  dueDate: string;
  startDate: string;
  eventId: string;
  phaseId: string;
  assigneeIds: number[];
};

const EMPTY_FORM: TaskFormState = {
  title: '',
  description: '',
  statusId: '',
  priority: 'medium',
  dueDate: '',
  startDate: '',
  eventId: '',
  phaseId: '',
  assigneeIds: [],
};

function priorityTone(priority: string): 'red' | 'amber' | 'blue' | 'neutral' {
  if (priority === 'urgent') return 'red';
  if (priority === 'high') return 'amber';
  if (priority === 'medium') return 'blue';
  return 'neutral';
}

export function TaskDetailModal({
  taskId,
  open,
  onClose,
  onChanged,
  onOpenTask,
}: {
  taskId: number | null;
  open: boolean;
  onClose: () => void;
  onChanged?: () => void;
  onOpenTask?: (id: number) => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const loadedRef = useRef<number | null>(null);

  const [form, setForm] = useState<TaskFormState>(EMPTY_FORM);
  const [dirty, setDirty] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [assigneeFilter, setAssigneeFilter] = useState('');

  const [newSubtask, setNewSubtask] = useState('');
  const [subBusy, setSubBusy] = useState<number | 'add' | null>(null);
  const [editingSub, setEditingSub] = useState<{ id: number; title: string } | null>(null);

  const [depSelect, setDepSelect] = useState('');
  const [depBusy, setDepBusy] = useState(false);
  const [depError, setDepError] = useState<string | null>(null);

  const activeTaskId = open && taskId ? taskId : null;
  const detailQuery = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => apiGet<any>(`/api/tasks/${taskId}`),
    enabled: !!activeTaskId,
  });
  const detail = detailQuery.data && detailQuery.data.task?.id === taskId ? detailQuery.data : undefined;
  const permissions = detail?.permissions;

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
    enabled: open && !!permissions?.canManageStructure && can('events.view'),
  });
  const phasesQuery = useQuery({
    queryKey: ['event', form.eventId, 'phases-for-task'],
    queryFn: () => apiGet<any>(`/api/events/${form.eventId}`),
    enabled: open && !!form.eventId && !!permissions?.canManageStructure && can('events.view'),
  });
  const depTasksQuery = useQuery({
    queryKey: ['tasks', 'for-dependencies'],
    queryFn: () => apiGet<{ tasks: any[] }>('/api/tasks'),
    enabled: open && !!permissions?.canManageStructure,
  });

  const statuses = statusesQuery.data?.statuses ?? [];
  const users = usersQuery.data?.users ?? [];
  const events = eventsQuery.data?.events ?? [];
  const phases: any[] = phasesQuery.data?.phases ?? [];

  const applyForm = (data: any) => {
    const t = data.task;
    setForm({
      title: t.title ?? '',
      description: t.description ?? '',
      statusId: String(t.statusId ?? ''),
      priority: t.priority ?? 'medium',
      dueDate: toDateTimeLocal(t.dueDate),
      startDate: toDateTimeLocal(t.startDate),
      eventId: t.eventId ? String(t.eventId) : '',
      phaseId: t.phaseId ? String(t.phaseId) : '',
      assigneeIds: (data.assignees ?? []).map((a: any) => a.id),
    });
  };

  useEffect(() => {
    if (!open) {
      loadedRef.current = null;
      return;
    }
    if (detail && taskId && loadedRef.current !== taskId) {
      loadedRef.current = taskId;
      applyForm(detail);
      setDirty(false);
      setDetailError(null);
      setNewSubtask('');
      setEditingSub(null);
      setDepSelect('');
      setDepError(null);
      setAssigneeFilter('');
    }
  }, [open, taskId, detail]);

  const setDetailData = (data: any) => {
    if (taskId) queryClient.setQueryData(['task', taskId], data);
  };

  const invalidateLists = async () => {
    onChanged?.();
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['tasks'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['events'] }),
      queryClient.invalidateQueries({ queryKey: ['notifications-summary'] }),
    ]);
  };

  const updateForm = (patch: Partial<TaskFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  const requestClose = () => {
    if (saving) return;
    if (dirty && !window.confirm('Des modifications ne sont pas enregistrées. Fermer sans enregistrer ?')) return;
    onClose();
  };

  const save = async () => {
    if (!detail || !taskId || !permissions?.canEdit) return;
    setDetailError(null);
    const startIso = fromDateTimeLocal(form.startDate);
    const dueIso = fromDateTimeLocal(form.dueDate);
    if (startIso && dueIso && dueIso < startIso) {
      setDetailError('L’échéance doit être postérieure à la date de début.');
      return;
    }
    const payload: Record<string, unknown> = {
      title: form.title.trim(),
      description: form.description.trim(),
      statusId: form.statusId ? Number(form.statusId) : undefined,
      priority: form.priority,
      dueDate: dueIso,
      startDate: startIso,
    };
    if (permissions.canManageStructure) {
      payload.eventId = form.eventId ? Number(form.eventId) : null;
      payload.phaseId = form.phaseId ? Number(form.phaseId) : null;
      payload.assigneeIds = form.assigneeIds;
    }
    const parsed = taskUpdateSchema.safeParse(payload);
    if (!parsed.success) {
      setDetailError(parsed.error.issues[0]?.message ?? 'Vérifiez les informations saisies.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiPatch<any>(`/api/tasks/${taskId}`, parsed.data);
      setDetailData(res);
      applyForm(res);
      setDirty(false);
      toast.success('Tâche enregistrée.');
      await invalidateLists();
      await queryClient.invalidateQueries({ queryKey: ['event'] });
    } catch (err) {
      setDetailError(errorMessage(err));
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const removeTask = async () => {
    if (!detail || !taskId) return;
    if (!window.confirm(`Supprimer définitivement la tâche « ${detail.task.title} » ? Les commentaires et fichiers associés seront aussi supprimés.`)) return;
    setDeleting(true);
    try {
      await apiDelete(`/api/tasks/${taskId}`);
      toast.success('Tâche supprimée.');
      queryClient.removeQueries({ queryKey: ['task', taskId] });
      loadedRef.current = null;
      await invalidateLists();
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  // ------------------------------ Sous-tâches ------------------------------

  const addSubtask = async () => {
    if (!taskId || !newSubtask.trim()) return;
    setSubBusy('add');
    try {
      const res = await apiPost<any>(`/api/tasks/${taskId}/subtasks`, { title: newSubtask.trim() });
      setDetailData(res);
      setNewSubtask('');
      void invalidateLists();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSubBusy(null);
    }
  };

  const toggleSubtask = async (subtask: any) => {
    if (!taskId) return;
    setSubBusy(subtask.id);
    try {
      const res = await apiPatch<any>(`/api/subtasks/${subtask.id}`, { isDone: !subtask.isDone });
      setDetailData(res);
      void invalidateLists();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSubBusy(null);
    }
  };

  const saveSubtaskTitle = async () => {
    if (!taskId || !editingSub) return;
    if (!editingSub.title.trim()) {
      toast.error('L’intitulé de la sous-tâche ne peut pas être vide.');
      return;
    }
    setSubBusy(editingSub.id);
    try {
      const res = await apiPatch<any>(`/api/subtasks/${editingSub.id}`, { title: editingSub.title.trim() });
      setDetailData(res);
      setEditingSub(null);
      void invalidateLists();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSubBusy(null);
    }
  };

  const deleteSubtask = async (subtask: any) => {
    if (!taskId) return;
    if (!window.confirm(`Supprimer la sous-tâche « ${subtask.title} » ?`)) return;
    setSubBusy(subtask.id);
    try {
      const res = await apiDelete<any>(`/api/subtasks/${subtask.id}`);
      setDetailData(res);
      void invalidateLists();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSubBusy(null);
    }
  };

  // ------------------------------ Dépendances ------------------------------

  const addDependency = async () => {
    if (!taskId || !depSelect) return;
    setDepError(null);
    setDepBusy(true);
    try {
      const res = await apiPost<any>(`/api/tasks/${taskId}/dependencies`, { dependsOnTaskId: Number(depSelect) });
      setDetailData(res);
      setDepSelect('');
      toast.success('Dépendance ajoutée.');
      void invalidateLists();
    } catch (err) {
      setDepError(errorMessage(err));
    } finally {
      setDepBusy(false);
    }
  };

  const removeDependency = async (depId: number, title: string) => {
    if (!taskId) return;
    if (!window.confirm(`Retirer la dépendance « ${title} » ?`)) return;
    setDepError(null);
    setDepBusy(true);
    try {
      const res = await apiDelete<any>(`/api/tasks/${taskId}/dependencies/${depId}`);
      setDetailData(res);
      void invalidateLists();
    } catch (err) {
      setDepError(errorMessage(err));
    } finally {
      setDepBusy(false);
    }
  };

  const candidateDependencies = useMemo(() => {
    if (!detail) return [];
    const excluded = new Set<number>([
      detail.task.id,
      ...detail.dependencies.map((d: any) => d.id),
      ...detail.dependents.map((d: any) => d.id),
    ]);
    return (depTasksQuery.data?.tasks ?? []).filter((t: any) => {
      if (excluded.has(t.id)) return false;
      if (detail.task.statusIsDone && !t.statusIsDone) return false;
      return true;
    });
  }, [depTasksQuery.data, detail]);

  const filteredUsers = users.filter((u) => {
    const q = assigneeFilter.trim().toLowerCase();
    if (!q) return true;
    return `${u.firstName} ${u.lastName} ${u.email ?? ''}`.toLowerCase().includes(q);
  });

  const footer = detail ? (
    <>
      {permissions?.canDelete && (
        <Button
          variant="danger-ghost"
          icon={<Trash2 size={15} />}
          onClick={() => void removeTask()}
          loading={deleting}
          className="left"
        >
          Supprimer la tâche
        </Button>
      )}
      <Button variant="secondary" onClick={requestClose} disabled={saving}>
        Fermer
      </Button>
      {permissions?.canEdit && (
        <Button icon={<Save size={15} />} loading={saving} disabled={!dirty} onClick={() => void save()}>
          Enregistrer
        </Button>
      )}
    </>
  ) : (
    <Button variant="secondary" onClick={onClose}>
      Fermer
    </Button>
  );

  const due = detail ? dueMeta(detail.task.dueDate) : null;
  const subtasks = detail?.subtasks ?? [];
  const doneSubtasks = subtasks.filter((s: any) => s.isDone).length;

  return (
    <Modal
      open={open && !!taskId}
      onClose={requestClose}
      title="Détail de la tâche"
      subtitle={
        detail
          ? `Tâche #${detail.task.id} · créée par ${
              detail.task.createdBy ? `${detail.task.createdBy.firstName} ${detail.task.createdBy.lastName}` : 'un membre'
            } le ${formatDateTime(detail.task.createdAt)}`
          : undefined
      }
      size="xl"
      footer={footer}
    >
      {!detail && detailQuery.isLoading && <LoadingBlock label="Chargement de la tâche…" />}
      {!detail && detailQuery.isError && (
        <ErrorState message={errorMessage(detailQuery.error)} onRetry={() => void detailQuery.refetch()} />
      )}
      {detail && (
        <div className="task-detail">
          {detailError && (
            <div className="form-error-banner" role="alert">
              {detailError}
            </div>
          )}

          <div className="task-detail-top">
            <div className="row-wrap">
              <BadgeWithColor color={detail.task.statusColor}>{detail.task.statusName}</BadgeWithColor>
              <Badge tone={priorityTone(detail.task.priority)}>Priorité {labelFor(TASK_PRIORITIES, detail.task.priority)}</Badge>
              {detail.task.dueDate && (
                <span className={`due-pill due-${detail.task.statusIsDone ? 'normal' : due?.tone}`}>
                  <Clock size={12} /> {due?.label}
                </span>
              )}
              {detail.task.completedAt && (
                <span className="small muted">Terminée le {formatDateTime(detail.task.completedAt)}</span>
              )}
            </div>
            {detail.task.eventId && (
              <Link to={`/evenements/${detail.task.eventId}`} className="btn btn-secondary btn-sm">
                <ExternalLink size={14} /> Espace événement
              </Link>
            )}
          </div>

          {!permissions?.canManageStructure && permissions?.canEdit && (
            <div className="info-banner">
              <Lock size={15} /> Votre rôle vous permet de mettre à jour cette tâche, mais pas de modifier ses assignés, son
              événement ou ses dépendances.
            </div>
          )}

          {/* ------------------------------ Informations ------------------------------ */}
          <section className="task-section">
            <h3 className="task-section-title">
              <Pencil size={15} /> Informations
            </h3>
            {permissions?.canEdit ? (
              <>
                <div className="form-grid">
                  <Field label="Titre" required full>
                    <input
                      className="input"
                      value={form.title}
                      onChange={(e) => updateForm({ title: e.target.value })}
                      maxLength={200}
                    />
                  </Field>
                  <Field label="Description" full>
                    <textarea
                      className="textarea"
                      rows={3}
                      value={form.description}
                      onChange={(e) => updateForm({ description: e.target.value })}
                      placeholder="Ajoutez du contexte, des consignes ou des liens…"
                      maxLength={5000}
                    />
                  </Field>
                  <Field label="Statut">
                    <select className="select" value={form.statusId} onChange={(e) => updateForm({ statusId: e.target.value })}>
                      {statuses.length === 0 && <option value={form.statusId}>{detail.task.statusName}</option>}
                      {statuses.map((s: any) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                          {s.isDone ? ' (terminée)' : ''}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Priorité">
                    <select className="select" value={form.priority} onChange={(e) => updateForm({ priority: e.target.value })}>
                      {TASK_PRIORITIES.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Date de début">
                    <input
                      className="input"
                      type="datetime-local"
                      value={form.startDate}
                      onChange={(e) => updateForm({ startDate: e.target.value })}
                    />
                  </Field>
                  <Field label="Échéance">
                    <input
                      className="input"
                      type="datetime-local"
                      value={form.dueDate}
                      onChange={(e) => updateForm({ dueDate: e.target.value })}
                    />
                  </Field>
                  {permissions.canManageStructure && (
                    <>
                      <Field label="Événement">
                        <select
                          className="select"
                          value={form.eventId}
                          onChange={(e) => updateForm({ eventId: e.target.value, phaseId: '' })}
                        >
                          <option value="">Aucun événement</option>
                          {events.map((ev: any) => (
                            <option key={ev.id} value={ev.id}>
                              {ev.name}
                              {ev.archivedAt ? ' (archivé)' : ''}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Phase">
                        <select
                          className="select"
                          value={form.phaseId}
                          onChange={(e) => updateForm({ phaseId: e.target.value })}
                          disabled={!form.eventId}
                        >
                          <option value="">Aucune phase</option>
                          {phases.map((p: any) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                    </>
                  )}
                </div>
                {!permissions.canManageStructure && (detail.task.eventName || detail.task.phaseName) && (
                  <p className="small muted mt-8">
                    Rattachement : {detail.task.eventName ?? 'Aucun événement'}
                    {detail.task.phaseName ? ` · Phase : ${detail.task.phaseName}` : ''}
                  </p>
                )}
                {dirty && (
                  <div className="dirty-hint">
                    <Clock size={14} /> Modifications non enregistrées — utilisez « Enregistrer » en bas de la fenêtre.
                  </div>
                )}
              </>
            ) : (
              <>
                <h4 className="task-readonly-title">{detail.task.title}</h4>
                <p className="task-readonly-desc">{detail.task.description || 'Aucune description.'}</p>
                <div className="mt-12">
                  <DetailRow label="Événement">{detail.task.eventName ?? 'Aucun'}</DetailRow>
                  <DetailRow label="Phase">{detail.task.phaseName ?? 'Aucune'}</DetailRow>
                  <DetailRow label="Créée le">{formatDateTime(detail.task.createdAt)}</DetailRow>
                </div>
              </>
            )}
          </section>

          {/* ------------------------------ Assignation ------------------------------ */}
          <section className="task-section">
            <h3 className="task-section-title">
              <Users size={15} /> Assignation & délégation
            </h3>
            {permissions?.canManageStructure ? (
              <>
                <p className="small muted" style={{ marginTop: -4, marginBottom: 8 }}>
                  Cochez ou décochez les membres pour réattribuer ou déléguer la tâche. Les personnes ajoutées sont notifiées
                  après enregistrement.
                </p>
                <input
                  className="input input-sm"
                  style={{ maxWidth: 280, marginBottom: 8 }}
                  placeholder="Filtrer les membres…"
                  value={assigneeFilter}
                  onChange={(e) => setAssigneeFilter(e.target.value)}
                />
                {filteredUsers.length === 0 ? (
                  <p className="small muted">Aucun membre ne correspond à ce filtre.</p>
                ) : (
                  <div className="checkbox-grid">
                    {filteredUsers.map((u) => (
                      <label className="check" key={u.id}>
                        <input
                          type="checkbox"
                          checked={form.assigneeIds.includes(u.id)}
                          onChange={(e) =>
                            updateForm({
                              assigneeIds: e.target.checked
                                ? [...form.assigneeIds, u.id]
                                : form.assigneeIds.filter((id) => id !== u.id),
                            })
                          }
                        />
                        <span>
                          {u.firstName} {u.lastName}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
                {detail.assignees.length > 0 && (
                  <div className="row-wrap mt-8">
                    <span className="small muted">Assignés actuellement :</span>
                    <AvatarStack users={detail.assignees} max={8} size="xs" />
                    <span className="small muted">
                      {detail.assignees.map((a: any) => `${a.firstName} ${a.lastName}`).join(', ')}
                    </span>
                  </div>
                )}
              </>
            ) : detail.assignees.length > 0 ? (
              <div className="row-wrap">
                <AvatarStack users={detail.assignees} max={6} size="sm" />
                <span>
                  {detail.assignees.map((a: any) => `${a.firstName} ${a.lastName}`).join(', ')}
                </span>
              </div>
            ) : (
              <p className="small muted">
                <UserRound size={14} /> Aucun membre assigné.
              </p>
            )}
          </section>

          {/* ------------------------------ Sous-tâches ------------------------------ */}
          <section className="task-section">
            <div className="task-section-head">
              <h3 className="task-section-title">
                <ListChecks size={15} /> Sous-tâches & checklist
              </h3>
              <span className="small muted">
                {doneSubtasks}/{subtasks.length} terminée{doneSubtasks > 1 ? 's' : ''}
              </span>
            </div>
            {subtasks.length > 0 && (
              <ProgressBar value={subtasks.length ? (doneSubtasks / subtasks.length) * 100 : 0} thin />
            )}
            <ul className="subtask-list">
              {subtasks.map((subtask: any) => (
                <li key={subtask.id} className={`subtask-item ${subtask.isDone ? 'subtask-done' : ''}`}>
                  {editingSub && editingSub.id === subtask.id ? (
                    <>
                      <input
                        className="input input-sm grow"
                        value={editingSub.title}
                        onChange={(e) => setEditingSub((prev) => (prev ? { ...prev, title: e.target.value } : prev))}
                        maxLength={200}
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void saveSubtaskTitle();
                          }
                          if (e.key === 'Escape') setEditingSub(null);
                        }}
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => void saveSubtaskTitle()}
                        disabled={subBusy === subtask.id}
                        aria-label="Enregistrer la sous-tâche"
                      >
                        <Check size={16} />
                      </button>
                      <button type="button" className="icon-btn" onClick={() => setEditingSub(null)} aria-label="Annuler">
                        <X size={16} />
                      </button>
                    </>
                  ) : (
                    <>
                      <label className="check grow">
                        <input
                          type="checkbox"
                          checked={subtask.isDone}
                          disabled={!permissions?.canEdit || subBusy === subtask.id}
                          onChange={() => void toggleSubtask(subtask)}
                        />
                        <span>{subtask.title}</span>
                      </label>
                      {permissions?.canEdit && (
                        <>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => setEditingSub({ id: subtask.id, title: subtask.title })}
                            aria-label="Renommer la sous-tâche"
                            title="Renommer"
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn danger"
                            onClick={() => void deleteSubtask(subtask)}
                            disabled={subBusy === subtask.id}
                            aria-label="Supprimer la sous-tâche"
                            title="Supprimer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
            {permissions?.canEdit && (
              <div className="subtask-add">
                <input
                  className="input"
                  placeholder="Ajouter une étape à la checklist…"
                  value={newSubtask}
                  onChange={(e) => setNewSubtask(e.target.value)}
                  maxLength={200}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void addSubtask();
                    }
                  }}
                />
                <Button
                  variant="secondary"
                  icon={<Plus size={15} />}
                  loading={subBusy === 'add'}
                  disabled={!newSubtask.trim()}
                  onClick={() => void addSubtask()}
                >
                  Ajouter
                </Button>
              </div>
            )}
          </section>

          {/* ------------------------------ Dépendances ------------------------------ */}
          <section className="task-section">
            <div className="task-section-head">
              <h3 className="task-section-title">
                <GitBranch size={15} /> Dépendances
              </h3>
            </div>
            <p className="small muted" style={{ marginTop: -4, marginBottom: 10 }}>
              Une tâche ne peut pas être terminée tant que ses tâches prérequises ne sont pas terminées. Les dépendances
              circulaires sont interdites.
            </p>
            {depError && (
              <div className="form-error-banner" role="alert">
                {depError}
              </div>
            )}
            <div className="dep-grid">
              <div>
                <div className="dep-label">Bloquée par ({detail.dependencies.length})</div>
                {detail.dependencies.length === 0 ? (
                  <p className="small muted">Aucune tâche prérequise.</p>
                ) : (
                  <ul className="dep-list">
                    {detail.dependencies.map((dep: any) => (
                      <li key={dep.id} className="dep-item">
                        <span className="grow">
                          {onOpenTask ? (
                            <button type="button" className="link-btn dep-title" onClick={() => onOpenTask(dep.id)}>
                              {dep.title}
                            </button>
                          ) : (
                            <span className="dep-title">{dep.title}</span>
                          )}
                          <span className="dep-meta">
                            <BadgeWithColor color={dep.statusColor}>{dep.statusName}</BadgeWithColor>
                            {dep.dueDate && <span className="small muted">{formatDateShort(dep.dueDate)}</span>}
                          </span>
                        </span>
                        {permissions?.canManageStructure && (
                          <button
                            type="button"
                            className="icon-btn danger"
                            disabled={depBusy}
                            onClick={() => void removeDependency(dep.id, dep.title)}
                            aria-label={`Retirer la dépendance ${dep.title}`}
                            title="Retirer"
                          >
                            <X size={15} />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {permissions?.canManageStructure && (
                  <div className="dep-add">
                    <select
                      className="select"
                      value={depSelect}
                      onChange={(e) => setDepSelect(e.target.value)}
                      aria-label="Choisir une tâche prérequise"
                    >
                      <option value="">Ajouter une tâche prérequise…</option>
                      {candidateDependencies.map((t: any) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                          {t.eventName ? ` — ${t.eventName}` : ''}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="secondary"
                      icon={<Link2 size={14} />}
                      loading={depBusy}
                      disabled={!depSelect}
                      onClick={() => void addDependency()}
                    >
                      Lier
                    </Button>
                  </div>
                )}
              </div>
              <div>
                <div className="dep-label">Tâches qui en dépendent ({detail.dependents.length})</div>
                {detail.dependents.length === 0 ? (
                  <p className="small muted">Aucune tâche ne dépend de celle-ci.</p>
                ) : (
                  <ul className="dep-list">
                    {detail.dependents.map((dep: any) => (
                      <li key={dep.id} className="dep-item">
                        <span className="grow">
                          {onOpenTask ? (
                            <button type="button" className="link-btn dep-title" onClick={() => onOpenTask(dep.id)}>
                              {dep.title}
                            </button>
                          ) : (
                            <span className="dep-title">{dep.title}</span>
                          )}
                          <span className="dep-meta">
                            <BadgeWithColor color={dep.statusColor}>{dep.statusName}</BadgeWithColor>
                            {dep.dueDate && <span className="small muted">{formatDateShort(dep.dueDate)}</span>}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>

          {/* ------------------------------ Pièces jointes ------------------------------ */}
          <section className="task-section">
            <h3 className="task-section-title">
              <CalendarDays size={15} /> Pièces jointes
            </h3>
            <AttachmentsSection
              entityType="task"
              entityId={detail.task.id}
              canManage={!!permissions?.canEdit}
              onChanged={() => {
                void queryClient.invalidateQueries({ queryKey: ['task', detail.task.id] });
                void invalidateLists();
              }}
            />
          </section>

          {/* ------------------------------ Commentaires ------------------------------ */}
          <section className="task-section">
            <h3 className="task-section-title">Commentaires & échanges</h3>
            <CommentsSection
              entityType="task"
              entityId={detail.task.id}
              comments={detail.comments}
              canComment={detail.permissions.canComment}
              onCommentsChange={(comments) => {
                setDetailData({ ...detail, comments });
                void queryClient.invalidateQueries({ queryKey: ['task', detail.task.id] });
                void invalidateLists();
              }}
            />
          </section>

          {/* ------------------------------ Historique ------------------------------ */}
          <section className="task-section">
            <h3 className="task-section-title">
              <History size={15} /> Historique des actions
            </h3>
            {detail.history.length === 0 ? (
              <p className="small muted">Aucune action enregistrée pour cette tâche.</p>
            ) : (
              <ul className="task-history">
                {detail.history.map((item: any) => (
                  <li key={item.id} className="task-history-item">
                    <span className="task-history-dot" />
                    <div>
                      <p>{item.summary}</p>
                      <span className="small muted" title={formatDateTime(item.createdAt)}>
                        {formatDateTime(item.createdAt)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
