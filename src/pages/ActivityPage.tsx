import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  CalendarDays,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Contact,
  FileText,
  FilterX,
  Landmark,
  MapPin,
  Megaphone,
  MessageSquare,
  Package,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Store,
  UserRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
} from '../components/ui';
import { apiGet, errorMessage } from '../lib/api';
import { formatDateTime, fullName } from '../lib/format';
import '../styles-admin.css';

type BadgeTone = 'neutral' | 'green' | 'blue' | 'amber' | 'red' | 'purple' | 'teal' | 'outline';

type ActivityItem = {
  id: number;
  action: string;
  entityType: string | null;
  entityId: number | null;
  eventId: number | null;
  taskId: number | null;
  summary: string;
  createdAt: string;
  actor: { id: number; firstName: string; lastName: string; email?: string } | null;
  eventName: string | null;
  taskTitle: string | null;
};

type ActivityResponse = {
  items: ActivityItem[];
  total: number;
  limit: number;
  offset: number;
};

type UserOption = { id: number; firstName: string; lastName: string; email: string };

const LIMIT = 25;

const ENTITY_TYPES = [
  { value: 'event', label: 'Événements' },
  { value: 'task', label: 'Tâches' },
  { value: 'comment', label: 'Commentaires' },
  { value: 'announcement', label: 'Annonces' },
  { value: 'role', label: 'Rôles' },
  { value: 'user', label: 'Membres' },
  { value: 'reservation', label: 'Réservations' },
  { value: 'resource', label: 'Matériel' },
  { value: 'venue', label: 'Lieux' },
  { value: 'provider', label: 'Prestataires' },
  { value: 'contact', label: 'Contacts' },
  { value: 'task_status', label: 'Statuts de tâche' },
  { value: 'library_document', label: 'Documents partagés' },
  { value: 'conversation', label: 'Messagerie' },
  { value: 'system', label: 'Système' },
];

const ACTION_FAMILIES: { prefix: string; label: string; tone: BadgeTone; icon: LucideIcon }[] = [
  { prefix: 'event.', label: 'Événement', tone: 'teal', icon: CalendarDays },
  { prefix: 'task.', label: 'Tâche', tone: 'blue', icon: CheckSquare },
  { prefix: 'comment.', label: 'Commentaire', tone: 'purple', icon: MessageSquare },
  { prefix: 'announcement.', label: 'Annonce', tone: 'amber', icon: Megaphone },
  { prefix: 'role.', label: 'Rôle', tone: 'purple', icon: ShieldCheck },
  { prefix: 'status.', label: 'Statut', tone: 'blue', icon: Settings },
  { prefix: 'member.', label: 'Membre', tone: 'teal', icon: UserRound },
  { prefix: 'user.', label: 'Membre', tone: 'teal', icon: UserRound },
  { prefix: 'profile.', label: 'Profil', tone: 'neutral', icon: UserRound },
  { prefix: 'reservation.', label: 'Réservation', tone: 'amber', icon: Package },
  { prefix: 'resource.', label: 'Matériel', tone: 'green', icon: Package },
  { prefix: 'budget.', label: 'Budget', tone: 'green', icon: Wallet },
  { prefix: 'finance.', label: 'Finance', tone: 'green', icon: Wallet },
  { prefix: 'attachment.', label: 'Document', tone: 'neutral', icon: FileText },
  { prefix: 'library.', label: 'Document', tone: 'neutral', icon: FileText },
  { prefix: 'venue.', label: 'Lieu', tone: 'teal', icon: MapPin },
  { prefix: 'provider.', label: 'Prestataire', tone: 'teal', icon: Store },
  { prefix: 'contact.', label: 'Contact', tone: 'teal', icon: Contact },
  { prefix: 'conversation.', label: 'Messagerie', tone: 'purple', icon: MessageSquare },
  { prefix: 'backup.', label: 'Sauvegarde', tone: 'amber', icon: Landmark },
  { prefix: 'system.', label: 'Système', tone: 'neutral', icon: Settings },
];

function actionMeta(action: string): { label: string; tone: BadgeTone; icon: LucideIcon } {
  const found = ACTION_FAMILIES.find((f) => action.startsWith(f.prefix));
  if (found) return found;
  return { label: 'Action', tone: 'neutral', icon: Activity };
}

type Filters = { search: string; entityType: string; actorId: string; offset: number };

export default function ActivityPage() {
  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState<Filters>({ search: '', entityType: '', actorId: '', offset: 0 });

  const params = new URLSearchParams();
  params.set('limit', String(LIMIT));
  params.set('offset', String(filters.offset));
  if (filters.search) params.set('search', filters.search);
  if (filters.entityType) params.set('entityType', filters.entityType);
  if (filters.actorId) params.set('actorId', filters.actorId);

  const activityQuery = useQuery({
    queryKey: ['activity', filters],
    queryFn: () => apiGet<ActivityResponse>(`/api/activity?${params.toString()}`),
  });

  const usersQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => apiGet<{ users: UserOption[] }>('/api/users/options'),
    staleTime: 60000,
  });

  const items = activityQuery.data?.items ?? [];
  const total = activityQuery.data?.total ?? 0;
  const hasFilters = !!(filters.search || filters.entityType || filters.actorId);
  const from = total === 0 ? 0 : filters.offset + 1;
  const to = Math.min(filters.offset + LIMIT, total);

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    setFilters((prev) => ({ ...prev, search: searchInput.trim(), offset: 0 }));
  }

  function resetFilters() {
    setSearchInput('');
    setFilters({ search: '', entityType: '', actorId: '', offset: 0 });
  }

  return (
    <div className="page">
      <PageHeader
        title="Journal d’activité"
        subtitle="Retrouvez toutes les actions importantes réalisées dans l’espace du collectif : événements, tâches, finances, ressources, membres et administration."
        actions={
          <Button
            variant="secondary"
            icon={<RefreshCw size={16} />}
            loading={activityQuery.isFetching && !activityQuery.isLoading}
            onClick={() => activityQuery.refetch()}
          >
            Actualiser
          </Button>
        }
      />

      <Card className="card-pad adm-filter-card">
        <form className="adm-activity-filters" onSubmit={submitSearch}>
          <div className="search-box adm-activity-search">
            <Search size={16} />
            <input
              className="input"
              type="search"
              placeholder="Rechercher dans les actions (mot-clé)…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              aria-label="Rechercher dans le journal"
            />
          </div>
          <select
            className="select"
            value={filters.entityType}
            onChange={(e) => setFilters((prev) => ({ ...prev, entityType: e.target.value, offset: 0 }))}
            aria-label="Filtrer par type d’élément"
          >
            <option value="">Tous les types</option>
            {ENTITY_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>
          <select
            className="select"
            value={filters.actorId}
            onChange={(e) => setFilters((prev) => ({ ...prev, actorId: e.target.value, offset: 0 }))}
            aria-label="Filtrer par membre"
          >
            <option value="">Tous les membres</option>
            {(usersQuery.data?.users ?? []).map((user) => (
              <option key={user.id} value={user.id}>
                {fullName(user)}
              </option>
            ))}
          </select>
          <Button type="submit" variant="secondary" icon={<Search size={15} />}>
            Rechercher
          </Button>
          {hasFilters && (
            <Button type="button" variant="ghost" icon={<FilterX size={15} />} onClick={resetFilters}>
              Réinitialiser
            </Button>
          )}
        </form>
      </Card>

      <div className="row-between mt-16 mb-12">
        <span className="muted small">
          {activityQuery.data
            ? total === 0
              ? 'Aucune action trouvée'
              : `${from}–${to} sur ${total} action${total > 1 ? 's' : ''}`
            : 'Chargement…'}
        </span>
        {filters.search && (
          <span className="muted small">
            Recherche : « <strong>{filters.search}</strong> »
          </span>
        )}
      </div>

      {activityQuery.isLoading && (
        <Card>
          <LoadingBlock label="Chargement du journal d’activité…" />
        </Card>
      )}

      {activityQuery.isError && (
        <Card>
          <ErrorState message={errorMessage(activityQuery.error)} onRetry={() => activityQuery.refetch()} />
        </Card>
      )}

      {activityQuery.data && items.length === 0 && (
        <Card>
          <EmptyState
            icon={<Activity size={22} />}
            title="Aucune action à afficher"
            description={
              hasFilters
                ? 'Aucune action ne correspond à ces critères. Essayez une autre recherche ou réinitialisez les filtres.'
                : 'Les actions importantes du collectif seront enregistrées et affichées ici.'
            }
            action={
              hasFilters ? (
                <Button variant="secondary" icon={<FilterX size={15} />} onClick={resetFilters}>
                  Réinitialiser les filtres
                </Button>
              ) : undefined
            }
          />
        </Card>
      )}

      {activityQuery.data && items.length > 0 && (
        <Card className={`adm-activity-card ${activityQuery.isFetching ? 'adm-fetching' : ''}`}>
          <ul className="adm-activity-list">
            {items.map((item) => {
              const meta = actionMeta(item.action);
              const Icon = meta.icon;
              return (
                <li key={item.id} className="adm-activity-item">
                  <div className={`adm-activity-ico adm-tone-${meta.tone}`}>
                    <Icon size={18} />
                  </div>
                  <div className="grow">
                    <div className="adm-activity-head">
                      <p className="adm-activity-summary">{item.summary}</p>
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                    </div>
                    <div className="adm-activity-meta">
                      {item.actor ? (
                        <span className="adm-meta-item">
                          <Avatar id={item.actor.id} firstName={item.actor.firstName} lastName={item.actor.lastName} size="xs" />
                          <span>{fullName(item.actor)}</span>
                        </span>
                      ) : (
                        <span className="adm-meta-item">
                          <span className="adm-system-dot">
                            <Settings size={12} />
                          </span>
                          Système
                        </span>
                      )}
                      <span className="adm-meta-item" title={formatDateTime(item.createdAt)}>
                        <Clock size={13} /> {formatDateTime(item.createdAt)}
                      </span>
                      {item.eventId && (
                        <Link to={`/evenements/${item.eventId}`} className="adm-context-link">
                          <CalendarDays size={13} /> {item.eventName || `Événement #${item.eventId}`}
                        </Link>
                      )}
                      {item.taskId && (
                        <Link to={`/taches?task=${item.taskId}`} className="adm-context-link">
                          <CheckSquare size={13} /> {item.taskTitle || `Tâche #${item.taskId}`}
                        </Link>
                      )}
                      <span className="adm-action-code" title="Code technique de l’action">
                        {item.action}
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="adm-pagination">
            <span className="muted small">
              Page {Math.floor(filters.offset / LIMIT) + 1} sur {Math.max(1, Math.ceil(total / LIMIT))}
            </span>
            <div className="row">
              <Button
                variant="secondary"
                size="sm"
                icon={<ChevronLeft size={15} />}
                disabled={filters.offset === 0 || activityQuery.isFetching}
                onClick={() => setFilters((prev) => ({ ...prev, offset: Math.max(0, prev.offset - LIMIT) }))}
              >
                Précédent
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={filters.offset + LIMIT >= total || activityQuery.isFetching}
                onClick={() => setFilters((prev) => ({ ...prev, offset: prev.offset + LIMIT }))}
              >
                Suivant <ChevronRight size={15} />
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
