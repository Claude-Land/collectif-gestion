import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from '../lib/api';
import { useToast } from '../context/ToastContext';
import { Badge, Button, ErrorState, Field, LoadingBlock, Modal } from './ui';

const DEFAULT_COLOR = '#64748b';

export function StatusManagerModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [color, setColor] = useState(DEFAULT_COLOR);
  const [isDone, setIsDone] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [replacementId, setReplacementId] = useState('');
  const [deleting, setDeleting] = useState(false);

  const statusesQuery = useQuery({
    queryKey: ['task-statuses'],
    queryFn: () => apiGet<{ statuses: any[] }>('/api/task-statuses'),
    enabled: open,
  });
  const statuses: any[] = statusesQuery.data?.statuses ?? [];

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['task-statuses'] }),
      queryClient.invalidateQueries({ queryKey: ['tasks'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['task'] }),
    ]);
  };

  const resetForm = () => {
    setName('');
    setColor(DEFAULT_COLOR);
    setIsDone(false);
    setEditingId(null);
    setError(null);
  };

  const startEdit = (status: any) => {
    setEditingId(status.id);
    setName(status.name);
    setColor(status.color);
    setIsDone(status.isDone);
    setError(null);
    setDeleteTarget(null);
  };

  const submit = async () => {
    setError(null);
    if (name.trim().length < 2) {
      setError('Le nom du statut doit contenir au moins 2 caractères.');
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await apiPatch(`/api/task-statuses/${editingId}`, { name: name.trim(), color, isDone });
        toast.success('Statut mis à jour.');
      } else {
        await apiPost('/api/task-statuses', { name: name.trim(), color, isDone });
        toast.success('Statut créé.');
      }
      resetForm();
      await refreshAll();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const move = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= statuses.length) return;
    const ids = statuses.map((s) => s.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    setReordering(true);
    setError(null);
    try {
      const res = await apiPost<{ statuses: any[] }>('/api/task-statuses/reorder', { ids });
      queryClient.setQueryData(['task-statuses'], res);
      await refreshAll();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setReordering(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setError(null);
    if (deleteTarget.taskCount > 0 && !replacementId) {
      setError('Choisissez le statut qui remplacera celui-ci pour les tâches concernées.');
      return;
    }
    setDeleting(true);
    try {
      const query = replacementId ? `?replacementId=${replacementId}` : '';
      await apiDelete(`/api/task-statuses/${deleteTarget.id}${query}`);
      toast.success('Statut supprimé et tâches réattribuées.');
      if (editingId === deleteTarget.id) resetForm();
      setDeleteTarget(null);
      setReplacementId('');
      await refreshAll();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving && !deleting) {
          setDeleteTarget(null);
          setError(null);
          onClose();
        }
      }}
      title="Gérer les statuts des tâches"
      subtitle="Créez vos propres étapes de travail, réordonnez-les et choisissez celles qui marquent une tâche comme terminée."
      size="lg"
      footer={
        <Button variant="secondary" onClick={onClose} disabled={saving || deleting}>
          Fermer
        </Button>
      }
    >
      {statusesQuery.isLoading ? (
        <LoadingBlock label="Chargement des statuts…" />
      ) : statusesQuery.isError ? (
        <ErrorState message={errorMessage(statusesQuery.error)} onRetry={() => void statusesQuery.refetch()} />
      ) : (
        <div className="status-manager">
          {error && (
            <div className="form-error-banner" role="alert">
              {error}
            </div>
          )}

          <div className="status-form">
            <div className="form-section-title" style={{ marginBottom: 8 }}>
              {editingId ? 'Modifier le statut' : 'Ajouter un statut'}
            </div>
            <div className="status-form-row">
              <Field label="Nom" className="grow">
                <input
                  className="input"
                  placeholder="Ex. En attente de validation"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={40}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void submit();
                    }
                  }}
                />
              </Field>
              <Field label="Couleur">
                <div className="status-color-field">
                  <input
                    type="color"
                    className="input input-color"
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                    aria-label="Couleur du statut"
                  />
                  <span className="small muted">{color}</span>
                </div>
              </Field>
              <label className="check status-done-check">
                <input type="checkbox" checked={isDone} onChange={(e) => setIsDone(e.target.checked)} />
                <span>Marque la tâche comme terminée</span>
              </label>
              <div className="status-form-actions">
                <Button icon={editingId ? <Check size={15} /> : <Plus size={15} />} loading={saving} onClick={() => void submit()}>
                  {editingId ? 'Enregistrer' : 'Ajouter'}
                </Button>
                {editingId && (
                  <Button variant="ghost" icon={<X size={15} />} onClick={resetForm} disabled={saving}>
                    Annuler
                  </Button>
                )}
              </div>
            </div>
            <p className="small muted" style={{ marginTop: 8 }}>
              Les statuts « terminé » comptent dans l’avancement des événements et permettent de terminer les tâches
              dépendantes. Au moins un statut doit toujours exister.
            </p>
          </div>

          <ul className="status-list">
            {statuses.map((status, index) => (
              <li key={status.id} className="status-row">
                {deleteTarget?.id === status.id ? (
                  <div className="status-delete">
                    <p>
                      Supprimer le statut <strong>« {status.name} »</strong>
                      {status.taskCount > 0
                        ? ` ? ${status.taskCount} tâche${status.taskCount > 1 ? 's' : ''} doi${status.taskCount > 1 ? 'vent' : 't'} être réattribuée${status.taskCount > 1 ? 's' : ''}.`
                        : ' ? Aucune tâche n’utilise ce statut.'}
                    </p>
                    {status.taskCount > 0 && (
                      <select
                        className="select select-sm"
                        value={replacementId}
                        onChange={(e) => setReplacementId(e.target.value)}
                        aria-label="Statut de remplacement"
                      >
                        <option value="">Choisir le statut de remplacement…</option>
                        {statuses
                          .filter((s) => s.id !== status.id)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                              {s.isDone ? ' (terminé)' : ''}
                            </option>
                          ))}
                      </select>
                    )}
                    <div className="row">
                      <Button variant="danger" size="sm" loading={deleting} onClick={() => void confirmDelete()}>
                        Confirmer la suppression
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setDeleteTarget(null);
                          setReplacementId('');
                          setError(null);
                        }}
                        disabled={deleting}
                      >
                        Annuler
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="status-row-order">
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => void move(index, -1)}
                        disabled={index === 0 || reordering}
                        aria-label={`Monter ${status.name}`}
                        title="Monter"
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => void move(index, 1)}
                        disabled={index === statuses.length - 1 || reordering}
                        aria-label={`Descendre ${status.name}`}
                        title="Descendre"
                      >
                        <ArrowDown size={15} />
                      </button>
                    </div>
                    <span className="status-dot" style={{ background: status.color }} />
                    <div className="grow">
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <strong>{status.name}</strong>
                        {status.isDefault && <Badge tone="outline">Par défaut</Badge>}
                        {status.isDone && <Badge tone="green">Terminé</Badge>}
                      </div>
                      <span className="small muted">
                        {status.taskCount} tâche{status.taskCount > 1 ? 's' : ''} · position {index + 1}
                      </span>
                    </div>
                    <div className="table-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => startEdit(status)}
                        aria-label={`Modifier ${status.name}`}
                        title="Modifier"
                        disabled={reordering || deleting}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        onClick={() => {
                          setDeleteTarget(status);
                          setReplacementId('');
                          setError(null);
                        }}
                        aria-label={`Supprimer ${status.name}`}
                        title="Supprimer"
                        disabled={statuses.length <= 1 || reordering || deleting}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
