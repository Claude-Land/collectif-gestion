import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPatch, apiPost, errorMessage, fieldError } from '../lib/api';
import { fromDateTimeLocal, toDateTimeLocal } from '../lib/format';
import { Button, Field, Modal, Spinner } from './ui';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { EVENT_STATUSES } from '../../shared/permissions';
import { eventCreateSchema, eventUpdateSchema } from '../../shared/schemas';

type TeamEntry = { userId: number; teamRole: string };

function defaultStart(): string {
  const d = new Date();
  d.setDate(d.getDate() + 14);
  d.setHours(18, 0, 0, 0);
  return toDateTimeLocal(d.toISOString());
}

function defaultEnd(): string {
  const d = new Date();
  d.setDate(d.getDate() + 14);
  d.setHours(23, 0, 0, 0);
  return toDateTimeLocal(d.toISOString());
}

export function EventFormModal({
  open,
  onClose,
  event,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  event?: any | null;
  onSaved?: (detail: any) => void;
}) {
  const isEdit = !!event?.id;
  const queryClient = useQueryClient();
  const toast = useToast();
  const { user, can } = useAuth();
  const initialized = useRef(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [venueId, setVenueId] = useState('');
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [status, setStatus] = useState('planned');
  const [managerId, setManagerId] = useState('');
  const [team, setTeam] = useState<TeamEntry[]>([]);
  const [teamFilter, setTeamFilter] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const usersQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => apiGet<{ users: { id: number; firstName: string; lastName: string; email: string }[] }>('/api/users/options'),
    enabled: open,
  });
  const venuesQuery = useQuery({
    queryKey: ['venues'],
    queryFn: () => apiGet<{ venues: any[] }>('/api/venues'),
    enabled: open && can('resources.view'),
  });
  const detailQuery = useQuery({
    queryKey: ['event', event?.id],
    queryFn: () => apiGet<any>(`/api/events/${event.id}`),
    enabled: open && isEdit,
  });

  useEffect(() => {
    if (!open) {
      initialized.current = false;
      return;
    }
    if (initialized.current) return;
    if (isEdit) {
      const d = detailQuery.data;
      if (!d) return;
      const e = d.event;
      setName(e.name ?? '');
      setDescription(e.description ?? '');
      setLocation(e.location ?? '');
      setVenueId(e.venueId ? String(e.venueId) : '');
      setStartAt(toDateTimeLocal(e.startAt));
      setEndAt(toDateTimeLocal(e.endAt));
      setStatus(e.status ?? 'planned');
      setManagerId(e.managerId ? String(e.managerId) : '');
      setTeam((d.team ?? []).map((t: any) => ({ userId: t.id, teamRole: t.teamRole ?? '' })));
      initialized.current = true;
    } else {
      setName('');
      setDescription('');
      setLocation('');
      setVenueId('');
      setStartAt(defaultStart());
      setEndAt(defaultEnd());
      setStatus('planned');
      setManagerId(user ? String(user.id) : '');
      setTeam([]);
      initialized.current = true;
    }
    setError(null);
    setTeamFilter('');
  }, [open, isEdit, detailQuery.data, user]);

  const users = usersQuery.data?.users ?? [];
  const manager = managerId ? users.find((u) => u.id === Number(managerId)) : null;
  const teamCandidateUsers = useMemo(() => {
    const q = teamFilter.trim().toLowerCase();
    return users.filter((u) => {
      if (managerId && u.id === Number(managerId)) return false;
      if (!q) return true;
      return `${u.firstName} ${u.lastName} ${u.email}`.toLowerCase().includes(q);
    });
  }, [users, teamFilter, managerId]);

  const toggleTeam = (userId: number, checked: boolean) => {
    setTeam((prev) => {
      if (checked) return prev.some((t) => t.userId === userId) ? prev : [...prev, { userId, teamRole: '' }];
      return prev.filter((t) => t.userId !== userId);
    });
  };
  const setTeamRole = (userId: number, role: string) => {
    setTeam((prev) => prev.map((t) => (t.userId === userId ? { ...t, teamRole: role } : t)));
  };

  const handleManagerChange = (value: string) => {
    setManagerId(value);
    if (value) setTeam((prev) => prev.filter((t) => t.userId !== Number(value)));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const startIso = fromDateTimeLocal(startAt);
    const endIso = fromDateTimeLocal(endAt);
    if (!startIso || !endIso) {
      setError('Renseignez une date et une heure de début et de fin valides.');
      return;
    }
    const payload = {
      name: name.trim(),
      description: description.trim(),
      location: location.trim(),
      venueId: venueId ? Number(venueId) : null,
      startAt: startIso,
      endAt: endIso,
      status,
      managerId: managerId ? Number(managerId) : null,
      team: team.map((t) => ({ userId: t.userId, teamRole: t.teamRole.trim() })),
    };
    const parsed = isEdit ? eventUpdateSchema.safeParse(payload) : eventCreateSchema.safeParse(payload);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Vérifiez les informations saisies.');
      return;
    }
    setSaving(true);
    try {
      const res = isEdit
        ? await apiPatch<any>(`/api/events/${event.id}`, parsed.data)
        : await apiPost<any>('/api/events', parsed.data);
      toast.success(isEdit ? 'Événement mis à jour.' : 'Événement créé. Vous pouvez maintenant le préparer.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['events'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['event', res.event.id] }),
        queryClient.invalidateQueries({ queryKey: ['notifications-summary'] }),
      ]);
      onSaved?.(res);
      onClose();
    } catch (err) {
      setError(fieldError(err, 'endAt') || fieldError(err, 'name') || errorMessage(err));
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
      title={isEdit ? 'Modifier l’événement' : 'Créer un événement'}
      subtitle={isEdit ? 'Mettez à jour les informations générales, l’équipe et le responsable.' : 'Posez les bases : dates, lieu, responsable et équipe organisatrice.'}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Annuler
          </Button>
          <Button type="submit" form="event-form" loading={saving}>
            {isEdit ? 'Enregistrer les modifications' : 'Créer l’événement'}
          </Button>
        </>
      }
    >
      {isEdit && detailQuery.isLoading ? (
        <div className="state-block">
          <Spinner size={22} />
          <p>Chargement de l’événement…</p>
        </div>
      ) : (
        <form id="event-form" onSubmit={submit} className="stack" noValidate>
          {error && (
            <div className="form-error-banner" role="alert">
              {error}
            </div>
          )}
          <div className="form-grid">
            <Field label="Nom de l’événement" required full>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex. Festival d’été, Concert de soutien…"
                maxLength={160}
                required
              />
            </Field>
            <Field label="Description" full>
              <textarea
                className="textarea"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Présentation, objectifs, programme…"
                maxLength={5000}
              />
            </Field>
            <Field label="Lieu (adresse ou nom du site)" required>
              <input
                className="input"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Ex. Halle aux Grains, 12 quai des Grains"
                maxLength={200}
              />
            </Field>
            <Field
              label="Lieu référencé"
              hint={
                can('resources.view')
                  ? 'Optionnel — relie l’événement à un lieu de l’annuaire.'
                  : 'Disponible avec la permission de consulter les ressources.'
              }
            >
              <select className="select" value={venueId} onChange={(e) => setVenueId(e.target.value)} disabled={!can('resources.view')}>
                <option value="">Aucun lieu référencé</option>
                {(venuesQuery.data?.venues ?? []).map((v: any) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Début" required>
              <input className="input" type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} required />
            </Field>
            <Field label="Fin" required>
              <input className="input" type="datetime-local" value={endAt} onChange={(e) => setEndAt(e.target.value)} required />
            </Field>
            <Field label="Statut">
              <select className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
                {EVENT_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Responsable principal">
              <select className="select" value={managerId} onChange={(e) => handleManagerChange(e.target.value)}>
                <option value="">Aucun responsable</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.firstName} {u.lastName}
                  </option>
                ))}
                {manager && !users.some((u) => u.id === manager.id) && (
                  <option value={manager.id}>
                    {manager.firstName} {manager.lastName}
                  </option>
                )}
              </select>
            </Field>
          </div>

          <div className="form-section">
            <div className="form-section-title">Équipe organisatrice</div>
            <p className="small muted" style={{ marginTop: -4, marginBottom: 10 }}>
              Les membres ajoutés voient l’événement, reçoivent une notification et peuvent y être assignés à des tâches.
              Le responsable principal est automatiquement rattaché.
            </p>
            <input
              className="input input-sm"
              style={{ maxWidth: 280, marginBottom: 10 }}
              placeholder="Filtrer les membres…"
              value={teamFilter}
              onChange={(e) => setTeamFilter(e.target.value)}
            />
            {usersQuery.isLoading ? (
              <div className="row small muted">
                <Spinner size={15} /> Chargement des membres…
              </div>
            ) : teamCandidateUsers.length === 0 ? (
              <p className="small muted">Aucun membre à ajouter.</p>
            ) : (
              <div className="team-picker">
                {teamCandidateUsers.map((u) => {
                  const entry = team.find((t) => t.userId === u.id);
                  return (
                    <div className={`team-picker-row ${entry ? 'team-picker-row-on' : ''}`} key={u.id}>
                      <label className="check">
                        <input type="checkbox" checked={!!entry} onChange={(e) => toggleTeam(u.id, e.target.checked)} />
                        <span>
                          <strong>
                            {u.firstName} {u.lastName}
                          </strong>
                          <span className="muted small"> · {u.email}</span>
                        </span>
                      </label>
                      {entry && (
                        <input
                          className="input input-sm team-role-input"
                          placeholder="Rôle dans l’équipe (ex. Logistique, Billetterie…)"
                          value={entry.teamRole}
                          onChange={(e) => setTeamRole(u.id, e.target.value)}
                          maxLength={80}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}
