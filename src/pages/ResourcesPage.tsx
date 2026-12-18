import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Armchair,
  Boxes,
  CalendarClock,
  CalendarPlus,
  Info,
  Laptop,
  Layers,
  Lightbulb,
  MapPin,
  Package,
  PackageCheck,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Truck,
  Volume2,
  XCircle,
} from 'lucide-react';
import { RESERVATION_STATUSES, RESOURCE_CATEGORIES, RESOURCE_CONDITIONS, RESOURCE_STATUSES, labelFor } from '../../shared/permissions';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage, fieldError } from '../lib/api';
import { FileBrowser } from '../components/FileBrowser';
import {
  centsToInput,
  formatDate,
  formatDateTime,
  inputToCents,
  pluralize,
  relativeTime,
  truncate,
} from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Badge, Button, Card, EmptyState, ErrorState, Field, IconButton, LoadingBlock, Modal, PageHeader, Tabs } from '../components/ui';
import { ReservationModal } from '../components/ReservationModal';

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

// ============================================================
// Constantes & petits composants partagés
// ============================================================

const TAB_KEYS = ['documents', 'materiel', 'reservations'] as const;
type TabKey = (typeof TAB_KEYS)[number];

const TABS: { key: TabKey; label: string }[] = [
  { key: 'documents', label: 'Fichiers' },
  { key: 'materiel', label: 'Matériel' },
  { key: 'reservations', label: 'Qui a pris quoi' },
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

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <div className="search-box">
      <Search size={16} />
      <input className="input" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </div>
  );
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
  const activeTab: TabKey = (TAB_KEYS as readonly string[]).includes(rawTab) ? (rawTab as TabKey) : 'documents';

  const changeTab = (key: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', key);
    setSearchParams(next, { replace: true });
  };

  if (!can('resources.view')) {
    return (
      <div className="page">
        <Card>
          <EmptyState title="Accès restreint" />
        </Card>
      </div>
    );
  }

  return (
    <div className="page res-page">
      <PageHeader title="Documents" />
      <Tabs tabs={TABS} active={activeTab} onChange={changeTab} />
      {activeTab === 'materiel' && <MaterialTab />}
      {activeTab === 'reservations' && <ReservationsTab />}
      {activeTab === 'documents' && <FileBrowser />}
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
  const [reserveModal, setReserveModal] = useState<{
    open: boolean;
    resourceId: number | null;
  }>({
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
          queryClient.invalidateQueries({
            queryKey: ['resource-availability'],
          }),
          queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        ]);
      },
    });
  };

  return (
    <>
      <div className="toolbar">
        <SearchBox value={search} onChange={setSearch} placeholder="Chercher du matos" />
        <select className="select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filtrer par catégorie">
          <option value="">Tout le matos</option>
          {RESOURCE_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        {canManage && (
          <Button className="res-push" icon={<Plus size={16} />} onClick={openCreate}>
            Ajouter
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
            title={allResources.length === 0 ? 'Pas encore de matos' : 'Rien trouvé'}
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
          <div className="mat-grid">
            {filtered.map((r) => {
              const out = r.status === 'active' && r.availableNow === 0;
              return (
                <div key={r.id} className={`mat-card ${r.status !== 'active' ? 'mat-off' : ''}`}>
                  <span className={`res-tile res-tile-${r.category}`}>{RESOURCE_ICONS[r.category] ?? <Package size={18} />}</span>
                  <div className="mat-main">
                    <strong>{r.name}</strong>
                    <span className="mat-sub">
                      {r.storageLocation ? (
                        <>
                          <MapPin size={12} /> {r.storageLocation}
                        </>
                      ) : (
                        labelFor(RESOURCE_CATEGORIES, r.category)
                      )}
                    </span>
                  </div>
                  <div className={`mat-avail ${out ? 'mat-avail-out' : ''}`}>
                    {r.status !== 'active' ? (
                      <Badge tone={RESOURCE_STATUS_TONE[r.status] ?? 'neutral'}>{labelFor(RESOURCE_STATUSES, r.status)}</Badge>
                    ) : (
                      <>
                        <b>{r.availableNow}</b>
                        <span>
                          {out ? 'tout est pris' : r.quantityTotal > 1 ? `dispo sur ${r.quantityTotal}` : 'dispo'}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="mat-actions">
                    {canReserve && r.status === 'active' && (
                      <Button size="sm" variant="secondary" icon={<CalendarPlus size={14} />} onClick={() => setReserveModal({ open: true, resourceId: r.id })}>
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
                </div>
              );
            })}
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
        <ReservationModal open resourceId={reserveModal.resourceId} onClose={() => setReserveModal({ open: false, resourceId: null })} />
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
      subtitle={isEdit ? resource?.name : undefined}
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

          <Field label="Quantité totale" required error={fieldErrors.quantityTotal}>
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

          <Field label="Statut" error={fieldErrors.status}>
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
            <input className="input" type="date" value={values.purchaseDate} onChange={(e) => set('purchaseDate', e.target.value)} disabled={saving} />
          </Field>

          <Field label="Valeur d’achat (CHF)" error={fieldErrors.purchaseValue}>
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
  const [modalState, setModalState] = useState<{
    reservation: Reservation | null;
  } | null>(null);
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
          Annuler la réservation de{' '}
          <strong>
            {r.quantity} × {r.resourceName}
          </strong>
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
        <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filtrer par statut de réservation">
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
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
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
                          <span className={`res-tile res-tile-${r.resourceCategory}`}>{RESOURCE_ICONS[r.resourceCategory] ?? <Package size={18} />}</span>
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
                              <IconButton label="Modifier la réservation" disabled={!!busyAction} onClick={() => setModalState({ reservation: r })}>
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
                              <IconButton label="Annuler la réservation" className="danger" disabled={!!busyAction} onClick={() => askCancel(r)}>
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

      {modalState && <ReservationModal open reservation={modalState.reservation} onClose={() => setModalState(null)} />}

      {confirm.element}
    </>
  );
}

