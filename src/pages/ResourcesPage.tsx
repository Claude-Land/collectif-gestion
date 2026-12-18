import {
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Armchair,
  Boxes,
  Building2,
  CalendarClock,
  CalendarPlus,
  Download,
  FileText,
  Info,
  Laptop,
  Layers,
  Lightbulb,
  Mail,
  MapPin,
  Package,
  PackageCheck,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Truck,
  Upload,
  User,
  Volume2,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  DOCUMENT_CATEGORIES,
  RESERVATION_STATUSES,
  RESOURCE_CATEGORIES,
  RESOURCE_CONDITIONS,
  RESOURCE_STATUSES,
  labelFor,
} from '../../shared/permissions';
import { apiDelete, apiGet, apiPatch, apiPost, apiUpload, errorMessage, fieldError } from '../lib/api';
import {
  centsToInput,
  fileSize,
  formatCents,
  formatDate,
  formatDateTime,
  formatDateOnly,
  inputToCents,
  pluralize,
  relativeTime,
  truncate,
} from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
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
import { ReservationModal } from '../components/ReservationModal';
import '../styles-resources.css';

// ============================================================
// Types
// ============================================================

type Resource = {
  id: number;
  name: string;
  category: string;
  description: string;
  quantityTotal: number;
  condition: string;
  status: string;
  serialNumber: string | null;
  purchaseDate: string | null;
  purchaseValueCents: number | null;
  storageLocation: string | null;
  availableNow: number;
  usedNow: number;
  activeReservations: number;
  createdAt: string;
  updatedAt: string;
};

type Reservation = {
  id: number;
  resourceId: number;
  resourceName: string;
  resourceCategory: string;
  quantity: number;
  eventId: number | null;
  eventName: string | null;
  reservedById: number | null;
  reservedByName: string | null;
  startAt: string;
  endAt: string;
  status: string;
  notes: string;
  checkedOutAt: string | null;
  returnedAt: string | null;
  createdAt: string;
  updatedAt: string;
  isOverdue: boolean;
};

type Venue = {
  id: number;
  name: string;
  address: string;
  capacity: number | null;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  notes: string;
};

type Provider = {
  id: number;
  name: string;
  service: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  address: string;
  notes: string;
};

type ContactPerson = {
  id: number;
  name: string;
  organization: string;
  roleTitle: string;
  email: string | null;
  phone: string | null;
  address: string;
  notes: string;
};

type LibraryDoc = {
  id: number;
  title: string;
  description: string;
  category: string;
  createdAt: string;
  updatedAt: string;
  file: { id: number; originalName: string; mimeType: string; size: number; url: string };
  uploadedBy: { id: number; firstName: string; lastName: string } | null;
};

// ============================================================
// Constantes & petits composants partagés
// ============================================================

const TAB_KEYS = ['materiel', 'reservations', 'lieux', 'prestataires', 'contacts', 'documents'] as const;
type TabKey = (typeof TAB_KEYS)[number];

const TABS: { key: TabKey; label: string }[] = [
  { key: 'materiel', label: 'Matériel' },
  { key: 'reservations', label: 'Réservations' },
  { key: 'lieux', label: 'Lieux' },
  { key: 'prestataires', label: 'Prestataires' },
  { key: 'contacts', label: 'Contacts' },
  { key: 'documents', label: 'Documents' },
];

const RESOURCE_ICONS: Record<string, ReactNode> = {
  sound: <Volume2 size={18} />,
  lighting: <Lightbulb size={18} />,
  furniture: <Armchair size={18} />,
  computer: <Laptop size={18} />,
  vehicle: <Truck size={18} />,
  staging: <Layers size={18} />,
  other: <Package size={18} />,
};

const RESOURCE_STATUS_TONE: Record<string, 'green' | 'amber' | 'neutral'> = {
  active: 'green',
  maintenance: 'amber',
  retired: 'neutral',
};

const RESERVATION_TONE: Record<string, 'blue' | 'amber' | 'green' | 'neutral'> = {
  reserved: 'blue',
  checked_out: 'amber',
  returned: 'green',
  cancelled: 'neutral',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="search-box">
      <Search size={16} />
      <input
        className="input"
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
    </div>
  );
}

function telHref(phone: string): string {
  return `tel:${phone.replace(/[^+\d]/g, '')}`;
}

type ConfirmOptions = {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  onConfirm: () => Promise<void>;
};

function useConfirmDialog(onError: (message: string) => void) {
  const [state, setState] = useState<ConfirmOptions | null>(null);
  const [busy, setBusy] = useState(false);

  const ask = (options: ConfirmOptions) => setState(options);
  const close = () => {
    if (!busy) setState(null);
  };
  const confirm = async () => {
    if (!state || busy) return;
    setBusy(true);
    try {
      await state.onConfirm();
      setState(null);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const element = (
    <Modal
      open={!!state}
      onClose={close}
      title={state?.title ?? ''}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>
            Annuler
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void confirm()}>
            {state?.confirmLabel ?? 'Supprimer'}
          </Button>
        </>
      }
    >
      <div className="res-confirm-text">{state?.message}</div>
    </Modal>
  );

  return { ask, element };
}

// ============================================================
// Page principale
// ============================================================

export default function ResourcesPage() {
  const { can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab') ?? '';
  const activeTab: TabKey = (TAB_KEYS as readonly string[]).includes(rawTab) ? (rawTab as TabKey) : 'materiel';

  const changeTab = (key: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', key);
    setSearchParams(next, { replace: true });
  };

  if (!can('resources.view')) {
    return (
      <div className="page">
        <Card>
          <EmptyState
            title="Accès restreint"
            description="Votre rôle ne permet pas de consulter les ressources du collectif."
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="page res-page">
      <PageHeader
        title="Ressources"
        subtitle="Inventaire du matériel, réservations, lieux, prestataires, annuaire des contacts et documents partagés."
      />
      <Tabs tabs={TABS} active={activeTab} onChange={changeTab} />
      {activeTab === 'materiel' && <MaterialTab />}
      {activeTab === 'reservations' && <ReservationsTab />}
      {activeTab === 'lieux' && <VenuesTab />}
      {activeTab === 'prestataires' && <ProvidersTab />}
      {activeTab === 'contacts' && <ContactsTab />}
      {activeTab === 'documents' && <DocumentsTab />}
    </div>
  );
}

// ============================================================
// Onglet Matériel
// ============================================================

const EMPTY_RESOURCE_FORM = {
  name: '',
  category: 'sound',
  description: '',
  quantityTotal: '1',
  condition: 'good',
  status: 'active',
  serialNumber: '',
  purchaseDate: '',
  purchaseValue: '',
  storageLocation: '',
};

function MaterialTab() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const canManage = can('resources.manage');
  const canReserve = can('resources.reserve') || canManage;

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Resource | null>(null);
  const [reserveModal, setReserveModal] = useState<{ open: boolean; resourceId: number | null }>({
    open: false,
    resourceId: null,
  });
  const confirm = useConfirmDialog(toast.error);

  const resourcesQuery = useQuery({
    queryKey: ['resources'],
    queryFn: () => apiGet<{ resources: Resource[] }>('/api/resources'),
  });

  const allResources = resourcesQuery.data?.resources ?? [];
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return allResources.filter((r) => {
      if (category && r.category !== category) return false;
      if (status && r.status !== status) return false;
      if (!term) return true;
      return [r.name, r.description, r.serialNumber ?? '', r.storageLocation ?? '', labelFor(RESOURCE_CATEGORIES, r.category)]
        .join(' ')
        .toLowerCase()
        .includes(term);
    });
  }, [allResources, search, category, status]);

  const stats = useMemo(
    () => ({
      references: allResources.length,
      activeReferences: allResources.filter((r) => r.status === 'active').length,
      availableUnits: allResources.reduce((sum, r) => sum + (r.status === 'active' ? r.availableNow : 0), 0),
      activeReservations: allResources.reduce((sum, r) => sum + r.activeReservations, 0),
    }),
    [allResources],
  );

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const openEdit = (resource: Resource) => {
    setEditing(resource);
    setFormOpen(true);
  };

  const askDelete = (resource: Resource) => {
    const activeNote =
      resource.activeReservations > 0
        ? ` Ce matériel possède ${pluralize(resource.activeReservations, 'réservation active', 'réservations actives')} : la suppression sera refusée tant qu’elles ne sont pas annulées ou retournées.`
        : '';
    confirm.ask({
      title: 'Supprimer ce matériel ?',
      message: (
        <>
          <p>
            Supprimer définitivement <strong>« {resource.name} »</strong> de l’inventaire ? Cette action est irréversible.
          </p>
          {activeNote && <p className="res-confirm-warn">{activeNote.trim()}</p>}
        </>
      ),
      confirmLabel: 'Supprimer le matériel',
      onConfirm: async () => {
        await apiDelete(`/api/resources/${resource.id}`);
        toast.success('Matériel supprimé de l’inventaire.');
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: ['resources'] }),
          queryClient.invalidateQueries({ queryKey: ['reservations'] }),
          queryClient.invalidateQueries({ queryKey: ['resource-availability'] }),
          queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        ]);
      },
    });
  };

  return (
    <>
      <div className="res-kpis">
        <div className="res-kpi">
          <span className="res-kpi-label">Références</span>
          <strong>{stats.references}</strong>
          <span className="res-kpi-sub">{stats.activeReferences} en service</span>
        </div>
        <div className="res-kpi">
          <span className="res-kpi-label">Unités disponibles maintenant</span>
          <strong>{stats.availableUnits}</strong>
          <span className="res-kpi-sub">hors maintenance et sorties en cours</span>
        </div>
        <div className="res-kpi">
          <span className="res-kpi-label">Réservations actives</span>
          <strong>{stats.activeReservations}</strong>
          <span className="res-kpi-sub">réservées ou sorties</span>
        </div>
      </div>

      <div className="toolbar">
        <SearchBox value={search} onChange={setSearch} placeholder="Rechercher un matériel, un n° de série, un emplacement…" />
        <select className="select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filtrer par catégorie">
          <option value="">Toutes les catégories</option>
          {RESOURCE_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filtrer par statut">
          <option value="">Tous les statuts</option>
          {RESOURCE_STATUSES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        {canManage && (
          <Button className="res-push" icon={<Plus size={16} />} onClick={openCreate}>
            Ajouter du matériel
          </Button>
        )}
      </div>

      <Card>
        {resourcesQuery.isLoading ? (
          <LoadingBlock label="Chargement de l’inventaire…" />
        ) : resourcesQuery.isError ? (
          <ErrorState message={errorMessage(resourcesQuery.error)} onRetry={() => void resourcesQuery.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Boxes size={22} />}
            title={allResources.length === 0 ? 'Aucun matériel dans l’inventaire' : 'Aucun matériel ne correspond aux filtres'}
            description={
              allResources.length === 0
                ? 'Ajoutez les équipements du collectif pour suivre leur disponibilité, leur état et leurs réservations.'
                : 'Modifiez votre recherche ou réinitialisez les filtres.'
            }
            action={
              allResources.length === 0 ? (
                canManage ? (
                  <Button icon={<Plus size={16} />} onClick={openCreate}>
                    Ajouter du matériel
                  </Button>
                ) : undefined
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setCategory('');
                    setStatus('');
                  }}
                >
                  Réinitialiser les filtres
                </Button>
              )
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table res-table">
              <thead>
                <tr>
                  <th>Matériel</th>
                  <th>Catégorie</th>
                  <th>Quantité</th>
                  <th>État</th>
                  <th>Statut</th>
                  <th>Valeur d’achat</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div className="res-cell-main">
                        <span className={`res-tile res-tile-${r.category}`}>{RESOURCE_ICONS[r.category] ?? <Package size={18} />}</span>
                        <div className="grow">
                          <strong>{r.name}</strong>
                          {r.description && <span className="res-cell-sub">{truncate(r.description, 80)}</span>}
                          <span className="res-cell-sub res-meta-line">
                            {r.serialNumber && <span>N° {r.serialNumber}</span>}
                            {r.storageLocation && (
                              <span>
                                <MapPin size={12} /> {r.storageLocation}
                              </span>
                            )}
                            {r.purchaseDate && <span>Acheté le {formatDateOnly(r.purchaseDate)}</span>}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <Badge tone="outline">{labelFor(RESOURCE_CATEGORIES, r.category)}</Badge>
                    </td>
                    <td>
                      <div className="res-qty">
                        <strong className={r.availableNow === 0 && r.status === 'active' ? 'res-qty-zero' : ''}>{r.availableNow}</strong>
                        <span>/ {r.quantityTotal}</span>
                      </div>
                      <span className="res-cell-sub">dispo. maintenant</span>
                      {r.activeReservations > 0 && (
                        <span className="res-cell-sub res-block">
                          {pluralize(r.activeReservations, 'réservation active', 'réservations actives')}
                        </span>
                      )}
                    </td>
                    <td>{labelFor(RESOURCE_CONDITIONS, r.condition)}</td>
                    <td>
                      <Badge tone={RESOURCE_STATUS_TONE[r.status] ?? 'neutral'} dot>
                        {labelFor(RESOURCE_STATUSES, r.status)}
                      </Badge>
                    </td>
                    <td className="nowrap">{r.purchaseValueCents != null ? formatCents(r.purchaseValueCents) : <span className="muted">—</span>}</td>
                    <td>
                      <div className="res-actions res-actions-end">
                        {canReserve && r.status === 'active' && (
                          <Button
                            size="sm"
                            variant="subtle"
                            icon={<CalendarPlus size={14} />}
                            onClick={() => setReserveModal({ open: true, resourceId: r.id })}
                          >
                            Réserver
                          </Button>
                        )}
                        {canManage && (
                          <>
                            <IconButton label={`Modifier ${r.name}`} onClick={() => openEdit(r)}>
                              <Pencil size={16} />
                            </IconButton>
                            <IconButton label={`Supprimer ${r.name}`} className="danger" onClick={() => askDelete(r)}>
                              <Trash2 size={16} />
                            </IconButton>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {canManage && formOpen && (
        <ResourceFormModal
          resource={editing}
          onClose={() => {
            setFormOpen(false);
            setEditing(null);
          }}
        />
      )}

      {canReserve && reserveModal.open && (
        <ReservationModal
          open
          resourceId={reserveModal.resourceId}
          onClose={() => setReserveModal({ open: false, resourceId: null })}
        />
      )}

      {confirm.element}
    </>
  );
}

function ResourceFormModal({ resource, onClose }: { resource: Resource | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const formId = useId();
  const isEdit = !!resource;
  const [values, setValues] = useState(() =>
    resource
      ? {
          name: resource.name,
          category: resource.category,
          description: resource.description ?? '',
          quantityTotal: String(resource.quantityTotal),
          condition: resource.condition,
          status: resource.status,
          serialNumber: resource.serialNumber ?? '',
          purchaseDate: resource.purchaseDate ?? '',
          purchaseValue: resource.purchaseValueCents != null ? centsToInput(resource.purchaseValueCents) : '',
          storageLocation: resource.storageLocation ?? '',
        }
      : { ...EMPTY_RESOURCE_FORM },
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (key: keyof typeof EMPTY_RESOURCE_FORM, value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev));
  };

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const errors: Record<string, string> = {};
    if (values.name.trim().length < 2) errors.name = 'Le nom doit contenir au moins 2 caractères.';
    const qty = Number(values.quantityTotal);
    if (!values.quantityTotal.trim() || !Number.isInteger(qty) || qty < 1) {
      errors.quantityTotal = 'Indiquez une quantité entière supérieure ou égale à 1.';
    }
    const rawValue = values.purchaseValue.trim().replace(',', '.');
    let purchaseValueCents: number | null = null;
    if (rawValue !== '') {
      const num = Number(rawValue);
      if (!Number.isFinite(num) || num < 0) errors.purchaseValue = 'Valeur d’achat invalide.';
      else purchaseValueCents = inputToCents(rawValue);
    }
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      setError(null);
      return;
    }
    const payload = {
      name: values.name.trim(),
      category: values.category,
      description: values.description.trim(),
      quantityTotal: qty,
      condition: values.condition,
      status: values.status,
      serialNumber: values.serialNumber.trim() || null,
      purchaseDate: values.purchaseDate || null,
      purchaseValueCents,
      storageLocation: values.storageLocation.trim() || null,
    };
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      if (isEdit && resource) await apiPatch(`/api/resources/${resource.id}`, payload);
      else await apiPost('/api/resources', payload);
      toast.success(isEdit ? 'Matériel mis à jour.' : 'Matériel ajouté à l’inventaire.');
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['resources'] }),
        queryClient.invalidateQueries({ queryKey: ['reservations'] }),
        queryClient.invalidateQueries({ queryKey: ['resource-availability'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
      onClose();
    } catch (err) {
      const next: Record<string, string> = {};
      for (const key of Object.keys(EMPTY_RESOURCE_FORM)) {
        const message = fieldError(err, key);
        if (message) next[key] = message;
      }
      setFieldErrors(next);
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      title={isEdit ? 'Modifier le matériel' : 'Ajouter du matériel'}
      subtitle={isEdit ? resource?.name : 'Renseignez les informations de l’équipement pour l’inventaire.'}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Annuler
          </Button>
          <Button type="submit" form={formId} loading={saving} icon={<Package size={16} />}>
            {isEdit ? 'Enregistrer les modifications' : 'Ajouter à l’inventaire'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            {error}
          </div>
        )}
        <div className="form-grid">
          <Field label="Nom du matériel" required full error={fieldErrors.name}>
            <input
              className="input"
              value={values.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Ex. Enceintes actives QSC K12"
              autoFocus
              disabled={saving}
            />
          </Field>

          <Field label="Catégorie" required error={fieldErrors.category}>
            <select className="select" value={values.category} onChange={(e) => set('category', e.target.value)} disabled={saving}>
              {RESOURCE_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Quantité totale" required error={fieldErrors.quantityTotal} hint="Nombre d’unités identiques dans l’inventaire.">
            <input
              className="input"
              type="number"
              min={1}
              step={1}
              value={values.quantityTotal}
              onChange={(e) => set('quantityTotal', e.target.value)}
              disabled={saving}
            />
          </Field>

          <Field label="État" error={fieldErrors.condition}>
            <select className="select" value={values.condition} onChange={(e) => set('condition', e.target.value)} disabled={saving}>
              {RESOURCE_CONDITIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Statut" error={fieldErrors.status} hint="Seul un matériel « En service » peut être réservé.">
            <select className="select" value={values.status} onChange={(e) => set('status', e.target.value)} disabled={saving}>
              {RESOURCE_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Description" full error={fieldErrors.description}>
            <textarea
              className="textarea"
              rows={2}
              value={values.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="Caractéristiques, accessoires fournis, précautions d’usage…"
              disabled={saving}
            />
          </Field>

          <Field label="Numéro de série" error={fieldErrors.serialNumber}>
            <input
              className="input"
              value={values.serialNumber}
              onChange={(e) => set('serialNumber', e.target.value)}
              placeholder="Ex. QSC-K12-2024"
              disabled={saving}
            />
          </Field>

          <Field label="Emplacement de stockage" error={fieldErrors.storageLocation}>
            <input
              className="input"
              value={values.storageLocation}
              onChange={(e) => set('storageLocation', e.target.value)}
              placeholder="Ex. Local A — étagère 2"
              disabled={saving}
            />
          </Field>

          <Field label="Date d’achat" error={fieldErrors.purchaseDate}>
            <input
              className="input"
              type="date"
              value={values.purchaseDate}
              onChange={(e) => set('purchaseDate', e.target.value)}
              disabled={saving}
            />
          </Field>

          <Field label="Valeur d’achat (€)" error={fieldErrors.purchaseValue} hint="Montant en euros, facultatif.">
            <input
              className="input"
              type="number"
              min={0}
              step="0.01"
              value={values.purchaseValue}
              onChange={(e) => set('purchaseValue', e.target.value)}
              placeholder="0,00"
              disabled={saving}
            />
          </Field>
        </div>
        {isEdit && (
          <p className="res-modal-note">
            <Info size={15} /> La quantité ne peut pas être réduite en dessous des unités actuellement réservées ou sorties.
          </p>
        )}
      </form>
    </Modal>
  );
}

// ============================================================
// Onglet Réservations
// ============================================================

function ReservationsTab() {
  const { can, user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [modalState, setModalState] = useState<{ reservation: Reservation | null } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const confirm = useConfirmDialog(toast.error);

  const reservationsQuery = useQuery({
    queryKey: ['reservations'],
    queryFn: () => apiGet<{ reservations: Reservation[]; canManageAny: boolean }>('/api/reservations'),
  });

  const manageAny = reservationsQuery.data?.canManageAny ?? can('resources.manage');
  const canReserve = can('resources.reserve') || manageAny;
  const all = reservationsQuery.data?.reservations ?? [];

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return all.filter((r) => {
      if (statusFilter && r.status !== statusFilter) return false;
      if (!term) return true;
      return [
        r.resourceName,
        r.eventName ?? 'usage interne',
        r.reservedByName ?? '',
        r.notes,
        labelFor(RESOURCE_CATEGORIES, r.resourceCategory),
        labelFor(RESERVATION_STATUSES, r.status),
      ]
        .join(' ')
        .toLowerCase()
        .includes(term);
    });
  }, [all, search, statusFilter]);

  const canActOn = (r: Reservation) => canReserve && (manageAny || r.reservedById === user?.id);

  const invalidateAfterAction = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['reservations'] }),
      queryClient.invalidateQueries({ queryKey: ['resources'] }),
      queryClient.invalidateQueries({ queryKey: ['resource-availability'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['event'] }),
    ]);

  async function runTransition(r: Reservation, action: 'checkout' | 'return') {
    setBusyAction(`${r.id}:${action}`);
    try {
      await apiPost(`/api/reservations/${r.id}/${action}`);
      toast.success(action === 'checkout' ? 'Sortie de matériel enregistrée.' : 'Retour de matériel enregistré.');
      await invalidateAfterAction();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyAction(null);
    }
  }

  const askCancel = (r: Reservation) => {
    confirm.ask({
      title: 'Annuler cette réservation ?',
      message: (
        <p>
          Annuler la réservation de <strong>{r.quantity} × {r.resourceName}</strong>
          {r.eventName ? ` pour « ${r.eventName} »` : ''} ? Les unités redeviendront disponibles sur la période.
        </p>
      ),
      confirmLabel: 'Annuler la réservation',
      onConfirm: async () => {
        await apiPost(`/api/reservations/${r.id}/cancel`);
        toast.success('Réservation annulée.');
        await invalidateAfterAction();
      },
    });
  };

  return (
    <>
      <div className="toolbar">
        <SearchBox value={search} onChange={setSearch} placeholder="Rechercher un matériel, un événement, un demandeur…" />
        <select
          className="select"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filtrer par statut de réservation"
        >
          <option value="">Tous les statuts</option>
          {RESERVATION_STATUSES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        {canReserve && (
          <Button className="res-push" icon={<CalendarPlus size={16} />} onClick={() => setModalState({ reservation: null })}>
            Nouvelle réservation
          </Button>
        )}
      </div>

      <Card>
        {reservationsQuery.isLoading ? (
          <LoadingBlock label="Chargement des réservations…" />
        ) : reservationsQuery.isError ? (
          <ErrorState message={errorMessage(reservationsQuery.error)} onRetry={() => void reservationsQuery.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<CalendarClock size={22} />}
            title={all.length === 0 ? 'Aucune réservation pour le moment' : 'Aucune réservation ne correspond aux filtres'}
            description={
              all.length === 0
                ? 'Réservez du matériel pour un événement ou pour un usage interne. La disponibilité est contrôlée automatiquement.'
                : 'Modifiez votre recherche ou réinitialisez le filtre de statut.'
            }
            action={
              all.length === 0 ? (
                canReserve ? (
                  <Button icon={<CalendarPlus size={16} />} onClick={() => setModalState({ reservation: null })}>
                    Nouvelle réservation
                  </Button>
                ) : undefined
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('');
                  }}
                >
                  Réinitialiser les filtres
                </Button>
              )
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table res-table res-table-reservations">
              <thead>
                <tr>
                  <th>Matériel</th>
                  <th>Qté</th>
                  <th>Événement</th>
                  <th>Période</th>
                  <th>Statut</th>
                  <th>Demandeur</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => {
                  const act = canActOn(r);
                  const canEdit = act && r.status === 'reserved';
                  return (
                    <tr key={r.id}>
                      <td>
                        <div className="res-cell-main">
                          <span className={`res-tile res-tile-${r.resourceCategory}`}>
                            {RESOURCE_ICONS[r.resourceCategory] ?? <Package size={18} />}
                          </span>
                          <div className="grow">
                            <strong>{r.resourceName}</strong>
                            <span className="res-cell-sub">{labelFor(RESOURCE_CATEGORIES, r.resourceCategory)}</span>
                            {r.notes && (
                              <span className="res-cell-sub res-note" title={r.notes}>
                                {truncate(r.notes, 70)}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <strong>{r.quantity}</strong>
                      </td>
                      <td>
                        {r.eventId && r.eventName ? (
                          <Link to={`/evenements/${r.eventId}`} className="res-event-link">
                            {r.eventName}
                          </Link>
                        ) : (
                          <span className="muted">Usage interne</span>
                        )}
                      </td>
                      <td>
                        <div className="res-period">
                          <span>{formatDateTime(r.startAt)}</span>
                          <span className="res-period-sep">→</span>
                          <span>{formatDateTime(r.endAt)}</span>
                        </div>
                        {r.isOverdue && (r.status === 'reserved' || r.status === 'checked_out') && (
                          <Badge tone="red" dot>
                            En retard
                          </Badge>
                        )}
                      </td>
                      <td>
                        <Badge tone={RESERVATION_TONE[r.status] ?? 'neutral'} dot>
                          {labelFor(RESERVATION_STATUSES, r.status)}
                        </Badge>
                        {r.returnedAt && <span className="res-cell-sub res-block">Retourné le {formatDate(r.returnedAt)}</span>}
                      </td>
                      <td>
                        {r.reservedByName ?? <span className="muted">—</span>}
                        {r.createdAt && <span className="res-cell-sub res-block">créée {relativeTime(r.createdAt)}</span>}
                      </td>
                      <td>
                        <div className="res-actions res-actions-end">
                          {canEdit && (
                            <>
                              <IconButton
                                label="Modifier la réservation"
                                disabled={!!busyAction}
                                onClick={() => setModalState({ reservation: r })}
                              >
                                <Pencil size={16} />
                              </IconButton>
                              <Button
                                size="sm"
                                variant="subtle"
                                icon={<PackageCheck size={14} />}
                                loading={busyAction === `${r.id}:checkout`}
                                disabled={!!busyAction}
                                onClick={() => void runTransition(r, 'checkout')}
                              >
                                Sortir
                              </Button>
                              <IconButton
                                label="Annuler la réservation"
                                className="danger"
                                disabled={!!busyAction}
                                onClick={() => askCancel(r)}
                              >
                                <XCircle size={16} />
                              </IconButton>
                            </>
                          )}
                          {act && r.status === 'checked_out' && (
                            <Button
                              size="sm"
                              variant="subtle"
                              icon={<RotateCcw size={14} />}
                              loading={busyAction === `${r.id}:return`}
                              disabled={!!busyAction}
                              onClick={() => void runTransition(r, 'return')}
                            >
                              Retourner
                            </Button>
                          )}
                          {!canEdit && !(act && r.status === 'checked_out') && <span className="muted small">—</span>}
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

      {modalState && (
        <ReservationModal open reservation={modalState.reservation} onClose={() => setModalState(null)} />
      )}

      {confirm.element}
    </>
  );
}

// ============================================================
// Formulaire générique pour les annuaires (lieux, prestataires, contacts)
// ============================================================

type DirectoryFieldDef = {
  key: string;
  label: string;
  type?: 'text' | 'email' | 'tel' | 'number' | 'textarea';
  required?: boolean;
  full?: boolean;
  placeholder?: string;
  hint?: string;
  min?: number;
  step?: string;
  rows?: number;
};

function DirectoryFormModal({
  title,
  subtitle,
  fields,
  initialValues,
  validate,
  buildPayload,
  submit,
  onClose,
  submitLabel = 'Enregistrer',
}: {
  title: string;
  subtitle?: string;
  fields: DirectoryFieldDef[];
  initialValues: Record<string, string>;
  validate: (values: Record<string, string>) => Record<string, string>;
  buildPayload: (values: Record<string, string>) => Record<string, unknown>;
  submit: (payload: Record<string, unknown>) => Promise<void>;
  onClose: () => void;
  submitLabel?: string;
}) {
  const formId = useId();
  const [values, setValues] = useState<Record<string, string>>({ ...initialValues });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (key: string, value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev));
  };

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const errors = validate(values);
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      setError(null);
      return;
    }
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      await submit(buildPayload(values));
      onClose();
    } catch (err) {
      const next: Record<string, string> = {};
      for (const field of fields) {
        const message = fieldError(err, field.key);
        if (message) next[field.key] = message;
      }
      setFieldErrors(next);
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      title={title}
      subtitle={subtitle}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Annuler
          </Button>
          <Button type="submit" form={formId} loading={saving}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            {error}
          </div>
        )}
        <div className="form-grid">
          {fields.map((field) => {
            const full = field.full ?? field.type === 'textarea';
            const value = values[field.key] ?? '';
            const common = {
              id: `${formId}-${field.key}`,
              value,
              placeholder: field.placeholder,
              disabled: saving,
            };
            return (
              <Field key={field.key} label={field.label} required={field.required} error={fieldErrors[field.key]} hint={field.hint} full={full}>
                {field.type === 'textarea' ? (
                  <textarea
                    className="textarea"
                    rows={field.rows ?? 3}
                    {...common}
                    onChange={(e) => set(field.key, e.target.value)}
                  />
                ) : (
                  <input
                    className="input"
                    type={field.type ?? 'text'}
                    min={field.min}
                    step={field.step}
                    {...common}
                    onChange={(e) => set(field.key, e.target.value)}
                  />
                )}
              </Field>
            );
          })}
        </div>
      </form>
    </Modal>
  );
}

function baseDirectoryErrors(values: Record<string, string>): Record<string, string> {
  const errors: Record<string, string> = {};
  if ((values.name ?? '').trim().length < 2) errors.name = 'Le nom doit contenir au moins 2 caractères.';
  const email = (values.email ?? '').trim();
  if (email && !EMAIL_RE.test(email)) errors.email = 'Adresse e-mail invalide.';
  return errors;
}

// ------------------------------ Lieux ------------------------------

const VENUE_FIELDS: DirectoryFieldDef[] = [
  { key: 'name', label: 'Nom du lieu', required: true, full: true, placeholder: 'Ex. Halle aux Grains' },
  { key: 'address', label: 'Adresse', full: true, placeholder: 'N°, rue, code postal, ville' },
  {
    key: 'capacity',
    label: 'Capacité d’accueil',
    type: 'number',
    min: 0,
    step: '1',
    placeholder: 'Nombre de personnes',
    hint: 'Laissez vide si la capacité n’est pas connue.',
  },
  { key: 'contactName', label: 'Contact sur place', placeholder: 'Prénom Nom' },
  { key: 'email', label: 'E-mail', type: 'email', placeholder: 'contact@exemple.fr' },
  { key: 'phone', label: 'Téléphone', type: 'tel', placeholder: '03 20 00 00 00' },
  { key: 'notes', label: 'Notes', type: 'textarea', rows: 3, placeholder: 'Accès livraison, contraintes techniques, remarques…' },
];

function VenuesTab() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const canManage = can('resources.manage');
  const [search, setSearch] = useState('');
  const [formState, setFormState] = useState<{ venue: Venue | null } | null>(null);
  const confirm = useConfirmDialog(toast.error);

  const query = useQuery({
    queryKey: ['venues'],
    queryFn: () => apiGet<{ venues: Venue[] }>('/api/venues'),
  });
  const venues = query.data?.venues ?? [];
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return venues;
    return venues.filter((v) =>
      [v.name, v.address, v.contactName ?? '', v.email ?? '', v.phone ?? '', v.notes].join(' ').toLowerCase().includes(term),
    );
  }, [venues, search]);

  const askDelete = (venue: Venue) => {
    confirm.ask({
      title: 'Supprimer ce lieu ?',
      message: (
        <p>
          Supprimer <strong>« {venue.name} »</strong> de la liste des lieux ? Les événements déjà rattachés à ce lieu ne
          seront pas supprimés, mais perdront leur lieu associé.
        </p>
      ),
      confirmLabel: 'Supprimer le lieu',
      onConfirm: async () => {
        await apiDelete(`/api/venues/${venue.id}`);
        toast.success('Lieu supprimé.');
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: ['venues'] }),
          queryClient.invalidateQueries({ queryKey: ['events'] }),
          queryClient.invalidateQueries({ queryKey: ['event'] }),
        ]);
      },
    });
  };

  return (
    <>
      <div className="toolbar">
        <SearchBox value={search} onChange={setSearch} placeholder="Rechercher un lieu, une adresse, un contact…" />
        {canManage && (
          <Button className="res-push" icon={<Plus size={16} />} onClick={() => setFormState({ venue: null })}>
            Ajouter un lieu
          </Button>
        )}
      </div>

      {query.isLoading ? (
        <Card>
          <LoadingBlock label="Chargement des lieux…" />
        </Card>
      ) : query.isError ? (
        <Card>
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<MapPin size={22} />}
            title={venues.length === 0 ? 'Aucun lieu enregistré' : 'Aucun lieu ne correspond à la recherche'}
            description={
              venues.length === 0
                ? 'Ajoutez les salles et espaces utilisés par le collectif : adresse, capacité, contacts et contraintes.'
                : 'Essayez un autre mot-clé.'
            }
            action={
              venues.length === 0 && canManage ? (
                <Button icon={<Plus size={16} />} onClick={() => setFormState({ venue: null })}>
                  Ajouter un lieu
                </Button>
              ) : venues.length > 0 ? (
                <Button variant="secondary" size="sm" onClick={() => setSearch('')}>
                  Effacer la recherche
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="res-card-grid">
          {filtered.map((v) => (
            <article className="card res-entity-card" key={v.id}>
              <div className="res-entity-head">
                <span className="res-tile res-tile-venue">
                  <MapPin size={18} />
                </span>
                <div className="grow">
                  <h3>{v.name}</h3>
                  {v.capacity != null && (
                    <span className="res-cell-sub">
                      <User size={12} /> Capacité : {v.capacity.toLocaleString('fr-FR')} personne{v.capacity > 1 ? 's' : ''}
                    </span>
                  )}
                </div>
                {canManage && (
                  <div className="res-entity-actions">
                    <IconButton label={`Modifier ${v.name}`} onClick={() => setFormState({ venue: v })}>
                      <Pencil size={16} />
                    </IconButton>
                    <IconButton label={`Supprimer ${v.name}`} className="danger" onClick={() => askDelete(v)}>
                      <Trash2 size={16} />
                    </IconButton>
                  </div>
                )}
              </div>
              <div className="res-entity-meta">
                {v.address && (
                  <div>
                    <MapPin size={14} />
                    <span>{v.address}</span>
                  </div>
                )}
                {v.contactName && (
                  <div>
                    <User size={14} />
                    <span>{v.contactName}</span>
                  </div>
                )}
                {v.email && (
                  <div>
                    <Mail size={14} />
                    <a href={`mailto:${v.email}`}>{v.email}</a>
                  </div>
                )}
                {v.phone && (
                  <div>
                    <Phone size={14} />
                    <a href={telHref(v.phone)}>{v.phone}</a>
                  </div>
                )}
                {!v.address && !v.contactName && !v.email && !v.phone && (
                  <span className="muted small">Aucune coordonnée renseignée.</span>
                )}
              </div>
              {v.notes && <p className="res-entity-notes">{v.notes}</p>}
            </article>
          ))}
        </div>
      )}

      {formState && (
        <DirectoryFormModal
          title={formState.venue ? 'Modifier le lieu' : 'Ajouter un lieu'}
          subtitle={formState.venue ? formState.venue.name : 'Salle, théâtre, parc ou espace partenaire.'}
          fields={VENUE_FIELDS}
          initialValues={{
            name: formState.venue?.name ?? '',
            address: formState.venue?.address ?? '',
            capacity: formState.venue?.capacity != null ? String(formState.venue.capacity) : '',
            contactName: formState.venue?.contactName ?? '',
            email: formState.venue?.email ?? '',
            phone: formState.venue?.phone ?? '',
            notes: formState.venue?.notes ?? '',
          }}
          validate={(values) => {
            const errors = baseDirectoryErrors(values);
            const capacity = (values.capacity ?? '').trim();
            if (capacity !== '' && (!Number.isInteger(Number(capacity)) || Number(capacity) < 0)) {
              errors.capacity = 'Capacité invalide : indiquez un entier positif ou nul.';
            }
            return errors;
          }}
          buildPayload={(values) => ({
            name: values.name.trim(),
            address: (values.address ?? '').trim(),
            capacity: (values.capacity ?? '').trim() === '' ? null : Number(values.capacity),
            contactName: (values.contactName ?? '').trim() || null,
            email: (values.email ?? '').trim() || null,
            phone: (values.phone ?? '').trim() || null,
            notes: (values.notes ?? '').trim(),
          })}
          submit={async (payload) => {
            if (formState.venue) await apiPatch(`/api/venues/${formState.venue.id}`, payload);
            else await apiPost('/api/venues', payload);
            toast.success(formState.venue ? 'Lieu mis à jour.' : 'Lieu ajouté.');
            void Promise.all([
              queryClient.invalidateQueries({ queryKey: ['venues'] }),
              queryClient.invalidateQueries({ queryKey: ['events'] }),
              queryClient.invalidateQueries({ queryKey: ['event'] }),
            ]);
          }}
          onClose={() => setFormState(null)}
          submitLabel={formState.venue ? 'Enregistrer les modifications' : 'Ajouter le lieu'}
        />
      )}

      {confirm.element}
    </>
  );
}

// ------------------------------ Prestataires ------------------------------

const PROVIDER_FIELDS: DirectoryFieldDef[] = [
  { key: 'name', label: 'Nom du prestataire', required: true, full: true, placeholder: 'Ex. Sonorama' },
  { key: 'service', label: 'Service proposé', placeholder: 'Ex. Son & lumière, traiteur, sécurité…' },
  { key: 'contactName', label: 'Contact principal', placeholder: 'Prénom Nom' },
  { key: 'email', label: 'E-mail', type: 'email', placeholder: 'contact@prestataire.fr' },
  { key: 'phone', label: 'Téléphone', type: 'tel', placeholder: '03 20 00 00 00' },
  { key: 'address', label: 'Adresse', full: true, placeholder: 'N°, rue, code postal, ville' },
  { key: 'notes', label: 'Notes', type: 'textarea', rows: 3, placeholder: 'Conditions, délais, tarifs négociés, remarques…' },
];

function ProvidersTab() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const canManage = can('resources.manage');
  const [search, setSearch] = useState('');
  const [formState, setFormState] = useState<{ provider: Provider | null } | null>(null);
  const confirm = useConfirmDialog(toast.error);

  const query = useQuery({
    queryKey: ['providers'],
    queryFn: () => apiGet<{ providers: Provider[] }>('/api/providers'),
  });
  const providers = query.data?.providers ?? [];
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return providers;
    return providers.filter((p) =>
      [p.name, p.service, p.contactName ?? '', p.email ?? '', p.phone ?? '', p.address, p.notes]
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  }, [providers, search]);

  const askDelete = (provider: Provider) => {
    confirm.ask({
      title: 'Supprimer ce prestataire ?',
      message: (
        <p>
          Supprimer définitivement <strong>« {provider.name} »</strong> de la liste des prestataires ?
        </p>
      ),
      confirmLabel: 'Supprimer le prestataire',
      onConfirm: async () => {
        await apiDelete(`/api/providers/${provider.id}`);
        toast.success('Prestataire supprimé.');
        void queryClient.invalidateQueries({ queryKey: ['providers'] });
      },
    });
  };

  return (
    <>
      <div className="toolbar">
        <SearchBox value={search} onChange={setSearch} placeholder="Rechercher un prestataire, un service, un contact…" />
        {canManage && (
          <Button className="res-push" icon={<Plus size={16} />} onClick={() => setFormState({ provider: null })}>
            Ajouter un prestataire
          </Button>
        )}
      </div>

      {query.isLoading ? (
        <Card>
          <LoadingBlock label="Chargement des prestataires…" />
        </Card>
      ) : query.isError ? (
        <Card>
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Wrench size={22} />}
            title={providers.length === 0 ? 'Aucun prestataire enregistré' : 'Aucun prestataire ne correspond à la recherche'}
            description={
              providers.length === 0
                ? 'Répertoriez les partenaires techniques, traiteurs, assurances et autres prestataires du collectif.'
                : 'Essayez un autre mot-clé.'
            }
            action={
              providers.length === 0 && canManage ? (
                <Button icon={<Plus size={16} />} onClick={() => setFormState({ provider: null })}>
                  Ajouter un prestataire
                </Button>
              ) : providers.length > 0 ? (
                <Button variant="secondary" size="sm" onClick={() => setSearch('')}>
                  Effacer la recherche
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="res-card-grid">
          {filtered.map((p) => (
            <article className="card res-entity-card" key={p.id}>
              <div className="res-entity-head">
                <span className="res-tile res-tile-provider">
                  <Wrench size={18} />
                </span>
                <div className="grow">
                  <h3>{p.name}</h3>
                  {p.service && <span className="res-cell-sub">{p.service}</span>}
                </div>
                {canManage && (
                  <div className="res-entity-actions">
                    <IconButton label={`Modifier ${p.name}`} onClick={() => setFormState({ provider: p })}>
                      <Pencil size={16} />
                    </IconButton>
                    <IconButton label={`Supprimer ${p.name}`} className="danger" onClick={() => askDelete(p)}>
                      <Trash2 size={16} />
                    </IconButton>
                  </div>
                )}
              </div>
              <div className="res-entity-meta">
                {p.contactName && (
                  <div>
                    <User size={14} />
                    <span>{p.contactName}</span>
                  </div>
                )}
                {p.email && (
                  <div>
                    <Mail size={14} />
                    <a href={`mailto:${p.email}`}>{p.email}</a>
                  </div>
                )}
                {p.phone && (
                  <div>
                    <Phone size={14} />
                    <a href={telHref(p.phone)}>{p.phone}</a>
                  </div>
                )}
                {p.address && (
                  <div>
                    <MapPin size={14} />
                    <span>{p.address}</span>
                  </div>
                )}
                {!p.contactName && !p.email && !p.phone && !p.address && (
                  <span className="muted small">Aucune coordonnée renseignée.</span>
                )}
              </div>
              {p.notes && <p className="res-entity-notes">{p.notes}</p>}
            </article>
          ))}
        </div>
      )}

      {formState && (
        <DirectoryFormModal
          title={formState.provider ? 'Modifier le prestataire' : 'Ajouter un prestataire'}
          subtitle={formState.provider ? formState.provider.name : 'Technique, restauration, impression, sécurité…'}
          fields={PROVIDER_FIELDS}
          initialValues={{
            name: formState.provider?.name ?? '',
            service: formState.provider?.service ?? '',
            contactName: formState.provider?.contactName ?? '',
            email: formState.provider?.email ?? '',
            phone: formState.provider?.phone ?? '',
            address: formState.provider?.address ?? '',
            notes: formState.provider?.notes ?? '',
          }}
          validate={baseDirectoryErrors}
          buildPayload={(values) => ({
            name: values.name.trim(),
            service: (values.service ?? '').trim(),
            contactName: (values.contactName ?? '').trim() || null,
            email: (values.email ?? '').trim() || null,
            phone: (values.phone ?? '').trim() || null,
            address: (values.address ?? '').trim(),
            notes: (values.notes ?? '').trim(),
          })}
          submit={async (payload) => {
            if (formState.provider) await apiPatch(`/api/providers/${formState.provider.id}`, payload);
            else await apiPost('/api/providers', payload);
            toast.success(formState.provider ? 'Prestataire mis à jour.' : 'Prestataire ajouté.');
            void queryClient.invalidateQueries({ queryKey: ['providers'] });
          }}
          onClose={() => setFormState(null)}
          submitLabel={formState.provider ? 'Enregistrer les modifications' : 'Ajouter le prestataire'}
        />
      )}

      {confirm.element}
    </>
  );
}

// ------------------------------ Contacts ------------------------------

const CONTACT_FIELDS: DirectoryFieldDef[] = [
  { key: 'name', label: 'Nom du contact', required: true, full: true, placeholder: 'Prénom Nom' },
  { key: 'organization', label: 'Organisation', placeholder: 'Ex. Mairie de quartier, Fondation Horizon…' },
  { key: 'roleTitle', label: 'Fonction', placeholder: 'Ex. Chargée de mécénat' },
  { key: 'email', label: 'E-mail', type: 'email', placeholder: 'contact@organisation.fr' },
  { key: 'phone', label: 'Téléphone', type: 'tel', placeholder: '06 00 00 00 00' },
  { key: 'address', label: 'Adresse', full: true, placeholder: 'N°, rue, code postal, ville' },
  { key: 'notes', label: 'Notes', type: 'textarea', rows: 3, placeholder: 'Contexte de la relation, sujet en cours, remarques…' },
];

function ContactsTab() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const canManage = can('resources.manage');
  const [search, setSearch] = useState('');
  const [formState, setFormState] = useState<{ contact: ContactPerson | null } | null>(null);
  const confirm = useConfirmDialog(toast.error);

  const query = useQuery({
    queryKey: ['contacts'],
    queryFn: () => apiGet<{ contacts: ContactPerson[] }>('/api/contacts'),
  });
  const contacts = query.data?.contacts ?? [];
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return contacts;
    return contacts.filter((c) =>
      [c.name, c.organization, c.roleTitle, c.email ?? '', c.phone ?? '', c.address, c.notes]
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  }, [contacts, search]);

  const askDelete = (contact: ContactPerson) => {
    confirm.ask({
      title: 'Supprimer ce contact ?',
      message: (
        <p>
          Supprimer définitivement <strong>« {contact.name} »</strong>
          {contact.organization ? ` (${contact.organization})` : ''} de l’annuaire ?
        </p>
      ),
      confirmLabel: 'Supprimer le contact',
      onConfirm: async () => {
        await apiDelete(`/api/contacts/${contact.id}`);
        toast.success('Contact supprimé.');
        void queryClient.invalidateQueries({ queryKey: ['contacts'] });
      },
    });
  };

  return (
    <>
      <div className="toolbar">
        <SearchBox value={search} onChange={setSearch} placeholder="Rechercher un contact, une organisation, une fonction…" />
        {canManage && (
          <Button className="res-push" icon={<Plus size={16} />} onClick={() => setFormState({ contact: null })}>
            Ajouter un contact
          </Button>
        )}
      </div>

      {query.isLoading ? (
        <Card>
          <LoadingBlock label="Chargement de l’annuaire…" />
        </Card>
      ) : query.isError ? (
        <Card>
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<User size={22} />}
            title={contacts.length === 0 ? 'Aucun contact dans l’annuaire' : 'Aucun contact ne correspond à la recherche'}
            description={
              contacts.length === 0
                ? 'Centralisez les coordonnées des partenaires, institutions, artistes et intervenants du collectif.'
                : 'Essayez un autre nom, une organisation ou une fonction.'
            }
            action={
              contacts.length === 0 && canManage ? (
                <Button icon={<Plus size={16} />} onClick={() => setFormState({ contact: null })}>
                  Ajouter un contact
                </Button>
              ) : contacts.length > 0 ? (
                <Button variant="secondary" size="sm" onClick={() => setSearch('')}>
                  Effacer la recherche
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="res-card-grid">
          {filtered.map((c) => (
            <article className="card res-entity-card" key={c.id}>
              <div className="res-entity-head">
                <span className="res-tile res-tile-contact">
                  <User size={18} />
                </span>
                <div className="grow">
                  <h3>{c.name}</h3>
                  <span className="res-cell-sub">
                    {[c.roleTitle, c.organization].filter(Boolean).join(' · ') || 'Contact professionnel'}
                  </span>
                </div>
                {canManage && (
                  <div className="res-entity-actions">
                    <IconButton label={`Modifier ${c.name}`} onClick={() => setFormState({ contact: c })}>
                      <Pencil size={16} />
                    </IconButton>
                    <IconButton label={`Supprimer ${c.name}`} className="danger" onClick={() => askDelete(c)}>
                      <Trash2 size={16} />
                    </IconButton>
                  </div>
                )}
              </div>
              <div className="res-entity-meta">
                {c.organization && (
                  <div>
                    <Building2 size={14} />
                    <span>{c.organization}</span>
                  </div>
                )}
                {c.email && (
                  <div>
                    <Mail size={14} />
                    <a href={`mailto:${c.email}`}>{c.email}</a>
                  </div>
                )}
                {c.phone && (
                  <div>
                    <Phone size={14} />
                    <a href={telHref(c.phone)}>{c.phone}</a>
                  </div>
                )}
                {c.address && (
                  <div>
                    <MapPin size={14} />
                    <span>{c.address}</span>
                  </div>
                )}
                {!c.organization && !c.email && !c.phone && !c.address && (
                  <span className="muted small">Aucune coordonnée renseignée.</span>
                )}
              </div>
              {c.notes && <p className="res-entity-notes">{c.notes}</p>}
            </article>
          ))}
        </div>
      )}

      {formState && (
        <DirectoryFormModal
          title={formState.contact ? 'Modifier le contact' : 'Ajouter un contact'}
          subtitle={formState.contact ? formState.contact.name : 'Annuaire des contacts professionnels du collectif.'}
          fields={CONTACT_FIELDS}
          initialValues={{
            name: formState.contact?.name ?? '',
            organization: formState.contact?.organization ?? '',
            roleTitle: formState.contact?.roleTitle ?? '',
            email: formState.contact?.email ?? '',
            phone: formState.contact?.phone ?? '',
            address: formState.contact?.address ?? '',
            notes: formState.contact?.notes ?? '',
          }}
          validate={baseDirectoryErrors}
          buildPayload={(values) => ({
            name: values.name.trim(),
            organization: (values.organization ?? '').trim(),
            roleTitle: (values.roleTitle ?? '').trim(),
            email: (values.email ?? '').trim() || null,
            phone: (values.phone ?? '').trim() || null,
            address: (values.address ?? '').trim(),
            notes: (values.notes ?? '').trim(),
          })}
          submit={async (payload) => {
            if (formState.contact) await apiPatch(`/api/contacts/${formState.contact.id}`, payload);
            else await apiPost('/api/contacts', payload);
            toast.success(formState.contact ? 'Contact mis à jour.' : 'Contact ajouté à l’annuaire.');
            void queryClient.invalidateQueries({ queryKey: ['contacts'] });
          }}
          onClose={() => setFormState(null)}
          submitLabel={formState.contact ? 'Enregistrer les modifications' : 'Ajouter le contact'}
        />
      )}

      {confirm.element}
    </>
  );
}

// ============================================================
// Onglet Documents
// ============================================================

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

function DocumentsTab() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [formState, setFormState] = useState<{ doc: LibraryDoc | null } | null>(null);
  const confirm = useConfirmDialog(toast.error);

  const query = useQuery({
    queryKey: ['library'],
    queryFn: () => apiGet<{ documents: LibraryDoc[]; canManage: boolean }>('/api/library'),
  });
  const canManage = query.data?.canManage ?? can('resources.manage');
  const documents = query.data?.documents ?? [];

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return documents.filter((doc) => {
      if (category && doc.category !== category) return false;
      if (!term) return true;
      return [doc.title, doc.description, doc.file.originalName, labelFor(DOCUMENT_CATEGORIES, doc.category)]
        .join(' ')
        .toLowerCase()
        .includes(term);
    });
  }, [documents, search, category]);

  const askDelete = (doc: LibraryDoc) => {
    confirm.ask({
      title: 'Supprimer ce document ?',
      message: (
        <p>
          Supprimer définitivement <strong>« {doc.title} »</strong> et son fichier ({doc.file.originalName}) ? Cette action
          est irréversible.
        </p>
      ),
      confirmLabel: 'Supprimer le document',
      onConfirm: async () => {
        await apiDelete(`/api/library/${doc.id}`);
        toast.success('Document supprimé.');
        void queryClient.invalidateQueries({ queryKey: ['library'] });
      },
    });
  };

  return (
    <>
      <div className="toolbar">
        <SearchBox value={search} onChange={setSearch} placeholder="Rechercher un document, un fichier, une description…" />
        <select className="select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filtrer par catégorie de document">
          <option value="">Toutes les catégories</option>
          {DOCUMENT_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        {canManage && (
          <Button className="res-push" icon={<Upload size={16} />} onClick={() => setFormState({ doc: null })}>
            Ajouter un document
          </Button>
        )}
      </div>

      <Card>
        {query.isLoading ? (
          <LoadingBlock label="Chargement des documents partagés…" />
        ) : query.isError ? (
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<FileText size={22} />}
            title={documents.length === 0 ? 'Aucun document partagé' : 'Aucun document ne correspond aux filtres'}
            description={
              documents.length === 0
                ? 'Centralisez les contrats, autorisations, plans, chartes et autres documents utiles à toute l’équipe.'
                : 'Modifiez votre recherche ou réinitialisez le filtre de catégorie.'
            }
            action={
              documents.length === 0 ? (
                canManage ? (
                  <Button icon={<Upload size={16} />} onClick={() => setFormState({ doc: null })}>
                    Ajouter un document
                  </Button>
                ) : undefined
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setCategory('');
                  }}
                >
                  Réinitialiser les filtres
                </Button>
              )
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table res-table">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Catégorie</th>
                  <th>Ajouté</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((doc) => (
                  <tr key={doc.id}>
                    <td>
                      <div className="res-cell-main">
                        <span className="res-tile res-tile-doc">
                          <FileText size={18} />
                        </span>
                        <div className="grow">
                          <strong>{doc.title}</strong>
                          {doc.description && <span className="res-cell-sub">{truncate(doc.description, 110)}</span>}
                          <span className="res-cell-sub res-meta-line">
                            <span>{doc.file.originalName}</span>
                            <span>{fileSize(doc.file.size)}</span>
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <Badge tone="outline">{labelFor(DOCUMENT_CATEGORIES, doc.category)}</Badge>
                    </td>
                    <td>
                      <div>{formatDate(doc.createdAt)}</div>
                      <span className="res-cell-sub">
                        {doc.uploadedBy ? `par ${doc.uploadedBy.firstName} ${doc.uploadedBy.lastName}` : '—'}
                      </span>
                    </td>
                    <td>
                      <div className="res-actions res-actions-end">
                        <a className="btn btn-secondary btn-sm" href={doc.file.url} download>
                          <Download size={14} />
                          Télécharger
                        </a>
                        {canManage && (
                          <>
                            <IconButton label={`Modifier ${doc.title}`} onClick={() => setFormState({ doc })}>
                              <Pencil size={16} />
                            </IconButton>
                            <IconButton label={`Supprimer ${doc.title}`} className="danger" onClick={() => askDelete(doc)}>
                              <Trash2 size={16} />
                            </IconButton>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {formState && <LibraryFormModal doc={formState.doc} onClose={() => setFormState(null)} />}
      {confirm.element}
    </>
  );
}

function LibraryFormModal({ doc, onClose }: { doc: LibraryDoc | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const formId = useId();
  const isEdit = !!doc;
  const [title, setTitle] = useState(doc?.title ?? '');
  const [description, setDescription] = useState(doc?.description ?? '');
  const [category, setCategory] = useState(doc?.category ?? 'other');
  const [file, setFile] = useState<File | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const errors: Record<string, string> = {};
    if (title.trim().length < 2) errors.title = 'Le titre doit contenir au moins 2 caractères.';
    if (!isEdit) {
      if (!file) errors.file = 'Sélectionnez un fichier à ajouter.';
      else if (file.size === 0) errors.file = 'Le fichier sélectionné est vide.';
      else if (file.size > MAX_UPLOAD_BYTES) errors.file = 'Fichier trop volumineux (limite : 25 Mo).';
    }
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      setError(null);
      return;
    }
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      if (isEdit && doc) {
        await apiPatch(`/api/library/${doc.id}`, {
          title: title.trim(),
          description: description.trim(),
          category,
        });
        toast.success('Document mis à jour.');
      } else {
        const formData = new FormData();
        formData.append('title', title.trim());
        formData.append('description', description.trim());
        formData.append('category', category);
        if (file) formData.append('file', file);
        await apiUpload('/api/library', formData);
        toast.success('Document ajouté aux fichiers partagés.');
      }
      void queryClient.invalidateQueries({ queryKey: ['library'] });
      onClose();
    } catch (err) {
      const next: Record<string, string> = {};
      for (const key of ['title', 'description', 'category']) {
        const message = fieldError(err, key);
        if (message) next[key] = message;
      }
      setFieldErrors(next);
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      title={isEdit ? 'Modifier le document' : 'Ajouter un document'}
      subtitle={isEdit ? doc?.file.originalName : 'Le fichier sera téléchargeable par tous les membres ayant accès aux ressources.'}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Annuler
          </Button>
          <Button type="submit" form={formId} loading={saving} icon={isEdit ? <Pencil size={16} /> : <Upload size={16} />}>
            {isEdit ? 'Enregistrer les modifications' : 'Téléverser le document'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="form-error-banner" role="alert">
            {error}
          </div>
        )}
        <div className="form-grid">
          <Field label="Titre du document" required full error={fieldErrors.title}>
            <input
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex. Charte de partenariat 2026"
              autoFocus
              disabled={saving}
            />
          </Field>
          <Field label="Catégorie" required error={fieldErrors.category}>
            <select className="select" value={category} onChange={(e) => setCategory(e.target.value)} disabled={saving}>
              {DOCUMENT_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
          {isEdit && doc ? (
            <Field label="Fichier actuel">
              <div className="res-current-file">
                <FileText size={15} />
                <span>{doc.file.originalName}</span>
                <span className="muted">({fileSize(doc.file.size)})</span>
              </div>
            </Field>
          ) : (
            <Field label="Fichier" required error={fieldErrors.file} hint="Tous formats acceptés, 25 Mo maximum.">
              <input
                className="input res-file-input"
                type="file"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setFieldErrors((prev) => ({ ...prev, file: '' }));
                }}
                disabled={saving}
              />
            </Field>
          )}
          <Field label="Description" full error={fieldErrors.description}>
            <textarea
              className="textarea"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="À quoi sert ce document, comment l’utiliser…"
              disabled={saving}
            />
          </Field>
        </div>
        {!isEdit && file && (
          <div className="res-selected-file">
            <FileText size={15} /> {file.name} · {fileSize(file.size)}
          </div>
        )}
      </form>
    </Modal>
  );
}

