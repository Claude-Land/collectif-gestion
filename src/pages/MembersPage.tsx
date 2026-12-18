import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
} from 'lucide-react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  LoadingBlock,
  Modal,
  PageHeader,
  Tabs,
} from '../components/ui';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from '../lib/api';
import { formatDateTime, fullName, relativeTime } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import '../styles-admin.css';

type RoleLite = { id: number; name: string; systemKey: string | null };

type Member = {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  bio: string | null;
  status: 'active' | 'disabled';
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  roles: RoleLite[];
  openTasks: number;
};

type Role = {
  id: number;
  name: string;
  description: string;
  systemKey: string | null;
  isAdmin: boolean;
  permissions: string[];
  memberCount: number;
  createdAt: string;
  updatedAt: string;
};

type PermissionItem = { key: string; label: string; description: string };
type PermissionGroup = { label: string; permissions: readonly PermissionItem[] };

type MemberFormState = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  bio: string;
  password: string;
  roleIds: number[];
  status: 'active' | 'disabled';
};

const EMPTY_MEMBER_FORM: MemberFormState = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  bio: '',
  password: '',
  roleIds: [],
  status: 'active',
};

type RoleFormState = {
  name: string;
  description: string;
  permissions: string[];
};

export default function MembersPage() {
  const { user: me, can, refresh } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  const canMembers = can('members.view') || can('members.manage');
  const canRoles = can('roles.view') || can('roles.manage');
  const canManageMembers = can('members.manage');
  const canManageRoles = can('roles.manage');

  const [activeTab, setActiveTab] = useState<'members' | 'roles'>(canMembers ? 'members' : 'roles');
  const effectiveTab: 'members' | 'roles' = activeTab === 'roles' && canRoles ? 'roles' : canMembers ? 'members' : 'roles';

  // ------------------------------ Membres ------------------------------
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const usersQuery = useQuery({
    queryKey: ['users', search, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (statusFilter) params.set('status', statusFilter);
      const qs = params.toString();
      return apiGet<{ users: Member[] }>(`/api/users${qs ? `?${qs}` : ''}`);
    },
    enabled: canMembers,
  });

  const rolesQuery = useQuery({
    queryKey: ['roles'],
    queryFn: () => apiGet<{ roles: Role[] }>('/api/roles'),
    enabled: canRoles || canManageMembers,
  });

  const permissionsQuery = useQuery({
    queryKey: ['permissions'],
    queryFn: () => apiGet<{ groups: PermissionGroup[] }>('/api/roles/permissions'),
    enabled: canRoles,
    staleTime: 5 * 60 * 1000,
  });

  const users = usersQuery.data?.users ?? [];
  const roles = rolesQuery.data?.roles ?? [];
  const groups = permissionsQuery.data?.groups ?? [];

  const permissionMeta = useMemo(() => {
    const map = new Map<string, PermissionItem & { group: string }>();
    for (const group of groups) {
      for (const permission of group.permissions) {
        map.set(permission.key, { ...permission, group: group.label });
      }
    }
    return map;
  }, [groups]);

  // ------------------------------ Modale membre ------------------------------
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [memberForm, setMemberForm] = useState<MemberFormState>(EMPTY_MEMBER_FORM);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberSaving, setMemberSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  const editingSelf = !!editingMember && editingMember.id === me?.id;

  function openCreateMember() {
    const defaultRole = roles.find((r) => r.systemKey === 'member');
    setEditingMember(null);
    setMemberForm({ ...EMPTY_MEMBER_FORM, roleIds: defaultRole ? [defaultRole.id] : [] });
    setMemberError(null);
    setMemberModalOpen(true);
  }

  function openEditMember(member: Member) {
    setEditingMember(member);
    setMemberForm({
      firstName: member.firstName,
      lastName: member.lastName,
      email: member.email,
      phone: member.phone ?? '',
      bio: member.bio ?? '',
      password: '',
      roleIds: member.roles.map((r) => r.id),
      status: member.status,
    });
    setMemberError(null);
    setMemberModalOpen(true);
  }

  function toggleFormRole(roleId: number, checked: boolean) {
    setMemberForm((prev) => ({
      ...prev,
      roleIds: checked ? [...new Set([...prev.roleIds, roleId])] : prev.roleIds.filter((id) => id !== roleId),
    }));
  }

  async function submitMember(event: FormEvent) {
    event.preventDefault();
    setMemberError(null);
    const firstName = memberForm.firstName.trim();
    const lastName = memberForm.lastName.trim();
    const email = memberForm.email.trim().toLowerCase();
    if (firstName.length < 2) {
      setMemberError('Le prénom doit contenir au moins 2 caractères.');
      return;
    }
    if (lastName.length < 2) {
      setMemberError('Le nom doit contenir au moins 2 caractères.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setMemberError('Adresse e-mail invalide.');
      return;
    }
    if (!memberForm.roleIds.length) {
      setMemberError('Sélectionnez au moins un rôle.');
      return;
    }
    const password = memberForm.password;
    if (!editingMember) {
      if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        setMemberError('Le mot de passe doit contenir au moins 8 caractères, dont une lettre et un chiffre.');
        return;
      }
    } else if (password && (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password))) {
      setMemberError('Le nouveau mot de passe doit contenir au moins 8 caractères, dont une lettre et un chiffre.');
      return;
    }

    setMemberSaving(true);
    try {
      if (editingMember) {
        const payload: Record<string, unknown> = {
          firstName,
          lastName,
          email,
          phone: memberForm.phone.trim() || null,
          bio: memberForm.bio.trim() || null,
          roleIds: memberForm.roleIds,
        };
        if (!editingSelf) payload.status = memberForm.status;
        if (password) payload.password = password;
        await apiPatch(`/api/users/${editingMember.id}`, payload);
        toast.success('Membre mis à jour.');
        if (editingSelf) await refresh();
      } else {
        await apiPost('/api/users', {
          firstName,
          lastName,
          email,
          phone: memberForm.phone.trim() || null,
          bio: memberForm.bio.trim() || null,
          password,
          roleIds: memberForm.roleIds,
          status: memberForm.status,
        });
        toast.success('Nouveau membre créé.');
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['users'] }),
        queryClient.invalidateQueries({ queryKey: ['roles'] }),
        queryClient.invalidateQueries({ queryKey: ['user-options'] }),
      ]);
      setMemberModalOpen(false);
    } catch (error) {
      const message = errorMessage(error);
      setMemberError(message);
      toast.error(message);
    } finally {
      setMemberSaving(false);
    }
  }

  async function toggleMemberStatus(member: Member) {
    if (member.id === me?.id) return;
    const nextStatus = member.status === 'active' ? 'disabled' : 'active';
    if (
      nextStatus === 'disabled' &&
      !window.confirm(
        `Désactiver le compte de ${fullName(member)} ? Ses sessions seront fermées et il ne pourra plus se connecter.`,
      )
    ) {
      return;
    }
    setTogglingId(member.id);
    try {
      await apiPatch(`/api/users/${member.id}`, { status: nextStatus });
      toast.success(nextStatus === 'disabled' ? 'Compte désactivé.' : 'Compte réactivé.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['users'] }),
        queryClient.invalidateQueries({ queryKey: ['roles'] }),
      ]);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setTogglingId(null);
    }
  }

  // ------------------------------ Modale rôle ------------------------------
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [roleForm, setRoleForm] = useState<RoleFormState>({ name: '', description: '', permissions: [] });
  const [roleError, setRoleError] = useState<string | null>(null);
  const [roleSaving, setRoleSaving] = useState(false);

  const editingAdminRole = !!editingRole?.isAdmin;

  function openCreateRole() {
    setEditingRole(null);
    setRoleForm({ name: '', description: '', permissions: ['dashboard.view'] });
    setRoleError(null);
    setRoleModalOpen(true);
  }

  function openEditRole(role: Role) {
    setEditingRole(role);
    setRoleForm({ name: role.name, description: role.description, permissions: [...role.permissions] });
    setRoleError(null);
    setRoleModalOpen(true);
  }

  function toggleRolePermission(key: string, checked: boolean) {
    if (editingAdminRole) return;
    setRoleForm((prev) => ({
      ...prev,
      permissions: checked ? [...new Set([...prev.permissions, key])] : prev.permissions.filter((p) => p !== key),
    }));
  }

  async function submitRole(event: FormEvent) {
    event.preventDefault();
    setRoleError(null);
    const name = roleForm.name.trim();
    if (name.length < 2) {
      setRoleError('Le nom du rôle doit contenir au moins 2 caractères.');
      return;
    }
    setRoleSaving(true);
    try {
      if (editingRole) {
        const payload: Record<string, unknown> = { name, description: roleForm.description.trim() };
        if (!editingAdminRole) payload.permissions = roleForm.permissions;
        await apiPatch(`/api/roles/${editingRole.id}`, payload);
        toast.success('Rôle mis à jour.');
      } else {
        await apiPost('/api/roles', {
          name,
          description: roleForm.description.trim(),
          permissions: roleForm.permissions,
        });
        toast.success('Rôle créé.');
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['roles'] }),
        queryClient.invalidateQueries({ queryKey: ['users'] }),
      ]);
      await refresh();
      setRoleModalOpen(false);
    } catch (error) {
      const message = errorMessage(error);
      setRoleError(message);
      toast.error(message);
    } finally {
      setRoleSaving(false);
    }
  }

  // ------------------------------ Suppression d'un rôle ------------------------------
  const [roleToDelete, setRoleToDelete] = useState<Role | null>(null);
  const [replacementId, setReplacementId] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletingRole, setDeletingRole] = useState(false);

  function openDeleteRole(role: Role) {
    setRoleToDelete(role);
    setReplacementId('');
    setDeleteError(null);
  }

  const replacementRoles = roleToDelete ? roles.filter((r) => r.id !== roleToDelete.id) : [];

  async function confirmDeleteRole() {
    if (!roleToDelete) return;
    setDeleteError(null);
    if (roleToDelete.memberCount > 0 && !replacementId) {
      setDeleteError('Choisissez un rôle de remplacement pour les membres concernés.');
      return;
    }
    setDeletingRole(true);
    try {
      const qs = roleToDelete.memberCount > 0 ? `?replacementRoleId=${encodeURIComponent(replacementId)}` : '';
      await apiDelete(`/api/roles/${roleToDelete.id}${qs}`);
      toast.success(
        roleToDelete.memberCount > 0
          ? `Rôle supprimé. ${roleToDelete.memberCount} membre(s) ont reçu le rôle de remplacement.`
          : 'Rôle supprimé.',
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['roles'] }),
        queryClient.invalidateQueries({ queryKey: ['users'] }),
      ]);
      await refresh();
      setRoleToDelete(null);
    } catch (error) {
      const message = errorMessage(error);
      setDeleteError(message);
      toast.error(message);
    } finally {
      setDeletingRole(false);
    }
  }

  if (!canMembers && !canRoles) {
    return (
      <div className="page">
        <Card className="card-pad">
          <EmptyState
            icon={<ShieldCheck size={22} />}
            title="Accès non autorisé"
            description="Vous n’avez pas la permission de consulter les membres ou les rôles du collectif."
          />
        </Card>
      </div>
    );
  }

  const tabs = [
    { key: 'members', label: 'Membres', count: usersQuery.data?.users.length, hidden: !canMembers },
    { key: 'roles', label: 'Rôles & permissions', count: rolesQuery.data?.roles.length, hidden: !canRoles },
  ];

  return (
    <div className="page">
      <PageHeader
        title="Membres & rôles"
        subtitle="Gérez les comptes du collectif, les responsabilités et les permissions associées à chaque rôle."
        actions={
          effectiveTab === 'members' ? (
            canManageMembers ? (
              <Button icon={<UserPlus size={17} />} onClick={openCreateMember} disabled={rolesQuery.isLoading || rolesQuery.isError}>
                Nouveau membre
              </Button>
            ) : undefined
          ) : canManageRoles ? (
            <Button
              icon={<Plus size={17} />}
              onClick={openCreateRole}
              disabled={permissionsQuery.isLoading || permissionsQuery.isError}
            >
              Nouveau rôle
            </Button>
          ) : undefined
        }
      />

      <Tabs tabs={tabs} active={effectiveTab} onChange={(key) => setActiveTab(key as 'members' | 'roles')} />

      {effectiveTab === 'members' && canMembers && (
        <div className="adm-section">
          {canManageMembers && rolesQuery.isError && (
            <div className="form-error-banner" role="alert">
              Impossible de charger les rôles nécessaires à la gestion des membres : {errorMessage(rolesQuery.error)}
            </div>
          )}
          <div className="toolbar">
            <form
              className="search-box"
              onSubmit={(e) => {
                e.preventDefault();
                setSearch(searchInput.trim());
              }}
            >
              <Search size={16} />
              <input
                className="input"
                type="search"
                placeholder="Rechercher un nom, un e-mail…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                aria-label="Rechercher un membre"
              />
            </form>
            <select
              className="select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filtrer par statut"
            >
              <option value="">Tous les statuts</option>
              <option value="active">Actifs</option>
              <option value="disabled">Désactivés</option>
            </select>
            {search && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setSearchInput('');
                }}
              >
                Effacer la recherche
              </Button>
            )}
            <span className="grow" />
            {usersQuery.data && (
              <span className="muted small">
                {users.length} membre{users.length > 1 ? 's' : ''} affiché{users.length > 1 ? 's' : ''}
              </span>
            )}
          </div>

          {usersQuery.isError && (
            <Card>
              <ErrorState message={errorMessage(usersQuery.error)} onRetry={() => usersQuery.refetch()} />
            </Card>
          )}

          {usersQuery.isLoading && (
            <Card>
              <LoadingBlock label="Chargement des membres…" />
            </Card>
          )}

          {usersQuery.data && users.length === 0 && (
            <Card>
              <EmptyState
                icon={<Users size={22} />}
                title="Aucun membre trouvé"
                description={
                  search || statusFilter
                    ? 'Aucun membre ne correspond à ces critères. Modifiez la recherche ou le filtre de statut.'
                    : 'Créez le premier compte membre du collectif.'
                }
                action={
                  canManageMembers && !search && !statusFilter ? (
                    <Button icon={<UserPlus size={16} />} onClick={openCreateMember}>
                      Nouveau membre
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          )}

          {usersQuery.data && users.length > 0 && (
            <Card className="adm-table-card">
              <div className="table-wrap">
                <table className="table adm-members-table">
                  <thead>
                    <tr>
                      <th>Membre</th>
                      <th>Rôles</th>
                      <th>Tâches ouvertes</th>
                      <th>Dernière connexion</th>
                      <th>Statut</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((member) => {
                      const isSelf = member.id === me?.id;
                      return (
                        <tr key={member.id} className={member.status === 'disabled' ? 'adm-row-disabled' : ''}>
                          <td>
                            <div className="row">
                              <Avatar
                                id={member.id}
                                firstName={member.firstName}
                                lastName={member.lastName}
                                size="md"
                              />
                              <div className="grow">
                                <Link to={`/profil/${member.id}`} className="strong adm-member-link">
                                  {fullName(member)}
                                  {isSelf && <span className="adm-you">vous</span>}
                                </Link>
                                <div className="muted small break-word">{member.email}</div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className="row-wrap">
                              {member.roles.length ? (
                                member.roles.map((role) => (
                                  <Badge key={role.id} tone={role.systemKey === 'admin' ? 'purple' : 'teal'}>
                                    {role.name}
                                  </Badge>
                                ))
                              ) : (
                                <span className="muted small">Aucun rôle</span>
                              )}
                            </div>
                          </td>
                          <td>
                            <span className="adm-count-cell">{member.openTasks}</span>
                          </td>
                          <td>
                            {member.lastLoginAt ? (
                              <span title={formatDateTime(member.lastLoginAt)}>{relativeTime(member.lastLoginAt)}</span>
                            ) : (
                              <span className="muted">Jamais</span>
                            )}
                          </td>
                          <td>
                            {member.status === 'active' ? (
                              <Badge tone="green" dot>
                                Actif
                              </Badge>
                            ) : (
                              <Badge tone="neutral" dot>
                                Désactivé
                              </Badge>
                            )}
                          </td>
                          <td>
                            <div className="table-actions adm-member-actions">
                              <Link
                                to={`/profil/${member.id}`}
                                className="icon-btn"
                                aria-label={`Voir le profil de ${fullName(member)}`}
                                title={`Voir le profil de ${fullName(member)}`}
                              >
                                <Users size={16} />
                              </Link>
                              {canManageMembers && (
                                <>
                                  <IconButton label={`Modifier ${fullName(member)}`} onClick={() => openEditMember(member)}>
                                    <Pencil size={16} />
                                  </IconButton>
                                  {!isSelf && (
                                    <IconButton
                                      label={
                                        member.status === 'active'
                                          ? `Désactiver ${fullName(member)}`
                                          : `Réactiver ${fullName(member)}`
                                      }
                                      className={member.status === 'active' ? 'danger' : ''}
                                      disabled={togglingId === member.id}
                                      onClick={() => toggleMemberStatus(member)}
                                    >
                                      {member.status === 'active' ? <UserX size={16} /> : <UserCheck size={16} />}
                                    </IconButton>
                                  )}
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
            </Card>
          )}
        </div>
      )}

      {effectiveTab === 'roles' && canRoles && (
        <div className="adm-section">
          <div className="adm-info-strip">
            <ShieldCheck size={17} />
            <p>
              Un rôle regroupe des permissions. Un membre peut cumuler plusieurs rôles : ses droits sont alors l’union des
              permissions de ses rôles. Le collectif doit toujours conserver au moins un administrateur actif.
            </p>
          </div>

          {canManageRoles && permissionsQuery.isError && (
            <div className="form-error-banner" role="alert">
              Impossible de charger le catalogue des permissions : {errorMessage(permissionsQuery.error)}
            </div>
          )}

          {rolesQuery.isError && (
            <Card>
              <ErrorState message={errorMessage(rolesQuery.error)} onRetry={() => rolesQuery.refetch()} />
            </Card>
          )}

          {(rolesQuery.isLoading || (canRoles && permissionsQuery.isLoading)) && (
            <Card>
              <LoadingBlock label="Chargement des rôles…" />
            </Card>
          )}

          {rolesQuery.data && (
            <div className="adm-roles-grid">
              {roles.map((role) => {
                const roleGroups = groups
                  .map((group) => ({
                    label: group.label,
                    permissions: group.permissions.filter((p) => role.permissions.includes(p.key)),
                  }))
                  .filter((g) => g.permissions.length > 0);
                return (
                  <Card key={role.id} className="adm-role-card">
                    <div className="adm-role-head">
                      <div className="adm-role-icon">
                        <ShieldCheck size={20} />
                      </div>
                      <div className="grow">
                        <div className="row-wrap">
                          <h3>{role.name}</h3>
                          {role.isAdmin ? (
                            <Badge tone="purple">Administrateur système</Badge>
                          ) : role.systemKey ? (
                            <Badge tone="outline">Système</Badge>
                          ) : (
                            <Badge tone="teal">Personnalisé</Badge>
                          )}
                        </div>
                        <p className="adm-role-desc">{role.description || 'Aucune description.'}</p>
                      </div>
                      {(canManageRoles || role.isAdmin) && (
                        <div className="row">
                          {canManageRoles && (
                            <IconButton label={`Modifier le rôle ${role.name}`} onClick={() => openEditRole(role)}>
                              <Pencil size={16} />
                            </IconButton>
                          )}
                          {canManageRoles && !role.isAdmin && (
                            <IconButton
                              label={`Supprimer le rôle ${role.name}`}
                              className="danger"
                              onClick={() => openDeleteRole(role)}
                            >
                              <Trash2 size={16} />
                            </IconButton>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="adm-role-meta">
                      <span className="adm-role-meta-item">
                        <Users size={15} />
                        {role.memberCount} membre{role.memberCount > 1 ? 's' : ''} attribué{role.memberCount > 1 ? 's' : ''}
                      </span>
                      <span className="adm-role-meta-item">
                        <ShieldCheck size={15} />
                        {role.permissions.length} permission{role.permissions.length > 1 ? 's' : ''}
                      </span>
                    </div>

                    <details className="adm-role-perms">
                      <summary>
                        <span>Voir le détail des permissions</span>
                        <ChevronDown size={16} className="adm-chevron" />
                      </summary>
                      <div className="adm-perm-groups">
                        {permissionsQuery.isError ? (
                          <p className="muted small">Impossible de charger le détail des permissions.</p>
                        ) : roleGroups.length === 0 ? (
                          <p className="muted small">Aucune permission attribuée.</p>
                        ) : null}
                        {roleGroups.map((group) => (
                          <div key={group.label} className="adm-perm-group">
                            <div className="adm-perm-group-label">{group.label}</div>
                            <div className="chips">
                              {group.permissions.map((permission) => (
                                <span
                                  key={permission.key}
                                  className="chip adm-perm-chip"
                                  title={permission.description || permissionMeta.get(permission.key)?.description}
                                >
                                  {permission.label}
                                </span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </details>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ------------------------------ Modale membre ------------------------------ */}
      <Modal
        open={memberModalOpen}
        onClose={() => !memberSaving && setMemberModalOpen(false)}
        title={editingMember ? `Modifier ${fullName(editingMember)}` : 'Nouveau membre'}
        subtitle={
          editingMember
            ? 'Mettez à jour les informations, les rôles ou le mot de passe du membre.'
            : 'Créez un compte et attribuez-lui un ou plusieurs rôles.'
        }
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMemberModalOpen(false)} disabled={memberSaving}>
              Annuler
            </Button>
            <Button type="submit" form="member-form" loading={memberSaving}>
              {editingMember ? 'Enregistrer les modifications' : 'Créer le membre'}
            </Button>
          </>
        }
      >
        <form id="member-form" onSubmit={submitMember}>
          {memberError && (
            <div className="form-error-banner" role="alert">
              {memberError}
            </div>
          )}
          <div className="form-grid">
            <Field label="Prénom" required>
              <input
                className="input"
                value={memberForm.firstName}
                onChange={(e) => setMemberForm({ ...memberForm, firstName: e.target.value })}
                autoComplete="given-name"
                required
                minLength={2}
                maxLength={80}
              />
            </Field>
            <Field label="Nom" required>
              <input
                className="input"
                value={memberForm.lastName}
                onChange={(e) => setMemberForm({ ...memberForm, lastName: e.target.value })}
                autoComplete="family-name"
                required
                minLength={2}
                maxLength={80}
              />
            </Field>
            <Field label="Adresse e-mail" required>
              <input
                className="input"
                type="email"
                value={memberForm.email}
                onChange={(e) => setMemberForm({ ...memberForm, email: e.target.value })}
                autoComplete="email"
                required
              />
            </Field>
            <Field label="Téléphone">
              <input
                className="input"
                type="tel"
                value={memberForm.phone}
                onChange={(e) => setMemberForm({ ...memberForm, phone: e.target.value })}
                placeholder="06 12 34 56 78"
                maxLength={40}
              />
            </Field>
            <Field label="Bio / responsabilités" full>
              <textarea
                className="textarea"
                rows={2}
                value={memberForm.bio}
                onChange={(e) => setMemberForm({ ...memberForm, bio: e.target.value })}
                placeholder="Quelques mots sur le rôle du membre dans le collectif…"
                maxLength={1000}
              />
            </Field>
            <Field
              label={editingMember ? 'Nouveau mot de passe' : 'Mot de passe'}
              required={!editingMember}
              hint={
                editingMember
                  ? 'Laissez vide pour conserver le mot de passe actuel. Si vous le changez, les autres sessions du membre seront déconnectées.'
                  : '8 caractères minimum, avec au moins une lettre et un chiffre.'
              }
            >
              <input
                className="input"
                type="password"
                value={memberForm.password}
                onChange={(e) => setMemberForm({ ...memberForm, password: e.target.value })}
                autoComplete="new-password"
                required={!editingMember}
                minLength={editingMember ? undefined : 8}
              />
            </Field>
            {editingMember ? (
              <Field label="Statut du compte" hint={editingSelf ? 'Vous ne pouvez pas désactiver votre propre compte.' : undefined}>
                <select
                  className="select"
                  value={memberForm.status}
                  onChange={(e) => setMemberForm({ ...memberForm, status: e.target.value as 'active' | 'disabled' })}
                  disabled={editingSelf}
                >
                  <option value="active">Actif</option>
                  <option value="disabled">Désactivé</option>
                </select>
              </Field>
            ) : (
              <Field label="Statut du compte">
                <select
                  className="select"
                  value={memberForm.status}
                  onChange={(e) => setMemberForm({ ...memberForm, status: e.target.value as 'active' | 'disabled' })}
                >
                  <option value="active">Actif</option>
                  <option value="disabled">Désactivé</option>
                </select>
              </Field>
            )}
          </div>

          <div className="form-section">
            <div className="form-section-title">Rôles attribués
              <span className="req"> *</span>
            </div>
            {rolesQuery.isError ? (
              <div className="form-error-banner">
                Impossible de charger la liste des rôles : {errorMessage(rolesQuery.error)}
              </div>
            ) : rolesQuery.isLoading ? (
              <LoadingBlock label="Chargement des rôles…" />
            ) : (
              <div className="checkbox-grid">
                {roles.map((role) => (
                  <label key={role.id} className="check">
                    <input
                      type="checkbox"
                      checked={memberForm.roleIds.includes(role.id)}
                      onChange={(e) => toggleFormRole(role.id, e.target.checked)}
                    />
                    <span>
                      <span className="strong">{role.name}</span>
                      {role.systemKey === 'admin' && <span className="adm-inline-badge">admin</span>}
                    </span>
                  </label>
                ))}
              </div>
            )}
            <p className="field-hint mt-8">
              Les permissions du membre sont l’union des permissions de ses rôles. Au moins un rôle est obligatoire.
            </p>
          </div>
        </form>
      </Modal>

      {/* ------------------------------ Modale rôle ------------------------------ */}
      <Modal
        open={roleModalOpen}
        onClose={() => !roleSaving && setRoleModalOpen(false)}
        title={editingRole ? `Modifier le rôle « ${editingRole.name} »` : 'Nouveau rôle'}
        subtitle={
          editingAdminRole
            ? 'Le rôle Administrateur système conserve automatiquement toutes les permissions.'
            : 'Choisissez les permissions accordées aux membres qui porteront ce rôle.'
        }
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRoleModalOpen(false)} disabled={roleSaving}>
              Annuler
            </Button>
            <Button type="submit" form="role-form" loading={roleSaving}>
              {editingRole ? 'Enregistrer le rôle' : 'Créer le rôle'}
            </Button>
          </>
        }
      >
        <form id="role-form" onSubmit={submitRole}>
          {roleError && (
            <div className="form-error-banner" role="alert">
              {roleError}
            </div>
          )}
          <div className="form-grid">
            <Field label="Nom du rôle" required>
              <input
                className="input"
                value={roleForm.name}
                onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })}
                placeholder="Ex. Responsable bénévoles"
                required
                minLength={2}
                maxLength={80}
              />
            </Field>
            <Field label="Description">
              <input
                className="input"
                value={roleForm.description}
                onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })}
                placeholder="À quoi sert ce rôle ?"
                maxLength={500}
              />
            </Field>
          </div>

          <div className="form-section">
            <div className="row-between mb-12">
              <div className="form-section-title" style={{ marginBottom: 0 }}>
                Permissions ({editingAdminRole ? groups.flatMap((g) => g.permissions).length : roleForm.permissions.length})
              </div>
              {!editingAdminRole && (
                <div className="row-wrap">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setRoleForm((prev) => ({
                        ...prev,
                        permissions: groups.flatMap((g) => g.permissions.map((p) => p.key)),
                      }))
                    }
                  >
                    Tout cocher
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setRoleForm((prev) => ({ ...prev, permissions: [] }))}>
                    Tout décocher
                  </Button>
                </div>
              )}
            </div>
            {editingAdminRole && (
              <div className="adm-info-strip mb-12">
                <ShieldCheck size={17} />
                <p>
                  Les permissions de ce rôle système sont verrouillées : il dispose de toutes les permissions et ne peut pas
                  être supprimé, afin de garantir l’accès d’au moins un administrateur.
                </p>
              </div>
            )}
            {permissionsQuery.isLoading && <LoadingBlock label="Chargement des permissions…" />}
            {permissionsQuery.isError && (
              <div className="form-error-banner">Impossible de charger les permissions : {errorMessage(permissionsQuery.error)}</div>
            )}
            <div className="adm-role-checks">
              {groups.map((group) => (
                <fieldset key={group.label} className="adm-role-fieldset">
                  <legend>{group.label}</legend>
                  <div className="adm-role-check-list">
                    {group.permissions.map((permission) => {
                      const checked = editingAdminRole || roleForm.permissions.includes(permission.key);
                      return (
                        <label
                          key={permission.key}
                          className={`adm-permission-option ${editingAdminRole ? 'adm-permission-locked' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={editingAdminRole}
                            onChange={(e) => toggleRolePermission(permission.key, e.target.checked)}
                          />
                          <span>
                            <span className="strong">{permission.label}</span>
                            <span className="adm-permission-desc">{permission.description}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              ))}
            </div>
          </div>
        </form>
      </Modal>

      {/* ------------------------------ Modale suppression rôle ------------------------------ */}
      <Modal
        open={!!roleToDelete}
        onClose={() => !deletingRole && setRoleToDelete(null)}
        title={roleToDelete ? `Supprimer le rôle « ${roleToDelete.name} »` : 'Supprimer le rôle'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRoleToDelete(null)} disabled={deletingRole}>
              Annuler
            </Button>
            <Button variant="danger" loading={deletingRole} onClick={confirmDeleteRole} icon={<Trash2 size={16} />}>
              Supprimer le rôle
            </Button>
          </>
        }
      >
        {deleteError && (
          <div className="form-error-banner" role="alert">
            {deleteError}
          </div>
        )}
        {roleToDelete && (
          <div className="stack-sm">
            {roleToDelete.memberCount > 0 ? (
              <>
                <p>
                  Ce rôle est attribué à <strong>{roleToDelete.memberCount} membre{roleToDelete.memberCount > 1 ? 's' : ''}</strong>.
                  Choisissez le rôle qui leur sera attribué en remplacement avant la suppression.
                </p>
                <Field label="Rôle de remplacement" required>
                  <select
                    className="select"
                    value={replacementId}
                    onChange={(e) => setReplacementId(e.target.value)}
                    disabled={!replacementRoles.length}
                  >
                    <option value="">{replacementRoles.length ? 'Choisir un rôle de remplacement…' : 'Aucun rôle disponible'}</option>
                    {replacementRoles.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name} ({role.memberCount} membre{role.memberCount > 1 ? 's' : ''})
                      </option>
                    ))}
                  </select>
                </Field>
                <p className="muted small">
                  Les membres concernés recevront ce rôle de remplacement. Leurs autres rôles sont conservés. La suppression est
                  refusée si elle retire le dernier administrateur actif.
                </p>
              </>
            ) : (
              <>
                <p>
                  Ce rôle n’est attribué à aucun membre. Vous pouvez le supprimer définitivement.
                </p>
                {roleToDelete.systemKey && (
                  <p className="muted small">
                    Ce rôle système prédéfini peut être recréé plus tard avec les mêmes permissions si nécessaire.
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
