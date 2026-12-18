import { useMemo, useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileText,
  History as HistoryIcon,
  ListChecks,
  MapPin,
  MessageCircle,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from '../lib/api';
import { formatDateOnly, formatDateTime, formatEventPeriod, relativeTime } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  Avatar,
  AvatarStack,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingBlock,
  PageHeader,
  ProgressBar,
  Tabs,
} from '../components/ui';
import { EventFormModal } from '../components/EventFormModal';
import { TaskExplorer } from '../components/TaskExplorer';
import { TaskFormModal } from '../components/TaskFormModal';
import { FinancePanel } from '../components/FinancePanel';
import { AttachmentsSection } from '../components/AttachmentsSection';
import { CommentsSection } from '../components/CommentsSection';
import { ReservationModal } from '../components/ReservationModal';
import { EVENT_STATUSES, RESOURCE_CATEGORIES, labelFor } from '../../shared/permissions';

type DetailTab = 'overview' | 'tasks' | 'finance' | 'resources' | 'documents' | 'comments' | 'history';

const TAB_ALIASES: Record<string, DetailTab> = {
  overview: 'overview',
  taches: 'tasks',
  tasks: 'tasks',
  finances: 'finance',
  finance: 'finance',
  materiel: 'resources',
  ressources: 'resources',
  resources: 'resources',
  documents: 'documents',
  echanges: 'comments',
  comments: 'comments',
  historique: 'history',
  history: 'history',
};

function statusTone(status: string): 'neutral' | 'green' | 'blue' | 'amber' | 'red' {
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
}

function reservationTone(status: string): 'neutral' | 'green' | 'blue' | 'amber' | 'red' {
  switch (status) {
    case 'reserved':
      return 'blue';
    case 'checked_out':
      return 'amber';
    case 'returned':
      return 'green';
    default:
      return 'neutral';
  }
}

function reservationLabel(status: string): string {
  switch (status) {
    case 'reserved':
      return 'Réservé';
    case 'checked_out':
      return 'Sorti';
    case 'returned':
      return 'Retourné';
    case 'cancelled':
      return 'Annulé';
    default:
      return status;
  }
}

const EMPTY_PHASE_FORM = { name: '', description: '', startDate: '', endDate: '' };

export default function EventDetailPage() {
  const params = useParams();
  const eventId = Number(params.id);
  const validId = Number.isInteger(eventId) && eventId > 0;
  const { user, can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get('tab') ?? 'overview';
  const tab: DetailTab = TAB_ALIASES[rawTab] ?? 'overview';

  const [editOpen, setEditOpen] = useState(false);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [newTaskOpen, setNewTaskOpen] = useState(false);

  // Phases
  const [phaseFormOpen, setPhaseFormOpen] = useState(false);
  const [phaseEditingId, setPhaseEditingId] = useState<number | null>(null);
  const [phaseFields, setPhaseFields] = useState(EMPTY_PHASE_FORM);
  const [phaseBusy, setPhaseBusy] = useState(false);
  const [phaseDeletingId, setPhaseDeletingId] = useState<number | null>(null);
  const [phaseError, setPhaseError] = useState<string | null>(null);

  // Équipe
  const [newMemberId, setNewMemberId] = useState('');
  const [newMemberRole, setNewMemberRole] = useState('');
  const [teamBusy, setTeamBusy] = useState<string | null>(null);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [editingTeam, setEditingTeam] = useState<{ userId: number; teamRole: string } | null>(null);

  // Réservations
  const [resModal, setResModal] = useState<{ open: boolean; reservation: any | null }>({ open: false, reservation: null });
  const [resBusy, setResBusy] = useState<number | null>(null);

  const detailQuery = useQuery({
    queryKey: ['event', eventId],
    queryFn: () => apiGet<any>(`/api/events/${eventId}`),
    enabled: validId,
  });
  const detail = validId ? detailQuery.data : undefined;
  const event = detail?.event;
  const permissions = detail?.permissions;
  const phases: any[] = detail?.phases ?? [];
  // Le responsable principal est déjà compté séparément : on l'exclut de l'équipe affichée (données historiques incluses).
  const team: any[] = (detail?.team ?? []).filter((t: any) => t.id !== event?.managerId);

  const usersQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => apiGet<{ users: any[] }>('/api/users/options'),
    enabled: !!permissions?.canEdit,
    staleTime: 60000,
  });

  const financeQuery = useQuery({
    queryKey: ['event-finance', eventId],
    queryFn: () => apiGet<any>(`/api/events/${eventId}/finance`),
    enabled: validId && can('finance.view'),
  });

  const commentsQuery = useQuery({
    queryKey: ['comments', 'event', eventId],
    queryFn: () => apiGet<{ comments: any[] }>(`/api/comments?entityType=event&entityId=${eventId}`),
    enabled: validId && tab === 'comments' && !!detail,
  });

  const activityQuery = useQuery({
    queryKey: ['activity', { eventId, limit: 100 }],
    queryFn: () => apiGet<{ items: any[]; total: number }>(`/api/activity?eventId=${eventId}&limit=100`),
    enabled: validId && tab === 'history' && !!detail,
  });

  const reservationsQuery = useQuery({
    queryKey: ['reservations', { eventId }],
    queryFn: () => apiGet<{ reservations: any[]; canManageAny: boolean }>(`/api/reservations?eventId=${eventId}`),
    enabled: validId && tab === 'resources' && !!detail && can('resources.view'),
  });

  const setTab = (key: string) => {
    const next = new URLSearchParams(searchParams);
    if (key === 'overview') next.delete('tab');
    else next.set('tab', key);
    next.delete('task');
    next.delete('new');
    setSearchParams(next, { replace: true });
  };

  const patchDetail = (updater: (old: any) => any) => {
    queryClient.setQueryData(['event', eventId], (old: any) => (old ? updater(old) : old));
  };

  const refreshEventLists = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['events'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['calendar-events'] }),
    ]);
  };

  const toggleArchive = async () => {
    if (!event) return;
    const willArchive = !event.archivedAt;
    const ok = window.confirm(
      willArchive
        ? `Archiver « ${event.name} » ? Il restera consultable dans les événements archivés.`
        : `Restaurer « ${event.name} » dans les événements actifs ?`,
    );
    if (!ok) return;
    setArchiveBusy(true);
    try {
      const res = await apiPost<any>(`/api/events/${eventId}/archive`, { archived: willArchive });
      queryClient.setQueryData(['event', eventId], res);
      toast.success(willArchive ? 'Événement archivé.' : 'Événement restauré.');
      await refreshEventLists();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setArchiveBusy(false);
    }
  };

  // ------------------------------ Phases ------------------------------

  const openAddPhase = () => {
    setPhaseEditingId(null);
    setPhaseFields(EMPTY_PHASE_FORM);
    setPhaseError(null);
    setPhaseFormOpen(true);
  };

  const openEditPhase = (phase: any) => {
    setPhaseEditingId(phase.id);
    setPhaseFields({
      name: phase.name ?? '',
      description: phase.description ?? '',
      startDate: phase.startDate ?? '',
      endDate: phase.endDate ?? '',
    });
    setPhaseError(null);
    setPhaseFormOpen(true);
  };

  const closePhaseForm = () => {
    setPhaseFormOpen(false);
    setPhaseEditingId(null);
    setPhaseFields(EMPTY_PHASE_FORM);
    setPhaseError(null);
  };

  const submitPhase = async (e: FormEvent) => {
    e.preventDefault();
    setPhaseError(null);
    if (phaseFields.name.trim().length < 2) {
      setPhaseError('Le nom de la phase doit contenir au moins 2 caractères.');
      return;
    }
    if (phaseFields.startDate && phaseFields.endDate && phaseFields.endDate < phaseFields.startDate) {
      setPhaseError('La date de fin de la phase doit être après sa date de début.');
      return;
    }
    const payload = {
      name: phaseFields.name.trim(),
      description: phaseFields.description.trim(),
      startDate: phaseFields.startDate || null,
      endDate: phaseFields.endDate || null,
    };
    setPhaseBusy(true);
    try {
      const res = phaseEditingId
        ? await apiPatch<{ phases: any[] }>(`/api/phases/${phaseEditingId}`, payload)
        : await apiPost<{ phases: any[] }>(`/api/events/${eventId}/phases`, payload);
      patchDetail((old) => ({ ...old, phases: res.phases }));
      toast.success(phaseEditingId ? 'Phase mise à jour.' : 'Phase ajoutée.');
      closePhaseForm();
      void queryClient.invalidateQueries({ queryKey: ['event', eventId] });
    } catch (err) {
      setPhaseError(errorMessage(err));
    } finally {
      setPhaseBusy(false);
    }
  };

  const deletePhase = async (phase: any) => {
    if (
      !window.confirm(
        `Supprimer la phase « ${phase.name} » ? ${phase.taskCount > 0 ? `Les ${phase.taskCount} tâche(s) associée(s) seront conservées sans phase.` : ''}`,
      )
    ) {
      return;
    }
    setPhaseError(null);
    setPhaseDeletingId(phase.id);
    try {
      const res = await apiDelete<{ phases: any[] }>(`/api/phases/${phase.id}`);
      patchDetail((old) => ({ ...old, phases: res.phases }));
      toast.success('Phase supprimée.');
      void queryClient.invalidateQueries({ queryKey: ['event', eventId] });
      if (phaseEditingId === phase.id) closePhaseForm();
    } catch (err) {
      setPhaseError(errorMessage(err));
    } finally {
      setPhaseDeletingId(null);
    }
  };

  // ------------------------------ Équipe ------------------------------

  const users: any[] = usersQuery.data?.users ?? [];
  const teamCandidates = useMemo(
    () => users.filter((u) => u.id !== event?.managerId && !team.some((t: any) => t.id === u.id)),
    [users, event?.managerId, team],
  );

  const addTeamMember = async () => {
    setTeamError(null);
    if (!newMemberId) {
      setTeamError('Sélectionnez un membre à ajouter à l’équipe.');
      return;
    }
    setTeamBusy('add');
    try {
      const res = await apiPost<{ team: any[] }>(`/api/events/${eventId}/team`, {
        userId: Number(newMemberId),
        teamRole: newMemberRole.trim(),
      });
      patchDetail((old) => ({ ...old, team: res.team }));
      setNewMemberId('');
      setNewMemberRole('');
      toast.success('Membre ajouté à l’équipe.');
      await refreshEventLists();
      void queryClient.invalidateQueries({ queryKey: ['event', eventId] });
    } catch (err) {
      setTeamError(errorMessage(err));
    } finally {
      setTeamBusy(null);
    }
  };

  const saveTeamRole = async () => {
    if (!editingTeam) return;
    setTeamError(null);
    setTeamBusy(`role-${editingTeam.userId}`);
    try {
      const res = await apiPatch<{ team: any[] }>(`/api/events/${eventId}/team/${editingTeam.userId}`, {
        teamRole: editingTeam.teamRole.trim(),
      });
      patchDetail((old) => ({ ...old, team: res.team }));
      setEditingTeam(null);
      toast.success('Rôle mis à jour.');
      void queryClient.invalidateQueries({ queryKey: ['event', eventId] });
    } catch (err) {
      setTeamError(errorMessage(err));
    } finally {
      setTeamBusy(null);
    }
  };

  const removeTeamMember = async (member: any) => {
    if (!window.confirm(`Retirer ${member.firstName} ${member.lastName} de l’équipe organisatrice ?`)) return;
    setTeamError(null);
    setTeamBusy(`remove-${member.id}`);
    try {
      const res = await apiDelete<{ team: any[] }>(`/api/events/${eventId}/team/${member.id}`);
      patchDetail((old) => ({ ...old, team: res.team }));
      toast.success('Membre retiré de l’équipe.');
      await refreshEventLists();
      void queryClient.invalidateQueries({ queryKey: ['event', eventId] });
    } catch (err) {
      setTeamError(errorMessage(err));
    } finally {
      setTeamBusy(null);
    }
  };

  // ------------------------------ Réservations ------------------------------

  const runReservationAction = async (reservation: any, action: 'checkout' | 'return' | 'cancel') => {
    if (action === 'cancel' && !window.confirm(`Annuler la réservation de ${reservation.quantity} × « ${reservation.resourceName} » ?`)) {
      return;
    }
    setResBusy(reservation.id);
    try {
      await apiPost(`/api/reservations/${reservation.id}/${action}`, {});
      const messages: Record<string, string> = {
        checkout: 'Sortie de matériel enregistrée.',
        return: 'Retour de matériel enregistré.',
        cancel: 'Réservation annulée.',
      };
      toast.success(messages[action]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['reservations'] }),
        queryClient.invalidateQueries({ queryKey: ['resources'] }),
        queryClient.invalidateQueries({ queryKey: ['event', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setResBusy(null);
    }
  };

  // ------------------------------ Rendu ------------------------------

  if (!validId) {
    return (
      <Card>
        <EmptyState
          icon={<CalendarDays size={24} />}
          title="Événement introuvable"
          description="Le lien utilisé n’est pas valide."
          action={
            <Link to="/evenements" className="btn btn-primary btn-md">
              Retour aux événements
            </Link>
          }
        />
      </Card>
    );
  }

  if (detailQuery.isLoading) {
    return (
      <Card>
        <LoadingBlock label="Chargement de l’événement…" />
      </Card>
    );
  }

  if (detailQuery.isError || !detail || !event) {
    return (
      <Card>
        <ErrorState
          message={
            detailQuery.isError
              ? errorMessage(detailQuery.error)
              : 'Événement introuvable ou vous n’avez pas accès à cet événement.'
          }
          onRetry={() => void detailQuery.refetch()}
        />
        <div style={{ display: 'flex', justifyContent: 'center', paddingBottom: 20 }}>
          <Link to="/evenements" className="btn btn-secondary btn-md">
            <ArrowLeft size={15} /> Retour aux événements
          </Link>
        </div>
      </Card>
    );
  }

  const financeSummary = financeQuery.data?.summary;
  const reservations: any[] = reservationsQuery.data?.reservations ?? [];
  const canReserve = (permissions?.canReserve || can('resources.manage')) && can('resources.view');

  const tabs = [
    { key: 'overview', label: 'Vue d’ensemble' },
    { key: 'tasks', label: 'Tâches', count: event.taskCount },
    { key: 'finance', label: 'Finances', hidden: !can('finance.view') },
    { key: 'resources', label: 'Matériel & réservations', count: detail.counts?.reservations, hidden: !can('resources.view') },
    { key: 'documents', label: 'Documents', count: detail.counts?.attachments },
    { key: 'comments', label: 'Échanges', count: detail.counts?.comments },
    { key: 'history', label: 'Historique' },
  ];

  const subtitleParts = [formatEventPeriod(event.startAt, event.endAt)];
  const place = event.venueName || event.location;
  if (place) subtitleParts.push(place);

  return (
    <>
      <PageHeader
        back={
          <Link to="/evenements" className="back-link">
            <ArrowLeft size={15} /> Tous les événements
          </Link>
        }
        title={
          <span className="row-wrap" style={{ gap: 10 }}>
            {event.name}
            <Badge tone={statusTone(event.status)} dot>
              {labelFor(EVENT_STATUSES, event.status)}
            </Badge>
            {event.archivedAt && (
              <Badge tone="outline">
                <Archive size={12} /> Archivé
              </Badge>
            )}
          </span>
        }
        subtitle={subtitleParts.join(' · ')}
        actions={
          <>
            {permissions?.canEdit && (
              <Button variant="secondary" icon={<Pencil size={15} />} onClick={() => setEditOpen(true)}>
                Modifier
              </Button>
            )}
            {permissions?.canArchive && (
              <Button
                variant="secondary"
                icon={event.archivedAt ? <ArchiveRestore size={15} /> : <Archive size={15} />}
                loading={archiveBusy}
                onClick={() => void toggleArchive()}
              >
                {event.archivedAt ? 'Restaurer' : 'Archiver'}
              </Button>
            )}
            {can('tasks.create') && (
              <Button icon={<Plus size={16} />} onClick={() => setNewTaskOpen(true)}>
                Nouvelle tâche
              </Button>
            )}
          </>
        }
      />

      {event.archivedAt && (
        <div className="info-banner" style={{ marginBottom: 14 }}>
          <Archive size={15} /> Cet événement est archivé. Il reste consultable et modifiable selon vos permissions ; restaurez-le
          pour le remettre dans les événements actifs.
        </div>
      )}

      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      <div className="mt-16">
        {tab === 'overview' && (
          <div className="stack">
            <div className="detail-stats">
              <Card className="detail-stat">
                <span className="detail-stat-label">Avancement</span>
                <strong className="detail-stat-value">{event.progress}%</strong>
                <ProgressBar value={event.progress} thin color={event.progress === 100 ? '#157a43' : undefined} />
                <span className="small muted">
                  {event.doneCount}/{event.taskCount} tâche{event.taskCount > 1 ? 's' : ''} terminée{event.doneCount > 1 ? 's' : ''}
                </span>
              </Card>
              <Card className="detail-stat">
                <span className="detail-stat-label">Équipe</span>
                <strong className="detail-stat-value">{team.length + (event.manager ? 1 : 0)}</strong>
                <span className="small muted">
                  {event.manager ? `Responsable : ${event.manager.firstName} ${event.manager.lastName}` : 'Aucun responsable principal'}
                </span>
              </Card>
              <Card className="detail-stat">
                <span className="detail-stat-label">Documents</span>
                <strong className="detail-stat-value">{detail.counts?.attachments ?? 0}</strong>
                <button type="button" className="link-btn small" onClick={() => setTab('documents')}>
                  Voir les documents
                </button>
              </Card>
              <Card className="detail-stat">
                <span className="detail-stat-label">Échanges</span>
                <strong className="detail-stat-value">{detail.counts?.comments ?? 0}</strong>
                <button type="button" className="link-btn small" onClick={() => setTab('comments')}>
                  Ouvrir les commentaires
                </button>
              </Card>
              {can('finance.view') && (
                <Card className="detail-stat">
                  <span className="detail-stat-label">Budget & dépenses</span>
                  {financeSummary ? (
                    <>
                      <strong className="detail-stat-value">
                        {financeSummary.expenseCents > financeSummary.plannedCents && financeSummary.plannedCents > 0 ? '⚠ ' : ''}
                        {(financeSummary.expenseCents / 100).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} €
                      </strong>
                      <span className="small muted">
                        dépensés sur {(financeSummary.plannedCents / 100).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} € prévus
                      </span>
                      <button type="button" className="link-btn small" onClick={() => setTab('finance')}>
                        Suivi financier
                      </button>
                    </>
                  ) : (
                    <span className="small muted">Chargement…</span>
                  )}
                </Card>
              )}
            </div>

            <Card>
              <div className="event-overview-top">
                <div className="grow">
                  <h2 className="event-overview-title">{event.name}</h2>
                  <div className="event-overview-meta">
                    <span>
                      <Clock size={14} /> {formatEventPeriod(event.startAt, event.endAt)}
                    </span>
                    {place && (
                      <span>
                        <MapPin size={14} /> {event.location || event.venueName}
                        {event.venueName && event.location ? ` · lieu référencé : ${event.venueName}` : ''}
                      </span>
                    )}
                    <span>
                      <CalendarDays size={14} /> Créé le {formatDateTime(event.createdAt)}
                    </span>
                  </div>
                  <p className="event-overview-desc">
                    {event.description || 'Aucune description renseignée pour cet événement.'}
                  </p>
                </div>
                <div className="event-overview-people">
                  <div>
                    <span className="small muted">Responsable principal</span>
                    {event.manager ? (
                      <div className="row" style={{ gap: 8, marginTop: 4 }}>
                        <Avatar
                          id={event.manager.id}
                          firstName={event.manager.firstName}
                          lastName={event.manager.lastName}
                          size="sm"
                        />
                        <div>
                          <strong>
                            {event.manager.firstName} {event.manager.lastName}
                          </strong>
                          <div className="small muted">{event.manager.email}</div>
                        </div>
                      </div>
                    ) : (
                      <div className="small muted" style={{ marginTop: 4 }}>
                        Aucun responsable désigné
                      </div>
                    )}
                  </div>
                  <div>
                    <span className="small muted">Équipe organisatrice</span>
                    <div style={{ marginTop: 6 }}>
                      {team.length > 0 ? (
                        <div className="row-wrap" style={{ gap: 8 }}>
                          <AvatarStack users={team} max={8} size="sm" />
                          <span className="small muted">{team.length} membre{team.length > 1 ? 's' : ''}</span>
                        </div>
                      ) : (
                        <div className="small muted" style={{ marginTop: 4 }}>
                          Aucun membre dans l’équipe
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </Card>

            <div className="event-detail-grid">
              <Card className="detail-card">
                <div className="finance-block-head">
                  <div>
                    <h3>
                      <ListChecks size={17} /> Phases de préparation
                    </h3>
                    <p className="small muted">Découpez la préparation et suivez l’avancement de chaque étape.</p>
                  </div>
                  {permissions?.canEdit && !phaseFormOpen && (
                    <Button variant="secondary" size="sm" icon={<Plus size={15} />} onClick={openAddPhase}>
                      Ajouter une phase
                    </Button>
                  )}
                </div>
                {phaseError && (
                  <div className="form-error-banner" role="alert">
                    {phaseError}
                  </div>
                )}
                {phaseFormOpen && (
                  <form className="phase-form" onSubmit={submitPhase} noValidate>
                    <div className="form-grid">
                      <Field label="Nom de la phase" required>
                        <input
                          className="input"
                          value={phaseFields.name}
                          onChange={(e) => setPhaseFields({ ...phaseFields, name: e.target.value })}
                          placeholder="Ex. Communication, Logistique…"
                          maxLength={100}
                          autoFocus
                        />
                      </Field>
                      <div className="phase-dates">
                        <Field label="Début (optionnel)">
                          <input
                            className="input"
                            type="date"
                            value={phaseFields.startDate}
                            onChange={(e) => setPhaseFields({ ...phaseFields, startDate: e.target.value })}
                          />
                        </Field>
                        <Field label="Fin (optionnel)">
                          <input
                            className="input"
                            type="date"
                            value={phaseFields.endDate}
                            onChange={(e) => setPhaseFields({ ...phaseFields, endDate: e.target.value })}
                          />
                        </Field>
                      </div>
                      <Field label="Description" full>
                        <input
                          className="input"
                          value={phaseFields.description}
                          onChange={(e) => setPhaseFields({ ...phaseFields, description: e.target.value })}
                          placeholder="Objectif de la phase…"
                          maxLength={1000}
                        />
                      </Field>
                    </div>
                    <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
                      <Button variant="ghost" size="sm" onClick={closePhaseForm} disabled={phaseBusy}>
                        Annuler
                      </Button>
                      <Button type="submit" size="sm" loading={phaseBusy} icon={<CheckCircle2 size={15} />}>
                        {phaseEditingId ? 'Enregistrer la phase' : 'Ajouter la phase'}
                      </Button>
                    </div>
                  </form>
                )}
                {phases.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<ListChecks size={20} />}
                    title="Aucune phase de préparation"
                    description="Ajoutez des phases (communication, logistique, jour J…) pour structurer les tâches de l’événement."
                  />
                ) : (
                  <ul className="phase-list">
                    {phases.map((phase, index) => (
                      <li key={phase.id} className="phase-item">
                        <div className="phase-item-head">
                          <div className="grow">
                            <div className="row-wrap" style={{ gap: 6 }}>
                              <span className="phase-index">{index + 1}</span>
                              <strong>{phase.name}</strong>
                              {phase.startDate || phase.endDate ? (
                                <span className="small muted">
                                  {phase.startDate ? formatDateOnly(phase.startDate) : '…'} →{' '}
                                  {phase.endDate ? formatDateOnly(phase.endDate) : '…'}
                                </span>
                              ) : null}
                            </div>
                            {phase.description && <p className="small muted phase-desc">{phase.description}</p>}
                          </div>
                          <div className="row" style={{ gap: 4 }}>
                            <button
                              type="button"
                              className="link-btn small"
                              onClick={() => {
                                const next = new URLSearchParams(searchParams);
                                next.set('tab', 'tasks');
                                next.delete('task');
                                next.delete('new');
                                setSearchParams(next, { replace: true });
                              }}
                              title="Voir toutes les tâches de l’événement"
                            >
                              {phase.doneCount}/{phase.taskCount} tâche{phase.taskCount > 1 ? 's' : ''}
                            </button>
                            {permissions?.canEdit && (
                              <>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  onClick={() => openEditPhase(phase)}
                                  aria-label={`Modifier la phase ${phase.name}`}
                                  title="Modifier"
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn danger"
                                  onClick={() => void deletePhase(phase)}
                                  disabled={phaseDeletingId === phase.id}
                                  aria-label={`Supprimer la phase ${phase.name}`}
                                  title="Supprimer"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="row" style={{ gap: 8 }}>
                          <div className="grow">
                            <ProgressBar value={phase.progress} thin color={phase.progress === 100 && phase.taskCount > 0 ? '#157a43' : undefined} />
                          </div>
                          <span className="small muted nowrap">{phase.progress}%</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card className="detail-card">
                <div className="finance-block-head">
                  <div>
                    <h3>
                      <Users size={17} /> Équipe organisatrice
                    </h3>
                    <p className="small muted">
                      Plusieurs membres peuvent être responsables de domaines différents. Ils voient l’événement et reçoivent
                      les notifications liées.
                    </p>
                  </div>
                </div>
                {teamError && (
                  <div className="form-error-banner" role="alert">
                    {teamError}
                  </div>
                )}

                <div className="team-manager-box">
                  <span className="small muted">Responsable principal</span>
                  {event.manager ? (
                    <div className="team-row">
                      <Avatar
                        id={event.manager.id}
                        firstName={event.manager.firstName}
                        lastName={event.manager.lastName}
                        size="sm"
                      />
                      <div className="grow">
                        <strong>
                          {event.manager.firstName} {event.manager.lastName}
                        </strong>
                        <div className="small muted">{event.manager.email}</div>
                      </div>
                      <Badge tone="blue">Responsable</Badge>
                    </div>
                  ) : (
                    <p className="small muted" style={{ margin: '4px 0 0' }}>
                      Aucun responsable principal. Modifiez l’événement pour en désigner un.
                    </p>
                  )}
                </div>

                {team.length === 0 ? (
                  <p className="small muted" style={{ margin: '10px 0' }}>
                    Aucun membre dans l’équipe organisatrice.
                  </p>
                ) : (
                  <ul className="team-list">
                    {team.map((member) => {
                      const isEditing = editingTeam?.userId === member.id;
                      return (
                        <li key={member.id} className="team-row">
                          <Avatar id={member.id} firstName={member.firstName} lastName={member.lastName} size="sm" />
                          <div className="grow">
                            <strong>
                              {member.firstName} {member.lastName}
                            </strong>
                            <div className="small muted">{member.email}</div>
                            {editingTeam && editingTeam.userId === member.id ? (
                              <div className="row" style={{ gap: 6, marginTop: 6 }}>
                                <input
                                  className="input input-sm grow"
                                  value={editingTeam.teamRole}
                                  onChange={(e) => setEditingTeam((prev) => (prev ? { ...prev, teamRole: e.target.value } : prev))}
                                  placeholder="Rôle dans l’équipe (ex. Logistique, Billetterie…)"
                                  maxLength={80}
                                  autoFocus
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void saveTeamRole();
                                    }
                                    if (e.key === 'Escape') setEditingTeam(null);
                                  }}
                                />
                                <button
                                  type="button"
                                  className="icon-btn"
                                  onClick={() => void saveTeamRole()}
                                  disabled={teamBusy === `role-${member.id}`}
                                  aria-label="Enregistrer le rôle"
                                  title="Enregistrer"
                                >
                                  <CheckCircle2 size={16} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  onClick={() => setEditingTeam(null)}
                                  aria-label="Annuler"
                                  title="Annuler"
                                >
                                  <X size={16} />
                                </button>
                              </div>
                            ) : (
                              <div className="small" style={{ marginTop: 2 }}>
                                {member.teamRole ? (
                                  <span>
                                    <span className="muted">Rôle : </span>
                                    {member.teamRole}
                                  </span>
                                ) : (
                                  <span className="muted">Rôle non précisé</span>
                                )}
                              </div>
                            )}
                          </div>
                          {permissions?.canEdit && !isEditing && (
                            <div className="row" style={{ gap: 2 }}>
                              <button
                                type="button"
                                className="icon-btn"
                                onClick={() => setEditingTeam({ userId: member.id, teamRole: member.teamRole ?? '' })}
                                aria-label={`Modifier le rôle de ${member.firstName} ${member.lastName}`}
                                title="Modifier le rôle"
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn danger"
                                onClick={() => void removeTeamMember(member)}
                                disabled={teamBusy === `remove-${member.id}`}
                                aria-label={`Retirer ${member.firstName} ${member.lastName} de l’équipe`}
                                title="Retirer de l’équipe"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {permissions?.canEdit && (
                  <div className="team-add">
                    <div className="small strong" style={{ marginBottom: 6 }}>
                      <UserPlus size={14} /> Ajouter un membre
                    </div>
                    <div className="team-add-row">
                      <select
                        className="select"
                        value={newMemberId}
                        onChange={(e) => setNewMemberId(e.target.value)}
                        aria-label="Choisir un membre à ajouter"
                      >
                        <option value="">Choisir un membre…</option>
                        {teamCandidates.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.firstName} {u.lastName}
                          </option>
                        ))}
                      </select>
                      <input
                        className="input"
                        value={newMemberRole}
                        onChange={(e) => setNewMemberRole(e.target.value)}
                        placeholder="Rôle (ex. Logistique)"
                        maxLength={80}
                        aria-label="Rôle du membre dans l’équipe"
                      />
                      <Button
                        variant="secondary"
                        icon={<Plus size={15} />}
                        loading={teamBusy === 'add'}
                        disabled={!newMemberId}
                        onClick={() => void addTeamMember()}
                      >
                        Ajouter
                      </Button>
                    </div>
                    {teamCandidates.length === 0 && !usersQuery.isLoading && (
                      <p className="small muted" style={{ marginTop: 6 }}>
                        Tous les membres actifs font déjà partie de l’équipe ou sont responsables.
                      </p>
                    )}
                  </div>
                )}
              </Card>
            </div>
          </div>
        )}

        {tab === 'tasks' && <TaskExplorer lockedEventId={eventId} initialView="list" />}

        {tab === 'finance' && can('finance.view') && <FinancePanel eventId={eventId} />}

        {tab === 'resources' && can('resources.view') && (
          <Card className="detail-card">
            <div className="finance-block-head">
              <div>
                <h3>
                  <Package size={17} /> Matériel & réservations
                </h3>
                <p className="small muted">
                  Attribuez du matériel du collectif à cet événement. La disponibilité est contrôlée à la réservation pour
                  éviter toute surcharge.
                </p>
              </div>
              {canReserve && (
                <Button icon={<Plus size={15} />} size="sm" onClick={() => setResModal({ open: true, reservation: null })}>
                  Réserver du matériel
                </Button>
              )}
            </div>
            {reservationsQuery.isLoading ? (
              <LoadingBlock label="Chargement des réservations…" />
            ) : reservationsQuery.isError ? (
              <ErrorState message={errorMessage(reservationsQuery.error)} onRetry={() => void reservationsQuery.refetch()} />
            ) : reservations.length === 0 ? (
              <EmptyState
                icon={<Package size={24} />}
                title="Aucun matériel réservé pour cet événement"
                description={
                  canReserve
                    ? 'Réservez du matériel depuis l’inventaire du collectif : la période et la quantité sont vérifiées automatiquement.'
                    : 'Aucune réservation n’est associée à cet événement pour le moment.'
                }
                action={
                  canReserve ? (
                    <Button icon={<Plus size={15} />} onClick={() => setResModal({ open: true, reservation: null })}>
                      Réserver du matériel
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Matériel</th>
                      <th>Quantité</th>
                      <th>Période</th>
                      <th>Statut</th>
                      <th>Réservé par</th>
                      <th>Notes</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {reservations.map((r) => {
                      const canAct = r.reservedById === user?.id || can('resources.manage');
                      const busy = resBusy === r.id;
                      return (
                        <tr key={r.id}>
                          <td>
                            <strong>{r.resourceName}</strong>
                            <div className="small muted">{labelFor(RESOURCE_CATEGORIES, r.resourceCategory)}</div>
                          </td>
                          <td className="nowrap">
                            <strong>{r.quantity}</strong>
                          </td>
                          <td className="small nowrap">
                            {formatDateTime(r.startAt)}
                            <div className="muted">→ {formatDateTime(r.endAt)}</div>
                          </td>
                          <td>
                            <Badge tone={reservationTone(r.status)}>{reservationLabel(r.status)}</Badge>
                            {r.isOverdue && (
                              <div>
                                <Badge tone="red">En retard</Badge>
                              </div>
                            )}
                          </td>
                          <td className="small">{r.reservedByName ?? '—'}</td>
                          <td className="small muted">{r.notes || '—'}</td>
                          <td>
                            <div className="table-actions">
                              {r.status === 'reserved' && canAct && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  icon={<Package size={14} />}
                                  loading={busy}
                                  onClick={() => void runReservationAction(r, 'checkout')}
                                >
                                  Sortir
                                </Button>
                              )}
                              {r.status === 'checked_out' && canAct && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  icon={<RotateCcw size={14} />}
                                  loading={busy}
                                  onClick={() => void runReservationAction(r, 'return')}
                                >
                                  Retourner
                                </Button>
                              )}
                              {r.status === 'reserved' && canAct && (
                                <>
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    title="Modifier la réservation"
                                    aria-label={`Modifier la réservation de ${r.resourceName}`}
                                    onClick={() => setResModal({ open: true, reservation: r })}
                                    disabled={busy}
                                  >
                                    <Pencil size={15} />
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-btn danger"
                                    title="Annuler la réservation"
                                    aria-label={`Annuler la réservation de ${r.resourceName}`}
                                    onClick={() => void runReservationAction(r, 'cancel')}
                                    disabled={busy}
                                  >
                                    <X size={16} />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}

        {tab === 'documents' && (
          <Card className="detail-card">
            <div className="finance-block-head">
              <div>
                <h3>
                  <FileText size={17} /> Documents de l’événement
                </h3>
                <p className="small muted">
                  Conventions, plans, devis, autorisations… Les fichiers sont stockés sur le serveur et téléchargeables
                  uniquement par les membres autorisés.
                </p>
              </div>
              <Link to="/ressources" className="btn btn-secondary btn-sm">
                Bibliothèque partagée
              </Link>
            </div>
            <AttachmentsSection
              entityType="event"
              entityId={eventId}
              canManage={!!permissions?.canEdit}
              onChanged={() => {
                void queryClient.invalidateQueries({ queryKey: ['event', eventId] });
              }}
            />
          </Card>
        )}

        {tab === 'comments' && (
          <Card className="detail-card">
            <div className="finance-block-head">
              <div>
                <h3>
                  <MessageCircle size={17} /> Échanges liés à l’événement
                </h3>
                <p className="small muted">
                  Posez vos questions, partagez des informations et mentionnez des membres avec « @ » pour les notifier.
                </p>
              </div>
            </div>
            {commentsQuery.isLoading ? (
              <LoadingBlock label="Chargement des commentaires…" />
            ) : commentsQuery.isError ? (
              <ErrorState message={errorMessage(commentsQuery.error)} onRetry={() => void commentsQuery.refetch()} />
            ) : (
              <CommentsSection
                entityType="event"
                entityId={eventId}
                comments={commentsQuery.data?.comments ?? []}
                canComment
                onCommentsChange={(comments) => {
                  queryClient.setQueryData(['comments', 'event', eventId], { comments });
                  patchDetail((old) => ({ ...old, counts: { ...old.counts, comments: comments.length } }));
                  void queryClient.invalidateQueries({ queryKey: ['event', eventId] });
                }}
              />
            )}
          </Card>
        )}

        {tab === 'history' && (
          <Card className="detail-card">
            <div className="finance-block-head">
              <div>
                <h3>
                  <HistoryIcon size={17} /> Historique des modifications
                </h3>
                <p className="small muted">
                  Toutes les actions importantes liées à l’événement : informations, équipe, phases, tâches, documents,
                  finances et réservations.
                </p>
              </div>
              {activityQuery.data?.total != null && (
                <span className="small muted">{activityQuery.data.total} action{activityQuery.data.total > 1 ? 's' : ''}</span>
              )}
            </div>
            {activityQuery.isLoading ? (
              <LoadingBlock label="Chargement de l’historique…" />
            ) : activityQuery.isError ? (
              <ErrorState message={errorMessage(activityQuery.error)} onRetry={() => void activityQuery.refetch()} />
            ) : (activityQuery.data?.items ?? []).length === 0 ? (
              <EmptyState
                compact
                icon={<HistoryIcon size={20} />}
                title="Aucune action enregistrée"
                description="Les modifications apportées à cet événement apparaîtront ici."
              />
            ) : (
              <ul className="task-history">
                {activityQuery.data!.items.map((item: any) => (
                  <li key={item.id} className="task-history-item">
                    {item.actor ? (
                      <Avatar id={item.actor.id} firstName={item.actor.firstName} lastName={item.actor.lastName} size="xs" />
                    ) : (
                      <span className="avatar avatar-xs avatar-more">S</span>
                    )}
                    <div className="grow">
                      <p>{item.summary}</p>
                      <span className="small muted" title={formatDateTime(item.createdAt)}>
                        {formatDateTime(item.createdAt)} · {relativeTime(item.createdAt)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {activityQuery.data && activityQuery.data.total > activityQuery.data.items.length && (
              <p className="small muted" style={{ marginTop: 10 }}>
                Affichage des {activityQuery.data.items.length} actions les plus récentes sur {activityQuery.data.total}.
              </p>
            )}
          </Card>
        )}
      </div>

      <EventFormModal open={editOpen} onClose={() => setEditOpen(false)} event={event} />

      <TaskFormModal
        open={newTaskOpen}
        onClose={() => setNewTaskOpen(false)}
        defaultEventId={eventId}
        onSaved={(res) => {
          setNewTaskOpen(false);
          const next = new URLSearchParams(searchParams);
          next.set('tab', 'tasks');
          next.set('task', String(res.task.id));
          next.delete('new');
          queryClient.setQueryData(['task', res.task.id], res);
          setSearchParams(next, { replace: true });
        }}
      />

      <ReservationModal
        open={resModal.open}
        onClose={() => setResModal({ open: false, reservation: null })}
        eventId={eventId}
        reservation={resModal.reservation}
        onSaved={() => {
          void queryClient.invalidateQueries({ queryKey: ['reservations'] });
          void queryClient.invalidateQueries({ queryKey: ['event', eventId] });
        }}
      />
    </>
  );
}
