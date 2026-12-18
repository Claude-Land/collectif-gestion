export const PERMISSION_GROUPS = [
  {
    label: 'Général',
    permissions: [
      { key: 'dashboard.view', label: 'Accéder au tableau de bord', description: 'Voir le tableau de bord et les annonces.' },
    ],
  },
  {
    label: 'Événements',
    permissions: [
      { key: 'events.view', label: 'Consulter les événements', description: 'Voir les événements autorisés et leur espace de gestion.' },
      { key: 'events.view_all', label: 'Voir tous les événements', description: 'Sans cette permission, le membre ne voit que les événements dont il fait partie.' },
      { key: 'events.create', label: 'Créer un événement', description: 'Créer un nouvel événement.' },
      { key: 'events.edit', label: 'Modifier un événement', description: 'Modifier les informations, les phases, l’équipe et les documents.' },
      { key: 'events.archive', label: 'Archiver un événement', description: 'Archiver ou restaurer un événement.' },
    ],
  },
  {
    label: 'Tâches',
    permissions: [
      { key: 'tasks.view', label: 'Consulter les tâches', description: 'Voir les tâches autorisées.' },
      { key: 'tasks.view_all', label: 'Voir toutes les tâches', description: 'Sans cette permission, le membre ne voit que les tâches qui lui sont assignées.' },
      { key: 'tasks.create', label: 'Créer une tâche', description: 'Créer et attribuer une tâche.' },
      { key: 'tasks.edit', label: 'Modifier une tâche', description: 'Mettre à jour une tâche accessible (ou assignée si la portée est limitée).' },
      { key: 'tasks.delete', label: 'Supprimer une tâche', description: 'Supprimer définitivement une tâche.' },
      { key: 'tasks.manage_statuses', label: 'Gérer les statuts de tâche', description: 'Créer, modifier, réordonner et supprimer les statuts.' },
    ],
  },
  {
    label: 'Membres et rôles',
    permissions: [
      { key: 'members.view', label: 'Consulter les membres', description: 'Voir l’annuaire, les profils et les responsabilités.' },
      { key: 'members.manage', label: 'Gérer les membres', description: 'Créer, modifier, désactiver un membre et attribuer les rôles.' },
      { key: 'roles.view', label: 'Consulter les rôles', description: 'Voir la liste des rôles et leurs permissions.' },
      { key: 'roles.manage', label: 'Gérer les rôles', description: 'Créer, modifier et supprimer les rôles.' },
    ],
  },
  {
    label: 'Communication',
    permissions: [
      { key: 'messages.use', label: 'Utiliser la messagerie', description: 'Échanger en direct ou en groupe avec les membres.' },
      { key: 'announcements.view', label: 'Lire les annonces', description: 'Consulter les annonces du collectif.' },
      { key: 'announcements.manage', label: 'Publier des annonces', description: 'Créer, modifier et supprimer les annonces.' },
    ],
  },
  {
    label: 'Ressources',
    permissions: [
      { key: 'resources.view', label: 'Consulter les ressources', description: 'Voir le matériel, les réservations, les lieux, les prestataires et les documents.' },
      { key: 'resources.reserve', label: 'Réserver du matériel', description: 'Créer et gérer ses réservations de matériel.' },
      { key: 'resources.manage', label: 'Gérer les ressources', description: 'Gérer l’inventaire, les lieux, les prestataires, les contacts et les documents partagés.' },
    ],
  },
  {
    label: 'Finances',
    permissions: [
      { key: 'finance.view', label: 'Consulter les finances', description: 'Voir les budgets, dépenses, recettes et factures des événements accessibles.' },
      { key: 'finance.manage', label: 'Gérer les finances', description: 'Créer et modifier les budgets, dépenses, recettes et factures.' },
    ],
  },
  {
    label: 'Administration',
    permissions: [
      { key: 'audit.view', label: 'Voir tout le journal d’activité', description: 'Consulter l’historique complet des actions du collectif.' },
      { key: 'settings.manage', label: 'Administrer les données', description: 'Sauvegarder et restaurer la base de données.' },
    ],
  },
] as const;

export const PERMISSION_KEYS = PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.key)) as [
  string,
  ...string[],
];

export const ALL_PERMISSIONS = PERMISSION_KEYS as readonly string[];
export type PermissionKey = (typeof PERMISSION_GROUPS)[number]['permissions'][number]['key'];

export const PERMISSION_LABELS: Record<string, string> = Object.fromEntries(
  PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => [p.key, p.label])),
);

export type DefaultRoleDefinition = {
  key: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: string[];
};

const MANAGER_PERMISSIONS = ALL_PERMISSIONS.filter(
  (p) => !['roles.manage', 'members.manage', 'settings.manage'].includes(p),
);

const MEMBER_PERMISSIONS = [
  'dashboard.view',
  'events.view',
  'events.view_all',
  'events.create',
  'events.edit',
  'tasks.view',
  'tasks.view_all',
  'tasks.create',
  'tasks.edit',
  'members.view',
  'roles.view',
  'messages.use',
  'announcements.view',
  'resources.view',
  'resources.reserve',
  'finance.view',
];

const EXTERNAL_PERMISSIONS = [
  'dashboard.view',
  'events.view',
  'tasks.view',
  'tasks.edit',
  'members.view',
  'messages.use',
  'announcements.view',
];

export const DEFAULT_ROLES: DefaultRoleDefinition[] = [
  {
    key: 'admin',
    name: 'Administrateur',
    description: 'Accès complet : membres, rôles, finances, ressources et administration.',
    isSystem: true,
    permissions: [...ALL_PERMISSIONS],
  },
  {
    key: 'manager',
    name: 'Responsable',
    description: 'Pilote les événements, les tâches, les ressources, les finances et la communication.',
    isSystem: true,
    permissions: MANAGER_PERMISSIONS,
  },
  {
    key: 'member',
    name: 'Membre',
    description: 'Participe aux événements, aux tâches et à la vie du collectif.',
    isSystem: true,
    permissions: MEMBER_PERMISSIONS,
  },
  {
    key: 'external',
    name: 'Collaborateur externe',
    description: 'Accède uniquement aux événements et aux tâches qui lui sont confiés.',
    isSystem: true,
    permissions: EXTERNAL_PERMISSIONS,
  },
];

export const EVENT_STATUSES = [
  { value: 'draft', label: 'Brouillon', color: '#64748b' },
  { value: 'planned', label: 'Planifié', color: '#2563eb' },
  { value: 'ongoing', label: 'En cours', color: '#d97706' },
  { value: 'completed', label: 'Terminé', color: '#16a34a' },
  { value: 'cancelled', label: 'Annulé', color: '#dc2626' },
] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number]['value'];

export const TASK_PRIORITIES = [
  { value: 'low', label: 'Basse', color: '#64748b', rank: 1 },
  { value: 'medium', label: 'Normale', color: '#2563eb', rank: 2 },
  { value: 'high', label: 'Haute', color: '#d97706', rank: 3 },
  { value: 'urgent', label: 'Urgente', color: '#dc2626', rank: 4 },
] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number]['value'];

export const RESOURCE_CATEGORIES = [
  { value: 'sound', label: 'Son' },
  { value: 'lighting', label: 'Lumière' },
  { value: 'furniture', label: 'Mobilier' },
  { value: 'computer', label: 'Informatique' },
  { value: 'vehicle', label: 'Véhicule' },
  { value: 'staging', label: 'Scène & structure' },
  { value: 'other', label: 'Autre' },
] as const;

export const RESOURCE_CONDITIONS = [
  { value: 'new', label: 'Neuf' },
  { value: 'good', label: 'Bon état' },
  { value: 'worn', label: 'Usé' },
  { value: 'damaged', label: 'À réparer' },
] as const;

export const RESOURCE_STATUSES = [
  { value: 'active', label: 'En service', color: '#16a34a' },
  { value: 'maintenance', label: 'En maintenance', color: '#d97706' },
  { value: 'retired', label: 'Retiré', color: '#64748b' },
] as const;

export const RESERVATION_STATUSES = [
  { value: 'reserved', label: 'Réservé', color: '#2563eb' },
  { value: 'checked_out', label: 'Sorti', color: '#d97706' },
  { value: 'returned', label: 'Retourné', color: '#16a34a' },
  { value: 'cancelled', label: 'Annulé', color: '#64748b' },
] as const;

export const DOCUMENT_CATEGORIES = [
  { value: 'contract', label: 'Contrat' },
  { value: 'authorization', label: 'Autorisation' },
  { value: 'plan', label: 'Plan' },
  { value: 'invoice', label: 'Facture' },
  { value: 'charter', label: 'Charte' },
  { value: 'other', label: 'Autre' },
] as const;

export const DEFAULT_TASK_STATUSES = [
  { name: 'À faire', color: '#64748b', position: 0, isDone: false },
  { name: 'En cours', color: '#2563eb', position: 1, isDone: false },
  { name: 'En relecture', color: '#d97706', position: 2, isDone: false },
  { name: 'Terminé', color: '#16a34a', position: 3, isDone: true },
];

export const BUDGET_CATEGORY_SUGGESTIONS = [
  'Lieu',
  'Technique',
  'Restauration',
  'Communication',
  'Programmation',
  'Personnel',
  'Transport',
  'Sécurité',
  'Assurance',
  'Administratif',
  'Autre',
];

export const INCOME_CATEGORY_SUGGESTIONS = [
  'Billetterie',
  'Subvention',
  'Sponsoring',
  'Bar & restauration',
  'Partenariat',
  'Autre',
];

export const PAYMENT_METHODS = [
  { value: 'transfer', label: 'Virement' },
  { value: 'card', label: 'Carte bancaire' },
  { value: 'cash', label: 'Espèces' },
  { value: 'check', label: 'Chèque' },
  { value: 'other', label: 'Autre' },
];

export function labelFor<T extends string>(
  list: readonly { value: T; label: string }[],
  value: string | null | undefined,
): string {
  return list.find((item) => item.value === value)?.label ?? value ?? '—';
}
