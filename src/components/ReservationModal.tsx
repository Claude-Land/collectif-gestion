import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Info } from 'lucide-react';
import { RESOURCE_CATEGORIES, labelFor } from '../../shared/permissions';
import { apiGet, apiPatch, apiPost, errorMessage, fieldError } from '../lib/api';
import { formatDateTime, fromDateTimeLocal, toDateTimeLocal } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { Button, ErrorState, Field, LoadingBlock, Modal } from './ui';
import '../styles-resources.css';

type ResourceOption = {
  id: number;
  name: string;
  category: string;
  quantityTotal: number;
  status: string;
  availableNow: number;
};

type EventOption = {
  id: number;
  name: string;
  startAt: string;
  endAt: string;
  archivedAt: string | null;
};

type Availability = {
  resourceId: number;
  quantityTotal: number;
  reserved: number;
  available: number;
  status: string;
  isActive: boolean;
};

export type ReservationModalProps = {
  open: boolean;
  onClose: () => void;
  eventId?: number | null;
  reservation?: any | null;
  onSaved?: (reservation: any) => void;
  /** Optionnel : présélectionne un matériel lors d'une nouvelle réservation. */
  resourceId?: number | null;
};

function defaultPeriod(): { start: string; end: string } {
  const day = new Date();
  day.setDate(day.getDate() + 1);
  day.setHours(9, 0, 0, 0);
  const end = new Date(day);
  end.setHours(18, 0, 0, 0);
  return {
    start: toDateTimeLocal(day.toISOString()),
    end: toDateTimeLocal(end.toISOString()),
  };
}

export function ReservationModal({ open, onClose, eventId, reservation, onSaved, resourceId: presetResourceId }: ReservationModalProps) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const isEdit = !!reservation;
  const reservationId: number | null = reservation?.id ?? null;

  const [resourceId, setResourceId] = useState('');
  const [selectedEventId, setSelectedEventId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [notes, setNotes] = useState('');
  const [datesTouched, setDatesTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const resourcesQuery = useQuery({
    queryKey: ['resources'],
    queryFn: () => apiGet<{ resources: ResourceOption[] }>('/api/resources'),
    enabled: open,
  });

  const eventsQuery = useQuery({
    queryKey: ['events', 'all-options'],
    queryFn: () => apiGet<{ events: EventOption[] }>('/api/events?archived=include'),
    enabled: open,
    staleTime: 30000,
  });

  // Réinitialise le formulaire à chaque ouverture (ou changement de réservation éditée).
  useEffect(() => {
    if (!open) return;
    setError(null);
    setFieldErrors({});
    setSaving(false);
    setDatesTouched(false);
    if (reservation) {
      setResourceId(String(reservation.resourceId));
      setSelectedEventId(reservation.eventId ? String(reservation.eventId) : '');
      setQuantity(String(reservation.quantity));
      setStartAt(toDateTimeLocal(reservation.startAt));
      setEndAt(toDateTimeLocal(reservation.endAt));
      setNotes(reservation.notes ?? '');
    } else {
      const period = defaultPeriod();
      setResourceId(presetResourceId ? String(presetResourceId) : '');
      setSelectedEventId(eventId ? String(eventId) : '');
      setQuantity('1');
      setStartAt(period.start);
      setEndAt(period.end);
      setNotes('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reservationId, eventId, presetResourceId]);

  const events = eventsQuery.data?.events ?? [];
  const allResources = resourcesQuery.data?.resources ?? [];
  const resources = useMemo(() => {
    if (!isEdit) return allResources.filter((r) => r.status === 'active');
    return allResources.filter(
      (r) => r.status === 'active' || (reservation != null && String(r.id) === String(reservation.resourceId)),
    );
  }, [allResources, isEdit, reservation]);

  // À la première ouverture depuis un événement, propose les dates de l'événement tant que
  // l'utilisateur n'a pas modifié lui-même les dates.
  useEffect(() => {
    if (!open || isEdit || !eventId || datesTouched) return;
    const ev = events.find((e) => e.id === eventId);
    if (!ev) return;
    setStartAt(toDateTimeLocal(ev.startAt));
    setEndAt(toDateTimeLocal(ev.endAt));
  }, [open, isEdit, eventId, events, datesTouched]);

  const startIso = fromDateTimeLocal(startAt);
  const endIso = fromDateTimeLocal(endAt);
  const periodValid = !!startIso && !!endIso && new Date(endIso).getTime() > new Date(startIso).getTime();
  const eventLocked = eventId != null;

  const availabilityQuery = useQuery({
    queryKey: ['resource-availability', resourceId, startIso, endIso],
    queryFn: () =>
      apiGet<Availability>(
        `/api/resources/${resourceId}/availability?start=${encodeURIComponent(startIso!)}&end=${encodeURIComponent(endIso!)}`,
      ),
    enabled: open && !!resourceId && periodValid,
    retry: false,
  });

  const availability = availabilityQuery.data;

  /**
   * Disponibilité affichée à l'utilisateur.
   * En édition, l'API compte la réservation en cours dans les unités réservées : on la neutralise
   * si le matériel et la période recouvrent encore la réservation d'origine.
   */
  const effectiveAvailable = useMemo<number | null>(() => {
    if (!availability || !availabilityQuery.isSuccess) return null;
    if (!availability.isActive) return 0;
    let available = availability.available;
    if (
      isEdit &&
      reservation &&
      String(reservation.resourceId) === resourceId &&
      startIso &&
      endIso &&
      new Date(reservation.startAt).getTime() < new Date(endIso).getTime() &&
      new Date(reservation.endAt).getTime() > new Date(startIso).getTime()
    ) {
      available = Math.min(availability.quantityTotal, available + Number(reservation.quantity || 0));
    }
    return Math.max(0, available);
  }, [availability, availabilityQuery.isSuccess, isEdit, reservation, resourceId, startIso, endIso]);

  const selectedResource = allResources.find((r) => String(r.id) === resourceId);
  const quantityNumber = Number(quantity);
  const quantityInteger = Number.isInteger(quantityNumber) && quantityNumber >= 1;
  const quantityTooHigh = effectiveAvailable !== null && quantityInteger && quantityNumber > effectiveAvailable;
  const quantityError =
    fieldErrors.quantity ??
    (!quantity.trim() || !quantityInteger
      ? 'Indiquez une quantité entière supérieure ou égale à 1.'
      : quantityTooHigh
        ? `Seulement ${effectiveAvailable} unité(s) disponible(s) sur cette période.`
        : undefined);

  const loadingData = resourcesQuery.isLoading || (eventsQuery.isLoading && !eventsQuery.isError);
  const dataError = resourcesQuery.isError ? errorMessage(resourcesQuery.error) : null;
  const availabilityPending = !!resourceId && periodValid && (availabilityQuery.isLoading || availabilityQuery.isFetching);
  const cannotSubmit =
    saving ||
    loadingData ||
    !resourceId ||
    !periodValid ||
    availabilityPending ||
    !availabilityQuery.isSuccess ||
    effectiveAvailable === null ||
    effectiveAvailable <= 0 ||
    !quantityInteger ||
    quantityNumber > (effectiveAvailable ?? 0);

  const closeSafe = () => {
    if (!saving) onClose();
  };

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const nextErrors: Record<string, string> = {};
    if (!resourceId) nextErrors.resourceId = 'Sélectionnez un matériel.';
    if (!startIso) nextErrors.startAt = 'Date de début requise.';
    if (!endIso) nextErrors.endAt = 'Date de fin requise.';
    if (startIso && endIso && !periodValid) nextErrors.endAt = 'La fin de la réservation doit être après le début.';
    if (!quantity.trim() || !quantityInteger) nextErrors.quantity = 'Indiquez une quantité entière supérieure ou égale à 1.';
    if (Object.keys(nextErrors).length) {
      setFieldErrors(nextErrors);
      setError(null);
      return;
    }
    if (!periodValid || !startIso || !endIso) return;
    if (availabilityQuery.isError) {
      setError('Impossible de vérifier la disponibilité. Réessayez.');
      return;
    }
    if (availabilityPending || !availabilityQuery.isSuccess || effectiveAvailable === null) {
      setError('La disponibilité du matériel est en cours de vérification.');
      return;
    }
    if (effectiveAvailable <= 0) {
      setError('Aucune unité de ce matériel n’est disponible sur cette période.');
      return;
    }
    if (quantityNumber > effectiveAvailable) {
      setFieldErrors({ quantity: `Seulement ${effectiveAvailable} unité(s) disponible(s) sur cette période.` });
      return;
    }

    setSaving(true);
    setError(null);
    setFieldErrors({});
    const payload = {
      resourceId: Number(resourceId),
      eventId: selectedEventId ? Number(selectedEventId) : null,
      quantity: quantityNumber,
      startAt: startIso,
      endAt: endIso,
      notes: notes.trim(),
    };
    try {
      const res = isEdit
        ? await apiPatch<{ reservation: any }>(`/api/reservations/${reservation.id}`, payload)
        : await apiPost<{ reservation: any }>('/api/reservations', payload);
      toast.success(isEdit ? 'Réservation modifiée.' : 'Réservation enregistrée.');
      onSaved?.(res.reservation);
      onClose();
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['reservations'] }),
        queryClient.invalidateQueries({ queryKey: ['resources'] }),
        queryClient.invalidateQueries({ queryKey: ['events'] }),
        queryClient.invalidateQueries({ queryKey: ['event'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['resource-availability'] }),
      ]);
    } catch (err) {
      const next: Record<string, string> = {};
      for (const key of ['resourceId', 'eventId', 'quantity', 'startAt', 'endAt', 'notes']) {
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
      open={open}
      onClose={closeSafe}
      title={isEdit ? 'Modifier la réservation' : 'Nouvelle réservation'}
      subtitle={
        isEdit
          ? `Réservation de ${reservation?.quantity} × ${reservation?.resourceName ?? 'matériel'}`
          : 'Vérifiez la disponibilité du matériel avant de valider.'
      }
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={closeSafe} disabled={saving}>
            Annuler
          </Button>
          <Button
            type="submit"
            form="reservation-form"
            loading={saving}
            disabled={cannotSubmit}
            icon={<CalendarClock size={16} />}
          >
            {isEdit ? 'Enregistrer les modifications' : 'Réserver'}
          </Button>
        </>
      }
    >
      {dataError ? (
        <ErrorState message={dataError} onRetry={() => void resourcesQuery.refetch()} />
      ) : loadingData ? (
        <LoadingBlock label="Chargement du matériel et des événements…" />
      ) : (
        <form id="reservation-form" onSubmit={handleSubmit} noValidate>
          {error && (
            <div className="form-error-banner" role="alert">
              {error}
            </div>
          )}

          <div className="form-grid">
            <Field label="Matériel" required full error={fieldErrors.resourceId}>
              <select
                className="select"
                value={resourceId}
                onChange={(e) => {
                  setResourceId(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, resourceId: '' }));
                }}
                disabled={saving}
              >
                <option value="">Sélectionnez un matériel…</option>
                {resources.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} — {labelFor(RESOURCE_CATEGORIES, r.category)} · {r.status === 'active' ? `${r.availableNow}/${r.quantityTotal} dispo. maintenant` : 'hors service'}
                  </option>
                ))}
              </select>
              {resources.length === 0 && (
                <span className="field-hint">Aucun matériel actif n’est disponible dans l’inventaire.</span>
              )}
            </Field>

            <Field
              label="Événement"
              hint={eventLocked ? 'Réservation rattachée à l’événement en cours.' : 'Laissez vide pour un usage interne au collectif.'}
            >
              <select
                className="select"
                value={selectedEventId}
                onChange={(e) => setSelectedEventId(e.target.value)}
                disabled={saving || eventLocked}
              >
                {!eventLocked && <option value="">Aucun — usage interne</option>}
                {eventLocked && selectedEventId && !events.some((ev) => String(ev.id) === selectedEventId) && (
                  <option value={selectedEventId}>Événement sélectionné</option>
                )}
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                    {ev.archivedAt ? ' (archivé)' : ''}
                  </option>
                ))}
              </select>
            </Field>

            <Field
              label="Quantité"
              required
              error={quantityError}
              hint={effectiveAvailable !== null ? `Disponible sur la période : ${effectiveAvailable} unité(s).` : undefined}
            >
              <input
                className="input"
                type="number"
                min={1}
                step={1}
                max={effectiveAvailable !== null ? Math.max(1, effectiveAvailable) : undefined}
                value={quantity}
                onChange={(e) => {
                  setQuantity(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, quantity: '' }));
                }}
                disabled={saving}
              />
            </Field>

            <Field label="Début de la réservation" required error={fieldErrors.startAt}>
              <input
                className="input"
                type="datetime-local"
                value={startAt}
                onChange={(e) => {
                  setDatesTouched(true);
                  setStartAt(e.target.value);
                }}
                disabled={saving}
              />
            </Field>

            <Field label="Fin de la réservation" required error={fieldErrors.endAt}>
              <input
                className="input"
                type="datetime-local"
                value={endAt}
                onChange={(e) => {
                  setDatesTouched(true);
                  setEndAt(e.target.value);
                }}
                disabled={saving}
              />
            </Field>

            <Field label="Notes" full>
              <textarea
                className="textarea"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Précisions sur le retrait, le transport ou l’usage prévu…"
                disabled={saving}
              />
            </Field>
          </div>

          <div className="res-avail-wrap" aria-live="polite">
            {!resourceId ? (
              <div className="res-avail-box res-avail-info">
                <Info size={16} />
                <span>Sélectionnez un matériel et une période pour vérifier sa disponibilité.</span>
              </div>
            ) : !periodValid ? (
              <div className="res-avail-box res-avail-warn">
                <Info size={16} />
                <span>La date de fin doit être postérieure à la date de début.</span>
              </div>
            ) : availabilityQuery.isError ? (
              <div className="res-avail-box res-avail-danger">
                <Info size={16} />
                <span>{errorMessage(availabilityQuery.error)}</span>
              </div>
            ) : availabilityPending || !availabilityQuery.isSuccess || effectiveAvailable === null ? (
              <div className="res-avail-box res-avail-info">
                <Info size={16} />
                <span>Vérification de la disponibilité…</span>
              </div>
            ) : !availability?.isActive ? (
              <div className="res-avail-box res-avail-danger">
                <Info size={16} />
                <span>
                  {selectedResource?.name ?? 'Ce matériel'} est en maintenance ou retiré : la réservation est impossible.
                </span>
              </div>
            ) : (
              <div
                className={`res-avail-box ${effectiveAvailable <= 0 ? 'res-avail-danger' : effectiveAvailable < Number(quantity || 0) ? 'res-avail-warn' : 'res-avail-ok'}`}
              >
                <Info size={16} />
                <div>
                  <strong>
                    Disponible sur la période : {effectiveAvailable} / {availability?.quantityTotal}
                  </strong>
                  <div className="res-avail-detail">
                    {effectiveAvailable <= 0
                      ? 'Aucune unité libre sur ces dates. Choisissez une autre période ou un autre matériel.'
                      : isEdit
                        ? 'La réservation en cours est exclue du calcul de disponibilité.'
                        : 'Les réservations actives et sorties en cours sur cette période sont déjà déduites.'}
                  </div>
                  {selectedEventId && events.find((ev) => String(ev.id) === selectedEventId) && (
                    <div className="res-avail-period">
                      Événement : {events.find((ev) => String(ev.id) === selectedEventId)!.name} ·{' '}
                      {formatDateTime(startIso)} → {formatDateTime(endIso)}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}
