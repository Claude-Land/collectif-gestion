import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, Globe, Mail, MapPin, Music, Phone, Plus, Search, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from '../lib/api';
import { formatDate } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { FormModal, type FieldDef, type FormValues } from '../components/FormModal';
import { FicheWizard } from '../components/FicheWizard';
import { Badge, Button, Card, EmptyState, ErrorState, IconButton, LoadingBlock, Modal, PageHeader } from '../components/ui';
import { EXCHANGE_CHANNELS, FICHE_CATEGORIES, LINK_ROLES, LINK_STATUSES, labelOf } from '../../shared/noctra';

export type Fiche = {
  id: number;
  name: string;
  kind: 'person' | 'organisation';
  categories: string[];
  organisation: string;
  roleTitle: string;
  email: string | null;
  phone: string | null;
  website: string | null;
  instagram: string | null;
  soundcloud: string | null;
  links: string;
  address: string;
  capacity: number | null;
  notes: string;
  lastExchange: string | null;
};

const FIELDS: FieldDef[] = [
  { name: 'name', label: 'Nom', required: true },
  { name: 'kind', label: 'C’est…', type: 'select', options: [{ value: 'person', label: 'Une personne' }, { value: 'organisation', label: 'Un lieu ou une structure' }] },
  { name: 'categories', label: 'Catégories', type: 'checks', options: FICHE_CATEGORIES },
  { name: 'organisation', label: 'Agence ou structure' },
  { name: 'roleTitle', label: 'Ce qu’il fait, son style' },
  { name: 'email', label: 'E-mail', type: 'email' },
  { name: 'phone', label: 'Téléphone' },
  { name: 'instagram', label: 'Instagram', placeholder: '@compte' },
  { name: 'soundcloud', label: 'SoundCloud', placeholder: 'https://…' },
  { name: 'website', label: 'Site' },
  { name: 'address', label: 'Adresse' },
  { name: 'capacity', label: 'Capacité', type: 'number' },
  { name: 'links', label: 'Autres liens', type: 'textarea' },
  { name: 'notes', label: 'À retenir', type: 'textarea' },
];

const EMPTY: FormValues = { name: '', kind: 'person', categories: [] };

function toPayload(v: FormValues) {
  return { ...v, capacity: v.capacity === '' || v.capacity == null ? null : Number(v.capacity) };
}

const externalUrl = (value: string, base: string) =>
  /^https?:\/\//i.test(value) ? value : `${base}${value.replace(/^@/, '')}`;

export function ContactLinks({ fiche }: { fiche: Partial<Fiche> }) {
  const items = [
    fiche.email && { href: `mailto:${fiche.email}`, icon: <Mail size={14} />, label: fiche.email },
    fiche.phone && { href: `tel:${fiche.phone.replace(/[^+\d]/g, '')}`, icon: <Phone size={14} />, label: fiche.phone },
    fiche.instagram && { href: externalUrl(fiche.instagram, 'https://instagram.com/'), icon: <AtSign size={14} />, label: 'Instagram' },
    fiche.soundcloud && { href: externalUrl(fiche.soundcloud, 'https://soundcloud.com/'), icon: <Music size={14} />, label: 'SoundCloud' },
    fiche.website && { href: externalUrl(fiche.website, 'https://'), icon: <Globe size={14} />, label: 'Site' },
  ].filter(Boolean) as { href: string; icon: ReactNode; label: string }[];
  if (!items.length) return <span className="small muted">Pas encore de contact</span>;
  return (
    <span className="nc-links">
      {items.map((i) => (
        <a key={i.href} href={i.href} target={i.href.startsWith('http') ? '_blank' : undefined} rel="noreferrer" onClick={(e) => e.stopPropagation()}>
          {i.icon} {i.label}
        </a>
      ))}
    </span>
  );
}

function FicheDetail({ id, onClose, onEdit }: { id: number; onClose: () => void; onEdit: (f: Fiche) => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const query = useQuery({ queryKey: ['network', id], queryFn: () => apiGet<{ fiche: Fiche; exchanges: any[]; events: any[] }>(`/api/network/${id}`) });
  const data = query.data;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['network'] });

  const remove = async () => {
    if (!window.confirm(`Supprimer la fiche « ${data!.fiche.name} » et son historique ?`)) return;
    try {
      await apiDelete(`/api/network/${id}`);
      await refresh();
      toast.success('Fiche supprimée.');
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <Modal open onClose={onClose} title={data?.fiche.name ?? 'Fiche'} subtitle={data?.fiche.categories.map((c) => labelOf(FICHE_CATEGORIES, c)).join(' · ')} size="lg">
      {query.isLoading && <LoadingBlock />}
      {query.isError && <ErrorState message={errorMessage(query.error)} />}
      {data && (
        <div className="stack">
          <ContactLinks fiche={data.fiche} />
          {(data.fiche.organisation || data.fiche.roleTitle) && <div>{[data.fiche.roleTitle, data.fiche.organisation].filter(Boolean).join(' — ')}</div>}
          {data.fiche.address && (
            <div className="small">
              <MapPin size={13} /> {data.fiche.address}
              {data.fiche.capacity ? ` · ${data.fiche.capacity} personnes` : ''}
            </div>
          )}
          {data.fiche.links && <p className="nc-pre">{data.fiche.links}</p>}
          {data.fiche.notes && <p className="nc-pre">{data.fiche.notes}</p>}

          <section>
            <div className="nc-head">
              <h3>Ce qu’on s’est dit</h3>
              <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
                Ajouter
              </Button>
            </div>
            {!data.exchanges.length && <p className="small muted">Rien de noté pour l’instant.</p>}
            {data.exchanges.map((x) => (
              <div className="nc-row" key={x.id}>
                <div className="grow">
                  <div className="small muted">
                    {formatDate(x.happenedOn)} · {labelOf(EXCHANGE_CHANNELS, x.channel)}
                    {x.authorName ? ` · ${x.authorName}` : ''}
                  </div>
                  <div className="nc-pre">{x.summary}</div>
                </div>
                <IconButton
                  label="Supprimer l’échange"
                  onClick={async () => {
                    if (!window.confirm('Supprimer cet échange ?')) return;
                    await apiDelete(`/api/network/${id}/exchanges/${x.id}`);
                    await refresh();
                  }}
                >
                  <Trash2 size={14} />
                </IconButton>
              </div>
            ))}
          </section>

          <section>
            <h3>Ses événements</h3>
            {!data.events.length && <p className="small muted">Pas encore lié à un événement.</p>}
            {data.events.map((e, i) => (
              <div className="nc-row" key={`${e.id}-${e.role}-${i}`}>
                <Link to={`/evenements/${e.id}`} className="grow">
                  {e.name}
                </Link>
                <span className="small muted">
                  {formatDate(e.startAt)} · {e.role === 'lieu' ? 'Lieu' : `${labelOf(LINK_ROLES, e.role)} — ${labelOf(LINK_STATUSES, e.status)}`}
                </span>
              </div>
            ))}
          </section>

          <div className="nc-form-actions">
            <Button variant="danger-ghost" onClick={remove}>
              Supprimer
            </Button>
            <Button onClick={() => onEdit(data.fiche)}>Modifier</Button>
          </div>
        </div>
      )}
      <FormModal
        open={adding}
        title="Noter un échange"
        fields={[
          { name: 'happenedOn', label: 'Date', type: 'date', required: true },
          { name: 'channel', label: 'Par où ?', type: 'select', options: EXCHANGE_CHANNELS },
          { name: 'summary', label: 'Ce qui s’est dit', type: 'textarea', required: true },
        ]}
        initial={{ happenedOn: new Date().toLocaleDateString('sv-SE'), channel: 'message', summary: '' }}
        onClose={() => setAdding(false)}
        onSubmit={async (v) => {
          await apiPost(`/api/network/${id}/exchanges`, v);
          await refresh();
        }}
      />
    </Modal>
  );
}

export default function NetworkPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const category = params.get('categorie') ?? '';
  const openId = Number(params.get('fiche')) || null;
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Fiche | 'new' | null>(null);
  const query = useQuery({ queryKey: ['network'], queryFn: () => apiGet<{ fiches: Fiche[] }>('/api/network') });
  const all = query.data?.fiches ?? [];
  const needle = search.trim().toLowerCase();
  const shown = all.filter(
    (f) =>
      (!category || f.categories.includes(category)) &&
      (!needle || [f.name, f.organisation, f.roleTitle, f.email, f.instagram, f.notes, f.address].join(' ').toLowerCase().includes(needle)),
  );
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };

  return (
    <>
      <PageHeader
        title="Réseau"
        actions={
          <Button icon={<Plus size={16} />} onClick={() => setEditing('new')}>
            Nouvelle fiche
          </Button>
        }
      />
      <div className="nc-toolbar">
        <div className="search-box">
          <Search size={16} />
          <input className="input" placeholder="Rechercher…" aria-label="Rechercher dans le réseau" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="nc-chips">
          {[{ value: '', label: 'Tout' }, ...FICHE_CATEGORIES].map((c) => (
            <button type="button" key={c.value} className={`nc-chip ${category === c.value ? 'nc-chip-on' : ''}`} onClick={() => setParam('categorie', c.value)}>
              {c.label}
              <small>{c.value ? all.filter((f) => f.categories.includes(c.value)).length : all.length}</small>
            </button>
          ))}
        </div>
      </div>

      {query.isLoading && <LoadingBlock />}
      {query.isError && <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />}
      {query.data && !shown.length && (
        <Card>
          <EmptyState art="enceinte" title={all.length ? 'Aucune fiche ne correspond' : 'Le réseau est vide'} />
        </Card>
      )}
      <div className="nc-grid">
        {shown.map((f) => (
          <Card key={f.id} className="nc-card">
            <button type="button" className="nc-title" onClick={() => setParam('fiche', String(f.id))}>
              {f.name}
            </button>
            <div className="row-wrap" style={{ gap: 6 }}>
              {f.categories.map((c) => (
                <Badge key={c} tone="teal">
                  {labelOf(FICHE_CATEGORIES, c)}
                </Badge>
              ))}
            </div>
            <ContactLinks fiche={f} />
            {f.lastExchange && <span className="small muted">Dernier échange : {formatDate(f.lastExchange)}</span>}
          </Card>
        ))}
      </div>

      {openId && <FicheDetail id={openId} onClose={() => setParam('fiche', '')} onEdit={setEditing} />}
      <FicheWizard open={editing === 'new'} onClose={() => setEditing(null)} defaultKind={category} />
      <FormModal
        open={editing !== null && editing !== 'new'}
        title="Modifier la fiche"
        fields={FIELDS}
        initial={editing && editing !== 'new' ? Object.fromEntries(Object.entries(editing).map(([k, v]) => [k, v ?? ''])) : { ...EMPTY, categories: category ? [category] : [] }}
        onClose={() => setEditing(null)}
        onSubmit={async (v) => {
          if (editing === 'new') await apiPost('/api/network', toPayload(v));
          else await apiPatch(`/api/network/${(editing as Fiche).id}`, toPayload(v));
          await queryClient.invalidateQueries({ queryKey: ['network'] });
          toast.success('C’est enregistré.');
        }}
      />
    </>
  );
}
