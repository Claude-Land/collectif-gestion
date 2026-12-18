import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost } from '../lib/api';
import { formatDate } from '../lib/format';
import { FormModal, type FieldDef } from './FormModal';
import { Badge, Button, Card, EmptyState, IconButton, LoadingBlock } from './ui';
import { PUBLICATION_STATUSES, SOCIAL_NETWORKS, labelOf } from '../../shared/noctra';

export function Publications({ eventId }: { eventId: number }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<any | null>(null);
  const query = useQuery({ queryKey: ['publications', eventId], queryFn: () => apiGet<{ publications: any[] }>(`/api/publications?eventId=${eventId}`) });
  const users = useQuery({ queryKey: ['user-options'], queryFn: () => apiGet<{ users: any[] }>('/api/users/options') }).data?.users ?? [];
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['publications', eventId] });
  const items = query.data?.publications ?? [];

  const fields: FieldDef[] = [
    { name: 'title', label: 'Publication', required: true, full: true },
    { name: 'network', label: 'Réseau', type: 'select', options: SOCIAL_NETWORKS },
    { name: 'publishOn', label: 'Date prévue', type: 'date' },
    { name: 'status', label: 'État', type: 'select', options: PUBLICATION_STATUSES },
    { name: 'ownerId', label: 'Qui s’en occupe', type: 'select', options: [{ value: '', label: 'Personne pour l’instant' }, ...users.map((u) => ({ value: String(u.id), label: u.firstName }))] },
    { name: 'link', label: 'Lien (brouillon ou publication)', full: true },
    { name: 'notes', label: 'Texte, idées, consignes', type: 'textarea' },
  ];

  return (
    <Card className="nc-card">
      <div className="nc-head">
        <h3>Calendrier de publication</h3>
        <Button size="sm" icon={<Plus size={14} />} onClick={() => setEditing({ title: '', network: 'instagram', publishOn: '', status: 'a_preparer', ownerId: '', link: '', notes: '' })}>
          Ajouter
        </Button>
      </div>
      {query.isLoading && <LoadingBlock />}
      {query.data && !items.length && <EmptyState compact title="Aucune publication prévue" />}
      {items.map((p) => (
        <div className="nc-row" key={p.id}>
          <span className="nc-time">{p.publishOn ? formatDate(p.publishOn) : 'Sans date'}</span>
          <div className="grow">
            <strong>{p.title}</strong>
            <div className="small muted">{[labelOf(SOCIAL_NETWORKS, p.network), p.ownerName, p.notes].filter(Boolean).join(' · ')}</div>
          </div>
          <Badge tone={p.status === 'publie' ? 'green' : p.status === 'pret' ? 'blue' : 'neutral'}>{labelOf(PUBLICATION_STATUSES, p.status)}</Badge>
          {p.link && /^https?:\/\//i.test(p.link) && (
            <a className="icon-btn" href={p.link} target="_blank" rel="noreferrer" aria-label="Ouvrir le lien">
              <ExternalLink size={14} />
            </a>
          )}
          <IconButton label="Modifier" onClick={() => setEditing(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v ?? ''])))}>
            <Pencil size={14} />
          </IconButton>
          <IconButton
            label="Supprimer"
            onClick={async () => {
              if (!window.confirm(`Supprimer « ${p.title} » ?`)) return;
              await apiDelete(`/api/publications/${p.id}`);
              await refresh();
            }}
          >
            <Trash2 size={14} />
          </IconButton>
        </div>
      ))}
      <FormModal
        open={editing !== null}
        title={editing?.id ? 'Modifier la publication' : 'Nouvelle publication'}
        fields={fields}
        initial={editing ?? {}}
        onClose={() => setEditing(null)}
        onSubmit={async (v) => {
          const body = { ...v, eventId, ownerId: v.ownerId ? Number(v.ownerId) : null };
          if (editing.id) await apiPatch(`/api/publications/${editing.id}`, body);
          else await apiPost('/api/publications', body);
          await refresh();
        }}
      />
    </Card>
  );
}
