import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  MapPin,
  Pencil,
  Search,
  Users,
} from 'lucide-react';
import { apiGet, apiPost, errorMessage } from '../lib/api';
import { formatEventPeriod, truncate } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
  ProgressBar,
} from '../components/ui';
import { EventFormModal } from '../components/EventFormModal';
import { EVENT_STATUSES, labelFor } from '../../shared/permissions';

const toneForStatus = (status: string): 'neutral' | 'green' | 'blue' | 'amber' | 'red' => {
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

export default function EventsPage() {
  const { user, can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [formOpen, setFormOpen] = useState(searchParams.get('new') === '1');
  const savedRef = useRef(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [archived, setArchived] = useState<'exclude' | 'include' | 'only'>('exclude');
  const [busyId, setBusyId] = useState<number | null>(null);

  const eventsQuery = useQuery({
    queryKey: ['events', { search, status, archived }],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (status) params.set('status', status);
      params.set('archived', archived);
      return apiGet<{ events: any[] }>(`/api/events?${params.toString()}`);
    },
  });

  const events = eventsQuery.data?.events ?? [];
  const summary = useMemo(() => {
    const active = events.filter((e) => !e.archivedAt);
    return {
      total: events.length,
      upcoming: active.filter((e) => new Date(e.endAt).getTime() >= Date.now() && e.status !== 'cancelled').length,
      archived: events.filter((e) => e.archivedAt).length,
    };
  }, [events]);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (event: any) => {
    setEditing(event);
    setFormOpen(true);
  };
  const closeForm = () => {
    setFormOpen(false);
    setEditing(null);
    // Après une création, onSaved navigue vers la nouvelle fiche : ne pas annuler cette navigation
    // en réécrivant l'URL depuis les searchParams d'origine.
    if (savedRef.current) {
      savedRef.current = false;
      return;
    }
    if (searchParams.has('new')) {
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  };

  const toggleArchive = async (event: any) => {
    const willArchive = !event.archivedAt;
    const ok = window.confirm(
      willArchive
        ? `Archiver « ${event.name} » ? Il restera consultable en activant le filtre « Archivés ».`
        : `Restaurer « ${event.name} » dans les événements actifs ?`,
    );
    if (!ok) return;
    setBusyId(event.id);
    try {
      await apiPost(`/api/events/${event.id}/archive`, { archived: willArchive });
      toast.success(willArchive ? 'Événement archivé.' : 'Événement restauré.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['events'] }),
        queryClient.invalidateQueries({ queryKey: ['event', event.id] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['calendar-events'] }),
      ]);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Événements"
        subtitle="Créez, planifiez et suivez tous les événements du collectif. Chaque événement dispose de son propre espace de gestion."
        actions={
          <>
            <Link to="/calendrier" className="btn btn-secondary">
              <CalendarDays size={16} /> Vue calendrier
            </Link>
            {can('events.create') && (
              <Button icon={<CalendarPlus size={16} />} onClick={openCreate}>
                Nouvel événement
              </Button>
            )}
          </>
        }
      />

      <Card className="toolbar-card">
        <div className="toolbar" style={{ marginBottom: 0 }}>
          <div className="search-box">
            <Search size={16} />
            <input
              className="input"
              placeholder="Rechercher un événement, un lieu…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Rechercher un événement"
            />
          </div>
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filtrer par statut">
            <option value="">Tous les statuts</option>
            {EVENT_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <select
            className="select"
            value={archived}
            onChange={(e) => setArchived(e.target.value as 'exclude' | 'include' | 'only')}
            aria-label="Filtrer les archives"
          >
            <option value="exclude">Événements actifs</option>
            <option value="include">Actifs et archivés</option>
            <option value="only">Archivés uniquement</option>
          </select>
          <span className="grow" />
          <span className="small muted">
            {events.length} événement{events.length > 1 ? 's' : ''} affiché{events.length > 1 ? 's' : ''}
            {archived === 'exclude' && summary.upcoming > 0 ? ` · ${summary.upcoming} à venir` : ''}
          </span>
        </div>
      </Card>

      <div className="mt-16">
        {eventsQuery.isLoading ? (
          <LoadingBlock label="Chargement des événements…" />
        ) : eventsQuery.isError ? (
          <ErrorState message={errorMessage(eventsQuery.error)} onRetry={() => void eventsQuery.refetch()} />
        ) : events.length === 0 ? (
          <Card>
            <EmptyState
              icon={<CalendarRange size={24} />}
              title={search || status || archived !== 'exclude' ? 'Aucun événement ne correspond à ces filtres' : 'Aucun événement pour le moment'}
              description={
                search || status || archived !== 'exclude'
                  ? 'Modifiez la recherche ou les filtres pour élargir les résultats.'
                  : 'Créez votre premier événement pour organiser les phases, les tâches, les documents et le budget.'
              }
              action={
                can('events.create') && !search && !status && archived === 'exclude' ? (
                  <Button icon={<CalendarPlus size={16} />} onClick={openCreate}>
                    Créer un événement
                  </Button>
                ) : undefined
              }
            />
          </Card>
        ) : (
          <div className="event-grid">
            {events.map((event) => {
              const start = new Date(event.startAt);
              const month = start.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');
              const done = event.progress === 100;
              return (
                <Card key={event.id} className={`event-card ${event.archivedAt ? 'event-card-archived' : ''}`}>
                  <div className="event-card-head">
                    <div className="event-date">
                      <span className="event-date-day">{start.getDate()}</span>
                      <span className="event-date-month">{month}</span>
                    </div>
                    <div className="grow">
                      <div className="row-wrap" style={{ gap: 6, marginBottom: 5 }}>
                        <Badge tone={toneForStatus(event.status)} dot>
                          {labelFor(EVENT_STATUSES, event.status)}
                        </Badge>
                        {event.archivedAt && (
                          <Badge tone="outline">
                            <Archive size={12} /> Archivé
                          </Badge>
                        )}
                      </div>
                      <Link to={`/evenements/${event.id}`} className="event-card-title">
                        {event.name}
                      </Link>
                    </div>
                  </div>
                  <div className="event-card-meta">
                    <span>
                      <CalendarDays size={14} /> {formatEventPeriod(event.startAt, event.endAt)}
                    </span>
                    {event.location && (
                      <span>
                        <MapPin size={14} /> {event.location}
                      </span>
                    )}
                  </div>
                  {event.description && <p className="event-card-desc">{truncate(event.description, 150)}</p>}
                  <div className="event-card-progress">
                    <div className="row-between small">
                      <span className="muted">Avancement de la préparation</span>
                      <span className="strong">
                        {event.progress}% · {event.doneCount}/{event.taskCount} tâche{event.taskCount > 1 ? 's' : ''}
                      </span>
                    </div>
                    <ProgressBar value={event.progress} color={done ? '#157a43' : undefined} />
                  </div>
                  <div className="event-card-foot">
                    <div className="event-card-people">
                      {event.manager ? (
                        <span className="row" style={{ gap: 6 }}>
                          <Avatar
                            firstName={event.manager.firstName}
                            lastName={event.manager.lastName}
                            id={event.manager.id}
                            size="xs"
                          />
                          <span className="small">
                            <span className="muted">Responsable · </span>
                            {event.manager.firstName} {event.manager.lastName}
                          </span>
                        </span>
                      ) : (
                        <span className="small muted">Sans responsable</span>
                      )}
                      <span className="small muted row" style={{ gap: 4 }}>
                        <Users size={13} /> {event.teamCount} membre{event.teamCount > 1 ? 's' : ''}
                      </span>
                    </div>
                    <div className="event-card-actions">
                      {can('events.edit') && (
                        <Button variant="ghost" size="sm" icon={<Pencil size={14} />} onClick={() => openEdit(event)}>
                          Modifier
                        </Button>
                      )}
                      {can('events.archive') && (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={event.archivedAt ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                          loading={busyId === event.id}
                          onClick={() => void toggleArchive(event)}
                        >
                          {event.archivedAt ? 'Restaurer' : 'Archiver'}
                        </Button>
                      )}
                      <Link to={`/evenements/${event.id}`} className="btn btn-secondary btn-sm">
                        Ouvrir l’espace
                      </Link>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <EventFormModal
        open={formOpen}
        onClose={closeForm}
        event={editing}
        onSaved={(detail) => {
          if (!editing && detail?.event?.id) {
            savedRef.current = true;
            navigate(`/evenements/${detail.event.id}`);
          }
        }}
      />
    </>
  );
}
