import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock,
  KeyRound,
  ListTodo,
  Lock,
  Mail,
  Pencil,
  Phone,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  Avatar,
  Badge,
  BadgeWithColor,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
} from '../components/ui';
import { apiGet, apiPatch, apiPost, errorMessage } from '../lib/api';
import {
  dueMeta,
  formatDate,
  formatDateTime,
  formatEventPeriod,
  fullName,
} from '../lib/format';
import { EVENT_STATUSES, TASK_PRIORITIES } from '../../shared/permissions';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import '../styles-admin.css';

type ProfileUser = {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  bio: string | null;
  status: string;
  createdAt: string;
  lastLoginAt: string | null;
  roles: { id: number; name: string; systemKey: string | null }[];
};

type ManagedEvent = {
  id: number;
  name: string;
  startAt: string;
  endAt: string;
  status: string;
  archivedAt: string | null;
};

type AssignedTask = {
  id: number;
  title: string;
  priority: string;
  dueDate: string | null;
  statusId: number;
  statusName: string;
  isDone: boolean;
  statusColor: string;
  eventId: number | null;
  eventName: string | null;
};

type ProfileActivity = {
  id: number;
  action: string;
  entityType: string | null;
  entityId: number | null;
  eventId: number | null;
  taskId: number | null;
  summary: string;
  createdAt: string;
};

type ProfileResponse = {
  user: ProfileUser;
  stats: { managedEvents: number; teamEvents: number; openTasks: number; completedTasks: number };
  managedEvents: ManagedEvent[];
  tasks: AssignedTask[];
  activities: ProfileActivity[];
  activityRestricted: boolean;
  isSelf: boolean;
};

function eventTone(status: string): 'neutral' | 'blue' | 'amber' | 'green' | 'red' {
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

export default function ProfilePage() {
  const { id } = useParams<{ id?: string }>();
  const { user: me, can, refresh } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  const targetId = id ? Number(id) : me?.id;
  const validId = !!targetId && Number.isInteger(targetId) && targetId > 0;

  const profileQuery = useQuery({
    queryKey: ['profile', targetId],
    queryFn: () => apiGet<ProfileResponse>(`/api/users/${targetId}/profile`),
    enabled: validId,
  });

  const data = profileQuery.data;
  const isSelf = data?.isSelf ?? (!!me && targetId === me.id);

  // ------------------------------ Édition du profil ------------------------------
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({ firstName: '', lastName: '', phone: '', bio: '' });
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  function openEditProfile() {
    if (!data) return;
    setEditForm({
      firstName: data.user.firstName,
      lastName: data.user.lastName,
      phone: data.user.phone ?? '',
      bio: data.user.bio ?? '',
    });
    setEditError(null);
    setEditOpen(true);
  }

  async function submitProfile(event: FormEvent) {
    event.preventDefault();
    setEditError(null);
    const firstName = editForm.firstName.trim();
    const lastName = editForm.lastName.trim();
    if (firstName.length < 2) {
      setEditError('Le prénom doit contenir au moins 2 caractères.');
      return;
    }
    if (lastName.length < 2) {
      setEditError('Le nom doit contenir au moins 2 caractères.');
      return;
    }
    setEditSaving(true);
    try {
      await apiPatch('/api/auth/profile', {
        firstName,
        lastName,
        phone: editForm.phone.trim() || null,
        bio: editForm.bio.trim() || null,
      });
      setEditOpen(false);
      await refresh();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['profile', targetId] }),
        queryClient.invalidateQueries({ queryKey: ['users'] }),
        queryClient.invalidateQueries({ queryKey: ['user-options'] }),
      ]);
      toast.success('Profil mis à jour.');
    } catch (error) {
      const message = errorMessage(error);
      setEditError(message);
      toast.error(message);
    } finally {
      setEditSaving(false);
    }
  }

  // ------------------------------ Mot de passe ------------------------------
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ current: '', next: '', confirm: '' });
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);

  function openPasswordModal() {
    setPasswordForm({ current: '', next: '', confirm: '' });
    setPasswordError(null);
    setPasswordOpen(true);
  }

  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    setPasswordError(null);
    if (!passwordForm.current) {
      setPasswordError('Saisissez votre mot de passe actuel.');
      return;
    }
    if (passwordForm.next.length < 8 || !/[A-Za-z]/.test(passwordForm.next) || !/\d/.test(passwordForm.next)) {
      setPasswordError('Le nouveau mot de passe doit contenir au moins 8 caractères, dont une lettre et un chiffre.');
      return;
    }
    if (passwordForm.next !== passwordForm.confirm) {
      setPasswordError('Les deux mots de passe ne correspondent pas.');
      return;
    }
    if (passwordForm.next === passwordForm.current) {
      setPasswordError('Le nouveau mot de passe doit être différent de l’actuel.');
      return;
    }
    setPasswordSaving(true);
    try {
      await apiPost('/api/auth/change-password', {
        currentPassword: passwordForm.current,
        newPassword: passwordForm.next,
      });
      setPasswordOpen(false);
      toast.success('Mot de passe modifié. Vos autres sessions ont été déconnectées.');
    } catch (error) {
      const message = errorMessage(error);
      setPasswordError(message);
      toast.error(message);
    } finally {
      setPasswordSaving(false);
    }
  }

  if (!validId) {
    return (
      <div className="page">
        <Card>
          <LoadingBlock label="Chargement du profil…" />
        </Card>
      </div>
    );
  }

  if (profileQuery.isLoading) {
    return (
      <div className="page">
        <Card>
          <LoadingBlock label="Chargement du profil…" />
        </Card>
      </div>
    );
  }

  if (profileQuery.isError || !data) {
    return (
      <div className="page">
        <PageHeader
          title="Profil"
          back={
            <Link to="/membres">
              <ArrowLeft size={14} /> Retour aux membres
            </Link>
          }
        />
        <Card>
          <ErrorState
            message={profileQuery.isError ? errorMessage(profileQuery.error) : 'Profil introuvable.'}
            onRetry={() => profileQuery.refetch()}
          />
        </Card>
      </div>
    );
  }

  const user = data.user;
  const fullUserName = fullName(user);
  const showManageLink = can('members.manage') && !data.isSelf;

  return (
    <div className="page">
      <PageHeader
        title={data.isSelf ? 'Mon profil' : 'Profil du membre'}
        subtitle="Informations, responsabilités et historique d’activité."
        back={
          !data.isSelf ? (
            <Link to="/membres">
              <ArrowLeft size={14} /> Retour aux membres
            </Link>
          ) : undefined
        }
        actions={
          <>
            {data.isSelf && (
              <>
                <Button variant="secondary" icon={<KeyRound size={16} />} onClick={openPasswordModal}>
                  Changer mon mot de passe
                </Button>
                <Button icon={<Pencil size={16} />} onClick={openEditProfile}>
                  Modifier mon profil
                </Button>
              </>
            )}
            {showManageLink && (
              <Link to="/membres" className="btn btn-secondary">
                <Users size={16} /> Gérer les membres
              </Link>
            )}
          </>
        }
      />

      {/* En-tête du profil */}
      <Card className="adm-profile-hero">
        <div className="adm-profile-hero-main">
          <Avatar id={user.id} firstName={user.firstName} lastName={user.lastName} size="xl" />
          <div className="grow">
            <div className="row-wrap">
              <h2 className="adm-profile-name">{fullUserName}</h2>
              {user.status === 'active' ? (
                <Badge tone="green" dot>
                  Actif
                </Badge>
              ) : (
                <Badge tone="neutral" dot>
                  Désactivé
                </Badge>
              )}
              {data.isSelf && <Badge tone="teal">C’est vous</Badge>}
            </div>
            <div className="row-wrap mt-8">
              {user.roles.length ? (
                user.roles.map((role) => (
                  <Badge key={role.id} tone={role.systemKey === 'admin' ? 'purple' : 'teal'}>
                    <ShieldCheck size={12} /> {role.name}
                  </Badge>
                ))
              ) : (
                <span className="muted small">Aucun rôle attribué</span>
              )}
            </div>
            <div className="adm-profile-contacts">
              <a href={`mailto:${user.email}`} className="adm-contact-link">
                <Mail size={15} /> {user.email}
              </a>
              {user.phone && (
                <a href={`tel:${user.phone.replace(/\s/g, '')}`} className="adm-contact-link">
                  <Phone size={15} /> {user.phone}
                </a>
              )}
              <span className="adm-contact-meta">
                <CalendarDays size={15} /> Membre depuis le {formatDate(user.createdAt)}
              </span>
              <span className="adm-contact-meta">
                <Clock size={15} /> Dernière connexion : {user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'jamais'}
              </span>
            </div>
          </div>
        </div>
        {user.bio && (
          <div className="adm-profile-bio">
            <div className="adm-profile-bio-label">À propos</div>
            <p>{user.bio}</p>
          </div>
        )}
      </Card>

      {/* Statistiques */}
      <div className="adm-stats-grid mt-16">
        <Card className="adm-stat-card">
          <div className="adm-stat-icon adm-icon-green">
            <CalendarDays size={20} />
          </div>
          <div>
            <div className="adm-stat-value">{data.stats.managedEvents}</div>
            <div className="adm-stat-label">Événement{data.stats.managedEvents > 1 ? 's' : ''} géré{data.stats.managedEvents > 1 ? 's' : ''}</div>
          </div>
        </Card>
        <Card className="adm-stat-card">
          <div className="adm-stat-icon adm-icon-blue">
            <Users size={20} />
          </div>
          <div>
            <div className="adm-stat-value">{data.stats.teamEvents}</div>
            <div className="adm-stat-label">Équipe{data.stats.teamEvents > 1 ? 's' : ''} organisatrice{data.stats.teamEvents > 1 ? 's' : ''}</div>
          </div>
        </Card>
        <Card className="adm-stat-card">
          <div className="adm-stat-icon adm-icon-amber">
            <ListTodo size={20} />
          </div>
          <div>
            <div className="adm-stat-value">{data.stats.openTasks}</div>
            <div className="adm-stat-label">Tâche{data.stats.openTasks > 1 ? 's' : ''} en cours</div>
          </div>
        </Card>
        <Card className="adm-stat-card">
          <div className="adm-stat-icon adm-icon-purple">
            <CheckCircle2 size={20} />
          </div>
          <div>
            <div className="adm-stat-value">{data.stats.completedTasks}</div>
            <div className="adm-stat-label">Tâche{data.stats.completedTasks > 1 ? 's' : ''} terminée{data.stats.completedTasks > 1 ? 's' : ''}</div>
          </div>
        </Card>
      </div>

      {/* Responsabilités */}
      <div className="adm-profile-grid mt-16">
        <Card>
          <div className="card-head">
            <h2>Événements dont {data.isSelf ? 'je suis' : 'il/elle est'} responsable</h2>
            <Badge tone="neutral">{data.stats.managedEvents}</Badge>
          </div>
          {data.managedEvents.length === 0 ? (
            <EmptyState
              compact
              icon={<CalendarDays size={20} />}
              title="Aucun événement géré"
              description="Les événements dont ce membre est responsable principal apparaîtront ici."
            />
          ) : (
            <ul className="adm-event-list">
              {data.managedEvents.map((ev) => (
                <li key={ev.id}>
                  <Link to={`/evenements/${ev.id}`} className="adm-event-row">
                    <div className="grow">
                      <div className="strong">{ev.name}</div>
                      <div className="muted small mt-4">{formatEventPeriod(ev.startAt, ev.endAt)}</div>
                    </div>
                    <div className="row-wrap">
                      {ev.archivedAt && <Badge tone="outline">Archivé</Badge>}
                      <Badge tone={eventTone(ev.status)} dot>
                        {EVENT_STATUSES.find((s) => s.value === ev.status)?.label ?? ev.status}
                      </Badge>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <div className="card-head">
            <h2>Tâches assignées</h2>
            <Badge tone="neutral">{data.stats.openTasks + data.stats.completedTasks}</Badge>
          </div>
          {data.tasks.length === 0 ? (
            <EmptyState
              compact
              icon={<ListTodo size={20} />}
              title="Aucune tâche assignée"
              description="Les tâches attribuées à ce membre apparaîtront ici."
            />
          ) : (
            <ul className="adm-task-list">
              {data.tasks.map((task) => {
                const priority = TASK_PRIORITIES.find((p) => p.value === task.priority);
                const due = dueMeta(task.dueDate);
                return (
                  <li key={task.id}>
                    <Link to={`/taches?task=${task.id}`} className="adm-task-row">
                      <div className="grow">
                        <div className="strong">{task.title}</div>
                        <div className="row-wrap mt-4">
                          <BadgeWithColor color={task.statusColor}>{task.statusName}</BadgeWithColor>
                          <BadgeWithColor color={priority?.color}>{priority?.label ?? task.priority}</BadgeWithColor>
                          {task.eventName && <span className="muted small">{task.eventName}</span>}
                        </div>
                      </div>
                      <span className={`adm-due adm-due-${due.tone} nowrap`}>{due.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {/* Historique */}
      <Card className="mt-16">
        <div className="card-head">
          <h2>Historique d’activité</h2>
          {!data.activityRestricted && <Badge tone="neutral">{data.activities.length} dernière{data.activities.length > 1 ? 's' : ''} action{data.activities.length > 1 ? 's' : ''}</Badge>}
        </div>
        {data.activityRestricted ? (
          <div className="card-body">
            <div className="adm-restricted">
              <div className="adm-restricted-icon">
                <Lock size={20} />
              </div>
              <div>
                <h3>Historique privé</h3>
                <p>
                  L’historique d’activité de {fullUserName} est visible uniquement par l’intéressé{data.isSelf ? '' : ' et les administrateurs'}.
                  Seules les informations de profil et les responsabilités sont publiques.
                </p>
              </div>
            </div>
          </div>
        ) : data.activities.length === 0 ? (
          <EmptyState compact icon={<Clock size={20} />} title="Aucune activité enregistrée" description="Les actions réalisées par ce membre apparaîtront dans cet historique." />
        ) : (
          <ul className="adm-timeline">
            {data.activities.map((activity) => (
              <li key={activity.id} className="adm-timeline-item">
                <span className="adm-timeline-dot" />
                <div className="grow">
                  <p className="adm-timeline-summary">{activity.summary}</p>
                  <div className="row-wrap mt-4">
                    <span className="muted small">{formatDateTime(activity.createdAt)}</span>
                    {activity.eventId && (
                      <Link to={`/evenements/${activity.eventId}`} className="adm-context-link">
                        Voir l’événement
                      </Link>
                    )}
                    {activity.taskId && (
                      <Link to={`/taches?task=${activity.taskId}`} className="adm-context-link">
                        Voir la tâche
                      </Link>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Modale édition profil */}
      <Modal
        open={editOpen}
        onClose={() => !editSaving && setEditOpen(false)}
        title="Modifier mon profil"
        subtitle="Ces informations sont visibles par les autres membres du collectif."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditOpen(false)} disabled={editSaving}>
              Annuler
            </Button>
            <Button type="submit" form="profile-edit-form" loading={editSaving}>
              Enregistrer
            </Button>
          </>
        }
      >
        <form id="profile-edit-form" onSubmit={submitProfile} className="stack">
          {editError && (
            <div className="form-error-banner" role="alert">
              {editError}
            </div>
          )}
          <div className="form-grid">
            <Field label="Prénom" required>
              <input
                className="input"
                value={editForm.firstName}
                onChange={(e) => setEditForm({ ...editForm, firstName: e.target.value })}
                autoComplete="given-name"
                required
                minLength={2}
                maxLength={80}
              />
            </Field>
            <Field label="Nom" required>
              <input
                className="input"
                value={editForm.lastName}
                onChange={(e) => setEditForm({ ...editForm, lastName: e.target.value })}
                autoComplete="family-name"
                required
                minLength={2}
                maxLength={80}
              />
            </Field>
            <Field label="Téléphone" full>
              <input
                className="input"
                type="tel"
                value={editForm.phone}
                onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                placeholder="06 12 34 56 78"
                maxLength={40}
              />
            </Field>
            <Field label="Bio / responsabilités" full hint="1000 caractères maximum.">
              <textarea
                className="textarea"
                rows={4}
                value={editForm.bio}
                onChange={(e) => setEditForm({ ...editForm, bio: e.target.value })}
                placeholder="Présentez votre rôle dans le collectif…"
                maxLength={1000}
              />
            </Field>
          </div>
          <p className="muted small">
            Votre adresse e-mail et vos rôles sont gérés par un administrateur depuis la page Membres & rôles.
          </p>
        </form>
      </Modal>

      {/* Modale mot de passe */}
      <Modal
        open={passwordOpen}
        onClose={() => !passwordSaving && setPasswordOpen(false)}
        title="Changer mon mot de passe"
        subtitle="Les autres sessions ouvertes avec votre compte seront déconnectées."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPasswordOpen(false)} disabled={passwordSaving}>
              Annuler
            </Button>
            <Button type="submit" form="password-form" loading={passwordSaving}>
              Changer le mot de passe
            </Button>
          </>
        }
      >
        <form id="password-form" onSubmit={submitPassword} className="stack">
          {passwordError && (
            <div className="form-error-banner" role="alert">
              {passwordError}
            </div>
          )}
          <Field label="Mot de passe actuel" required>
            <input
              className="input"
              type="password"
              value={passwordForm.current}
              onChange={(e) => setPasswordForm({ ...passwordForm, current: e.target.value })}
              autoComplete="current-password"
              required
            />
          </Field>
          <div className="form-grid">
            <Field label="Nouveau mot de passe" required hint="8 caractères minimum, avec une lettre et un chiffre.">
              <input
                className="input"
                type="password"
                value={passwordForm.next}
                onChange={(e) => setPasswordForm({ ...passwordForm, next: e.target.value })}
                autoComplete="new-password"
                required
                minLength={8}
              />
            </Field>
            <Field label="Confirmer le nouveau mot de passe" required>
              <input
                className="input"
                type="password"
                value={passwordForm.confirm}
                onChange={(e) => setPasswordForm({ ...passwordForm, confirm: e.target.value })}
                autoComplete="new-password"
                required
                minLength={8}
              />
            </Field>
          </div>
        </form>
      </Modal>
    </div>
  );
}
