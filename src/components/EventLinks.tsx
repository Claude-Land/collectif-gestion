import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from '../lib/api';
import { centsToInput, formatCents, fromDateTimeLocal, inputToCents, toDateTimeLocal } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { ContactLinks, type Fiche } from '../pages/NetworkPage';
import { FormModal, type FieldDef, type FormValues } from './FormModal';
import { Badge, Button, Card, EmptyState, IconButton, LoadingBlock } from './ui';
import { LINK_ROLES, LINK_STATUSES, labelOf } from '../../shared/noctra';

type EventLink = {
  id: number;
  ficheId: number;
  role: string;
  status: string;
  feeCents: number | null;
  setStart: string | null;
  setEnd: string | null;
  notes: string;
  name: string;
  email: string | null;
  phone: string | null;
  instagram: string | null;
  soundcloud: string | null;
};

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('fr-CH', { hour: '2-digit', minute: '2-digit' }) : '');
const tone = (status: string) => (status === 'confirme' ? 'green' : status === 'refuse' ? 'red' : status === 'contacte' ? 'amber' : 'neutral');

/** `lineup` : la programmation (artistes et sets). Sinon : lieu, prestataires, partenaires et contacts. */
export function EventLinks({ eventId, lineup, eventStart, placeId }: { eventId: number; lineup: boolean; eventStart: string; placeId: number | null }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<EventLink | 'new' | null>(null);
  const linksQuery = useQuery({ queryKey: ['event-links', eventId], queryFn: () => apiGet<{ links: EventLink[] }>(`/api/event-fiches?eventId=${eventId}`) });
  const networkQuery = useQuery({ queryKey: ['network'], queryFn: () => apiGet<{ fiches: Fiche[] }>('/api/network') });
  const fiches = networkQuery.data?.fiches ?? [];
  const links = (linksQuery.data?.links ?? []).filter((l) => (l.role === 'artiste') === lineup);
  const place = fiches.find((f) => f.id === placeId);
  const roles = LINK_ROLES.filter((r) => (r.value === 'artiste') === lineup);
  const refresh = () =>
    Promise.all([queryClient.invalidateQueries({ queryKey: ['event-links', eventId] }), queryClient.invalidateQueries({ queryKey: ['network'] })]);

  const choices = lineup ? fiches.filter((f) => f.categories.includes('artiste')) : fiches;
  const fields: FieldDef[] = [
    ...(editing === 'new'
      ? ([
          { name: 'ficheId', label: lineup ? 'Artiste / DJ' : 'Fiche du réseau', type: 'select', required: true, options: [{ value: '', label: 'Choisir…' }, ...choices.map((f) => ({ value: String(f.id), label: f.name }))]},
          ...(lineup ? [] : [{ name: 'role', label: 'Il fait quoi ici ?', type: 'select' as const, options: roles }]),
        ] as FieldDef[])
      : []),
    { name: 'status', label: 'Où on en est', type: 'select', options: LINK_STATUSES },
    { name: 'fee', label: lineup ? 'Ce qu’il demande (CHF)' : 'Prix convenu (CHF)', type: 'number' },
    ...(lineup
      ? ([
          { name: 'setStart', label: 'Il commence à', type: 'datetime-local' },
          { name: 'setEnd', label: 'Il finit à', type: 'datetime-local' },
        ] as FieldDef[])
      : []),
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ];

  const initial: FormValues =
    editing && editing !== 'new'
      ? { status: editing.status, fee: editing.feeCents == null ? '' : centsToInput(editing.feeCents), setStart: toDateTimeLocal(editing.setStart), setEnd: toDateTimeLocal(editing.setEnd), notes: editing.notes }
      : { ficheId: '', role: roles[0].value, status: 'envisage', fee: '', setStart: lineup ? toDateTimeLocal(eventStart) : '', setEnd: '', notes: '' };

  const save = async (v: FormValues) => {
    const body = {
      status: v.status,
      feeCents: v.fee === '' ? null : inputToCents(String(v.fee)),
      setStart: v.setStart ? fromDateTimeLocal(v.setStart) : null,
      setEnd: v.setEnd ? fromDateTimeLocal(v.setEnd) : null,
      notes: v.notes,
    };
    if (editing === 'new') await apiPost(`/api/event-fiches?eventId=${eventId}`, { ...body, ficheId: Number(v.ficheId), role: v.role });
    else await apiPatch(`/api/event-fiches/${(editing as EventLink).id}`, { ...body, ficheId: (editing as EventLink).ficheId, role: (editing as EventLink).role });
    await refresh();
  };

  return (
    <div className="stack">
      {!lineup && (
        <Card className="nc-card">
          <h3>
            <MapPin size={16} /> Lieu
          </h3>
          {place ? (
            <>
              <Link to={`/reseau?fiche=${place.id}`} className="nc-title">
                {place.name}
              </Link>
              <span className="small">
                {place.address}
                {place.capacity ? ` · ${place.capacity} personnes` : ''}
              </span>
              <ContactLinks fiche={place} />
            </>
          ) : (
            <span className="small muted">Aucun lieu choisi. Utilisez « Modifier » en haut de la page.</span>
          )}
        </Card>
      )}
      <Card className="nc-card">
        <div className="nc-head">
          <h3>{lineup ? 'Line-up' : 'Contacts de l’événement'}</h3>
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setEditing('new')}>
            {lineup ? 'Ajouter un artiste' : 'Lier un contact'}
          </Button>
        </div>
        {linksQuery.isLoading && <LoadingBlock />}
        {linksQuery.data && !links.length && (
          <EmptyState compact title={lineup ? 'Aucun artiste programmé' : 'Aucun contact lié'} />
        )}
        {links.map((l) => (
          <div className="nc-row" key={l.id}>
            {lineup && <span className="nc-time">{l.setStart ? `${time(l.setStart)}${l.setEnd ? ` – ${time(l.setEnd)}` : ''}` : 'Horaire ?'}</span>}
            <div className="grow">
              <Link to={`/reseau?fiche=${l.ficheId}`} className="nc-title">
                {l.name}
              </Link>
              <div className="small muted">{[lineup ? '' : labelOf(LINK_ROLES, l.role), l.feeCents == null ? '' : formatCents(l.feeCents), l.notes].filter(Boolean).join(' · ')}</div>
              <ContactLinks fiche={l} />
            </div>
            <Badge tone={tone(l.status)}>{labelOf(LINK_STATUSES, l.status)}</Badge>
            <IconButton label="Modifier" onClick={() => setEditing(l)}>
              <Pencil size={14} />
            </IconButton>
            <IconButton
              label="Retirer de l’événement"
              onClick={async () => {
                if (!window.confirm(`Retirer « ${l.name} » de cet événement ? Sa fiche reste dans le réseau.`)) return;
                try {
                  await apiDelete(`/api/event-fiches/${l.id}`);
                  await refresh();
                } catch (error) {
                  toast.error(errorMessage(error));
                }
              }}
            >
              <Trash2 size={14} />
            </IconButton>
          </div>
        ))}
      </Card>
      <FormModal
        open={editing !== null}
        title={editing === 'new' ? (lineup ? 'Ajouter un artiste' : 'Lier un contact') : `Modifier — ${(editing as EventLink | null)?.name ?? ''}`}
        fields={fields}
        initial={initial}
        onClose={() => setEditing(null)}
        onSubmit={save}
      />
    </div>
  );
}
