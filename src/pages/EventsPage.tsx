import { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Archive, CalendarDays, CalendarPlus, CalendarRange, MapPin, Search, Users } from 'lucide-react';
import { apiGet, errorMessage } from '../lib/api';
import { formatEventPeriod } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { Avatar, Badge, Button, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, ProgressBar, Eye } from '../components/ui';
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
  const { can } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [formOpen, setFormOpen] = useState(searchParams.get('new') === '1');
  const savedRef = useRef(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [archived, setArchived] = useState<'exclude' | 'include' | 'only'>('exclude');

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

  const openCreate = () => {
    setEditing(null);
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

  return (
    <>
      <PageHeader
        title="Événements"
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
            <option value="exclude">Actifs</option>
            <option value="include">Actifs et archivés</option>
            <option value="only">Archivés uniquement</option>
          </select>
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
              art="platine"
              icon={<CalendarRange size={24} />}
              title={search || status || archived !== 'exclude' ? 'Aucun événement ne correspond à ces filtres' : 'Aucun événement pour le moment'}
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
              const month = start.toLocaleDateString('fr-CH', { month: 'short' }).replace('.', '');
              const done = event.progress === 100;
              return (
                <Card key={event.id} className={`event-card ${event.archivedAt ? 'event-card-archived' : ''}`}>
                  <div className="event-card-head">
                    <div className="nx-date" aria-hidden="true">
                      <Eye size={60} tone={event.status === 'draft' ? 'bleu' : 'or'}>
                        {start.getDate()}
                      </Eye>
                      <span>{month}</span>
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
                      <Link to={`/evenements/${event.id}`} className="event-card-title ev-stretch">
                        {event.name}
                      </Link>
                    </div>
                  </div>
                  <div className="event-card-meta">
                    <span>
                      <CalendarDays size={14} /> {formatEventPeriod(event.startAt, event.endAt)}
                    </span>
                    {(event.venueName || event.location) && (
                      <span>
                        <MapPin size={14} /> {event.venueName || event.location}
                      </span>
                    )}
                  </div>
                  <div className="ev-foot">
                    <ProgressBar value={event.progress} color={done ? '#8fd6a8' : undefined} label="Préparation" />
                    <span className="ev-count">
                      {event.doneCount}/{event.taskCount}
                    </span>
                    {event.manager && (
                      <span title={`Responsable : ${event.manager.firstName}`}>
                        <Avatar firstName={event.manager.firstName} lastName={event.manager.lastName} id={event.manager.id} size="xs" />
                      </span>
                    )}
                    <span className="ev-team" title="Équipe">
                      <Users size={13} /> {event.teamCount}
                    </span>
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
