import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, MessageSquare, Pencil, Plus, ThumbsUp, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from '../lib/api';
import { fromDateTimeLocal, relativeTime } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { FormModal, type FieldDef } from '../components/FormModal';
import { ChoiceGrid, Wizard } from '../components/Wizard';
import { Badge, Button, Card, EmptyState, ErrorState, IconButton, LoadingBlock, PageHeader } from '../components/ui';
import { IDEA_CATEGORIES, IDEA_STATUSES, labelOf } from '../../shared/noctra';

const FIELDS: FieldDef[] = [
  { name: 'title', label: 'L’idée', required: true, full: true },
  { name: 'category', label: 'C’est plutôt…', type: 'select', options: IDEA_CATEGORIES },
  { name: 'status', label: 'Où on en est', type: 'select', options: IDEA_STATUSES },
  { name: 'description', label: 'Détails', type: 'textarea' },
];

/** Proposer une idée en deux questions. */
function IdeaWizard({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (result: any) => void }) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('soiree');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setTitle('');
    setDescription('');
    setCategory('soiree');
    setError(null);
  }, [open]);
  return (
    <Wizard
      open={open}
      onClose={onClose}
      title="Nouvelle idée"
      finishLabel="Proposer"
      saving={saving}
      error={error}
      onFinish={async () => {
        setSaving(true);
        try {
          onCreated(await apiPost('/api/ideas', { title, description, category, status: 'proposee' }));
          toast.success('Idée proposée !');
          onClose();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setSaving(false);
        }
      }}
      steps={[
        {
          key: 'title',
          title: 'C’est quoi ton idée ?',
          canNext: title.trim().length >= 2,
          content: (
            <>
              <input className="input wz-big-input" autoFocus placeholder="Ex. une soirée sur un bateau" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="L’idée" />
              <textarea className="textarea" rows={3} placeholder="Raconte un peu (facultatif)" value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Détails" />
            </>
          ),
        },
        {
          key: 'category',
          title: 'Ça ressemble plutôt à quoi ?',
          content: <ChoiceGrid columns={2} value={category} onChange={setCategory} options={IDEA_CATEGORIES} />,
        },
      ]}
    />
  );
}

export default function IdeasPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<any | null>(null);
  const [converting, setConverting] = useState<any | null>(null);
  const [openComments, setOpenComments] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const query = useQuery({ queryKey: ['ideas'], queryFn: () => apiGet<{ ideas: any[] }>('/api/ideas') });
  const ideas = query.data?.ideas ?? [];

  const run = async (action: () => Promise<any>) => {
    try {
      const result = await action();
      if (result?.ideas) queryClient.setQueryData(['ideas'], result);
      return true;
    } catch (error) {
      toast.error(errorMessage(error));
      return false;
    }
  };

  return (
    <>
      <PageHeader
        title="Idées"
        actions={
          <Button icon={<Plus size={16} />} onClick={() => setEditing({ title: '', category: 'soiree', status: 'proposee', description: '' })}>
            Proposer une idée
          </Button>
        }
      />
      {query.isLoading && <LoadingBlock />}
      {query.isError && <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />}
      {query.data && !ideas.length && (
        <Card>
          <EmptyState art="idee" title="Aucune idée pour l’instant" />
        </Card>
      )}
      <div className="nc-grid">
        {ideas.map((idea) => (
          <Card key={idea.id} className="nc-card">
            <div className="row-wrap" style={{ gap: 6 }}>
              <Badge tone="purple">{labelOf(IDEA_CATEGORIES, idea.category)}</Badge>
              <Badge tone={idea.status === 'retenue' || idea.status === 'realisee' ? 'green' : 'neutral'}>{labelOf(IDEA_STATUSES, idea.status)}</Badge>
            </div>
            <strong className="nc-title">{idea.title}</strong>
            {idea.description && <p className="nc-pre">{idea.description}</p>}
            <span className="small muted">
              {idea.authorName ?? '—'} · {relativeTime(idea.createdAt)}
            </span>
            <div className="nc-actions">
              <Button
                size="sm"
                variant={idea.voted ? 'primary' : 'secondary'}
                icon={<ThumbsUp size={14} />}
                aria-pressed={idea.voted}
                title={idea.voters.join(', ') || 'Aucun soutien pour l’instant'}
                onClick={() => void run(() => apiPost(`/api/ideas/${idea.id}/vote`, {}))}
              >
                {idea.voters.length}
              </Button>
              <Button size="sm" variant="secondary" icon={<MessageSquare size={14} />} onClick={() => { setDraft(''); setOpenComments(openComments === idea.id ? null : idea.id); }}>
                {idea.comments.length}
              </Button>
              <span className="grow" />
              {idea.eventId ? (
                <Link to={`/evenements/${idea.eventId}`} className="btn btn-secondary btn-sm">
                  Voir l’événement
                </Link>
              ) : (
                <Button size="sm" variant="secondary" icon={<CalendarPlus size={14} />} onClick={() => setConverting(idea)}>
                  Créer l’événement
                </Button>
              )}
              <IconButton label="Modifier" onClick={() => setEditing(idea)}>
                <Pencil size={14} />
              </IconButton>
              <IconButton
                label="Supprimer"
                onClick={async () => {
                  if (window.confirm(`Supprimer l’idée « ${idea.title} » ?`)) await run(() => apiDelete(`/api/ideas/${idea.id}`));
                }}
              >
                <Trash2 size={14} />
              </IconButton>
            </div>
            {openComments === idea.id && (
              <div className="nc-comments">
                {idea.comments.map((c: any) => (
                  <div key={c.id}>
                    <span className="small muted">
                      {c.authorName ?? '—'} · {relativeTime(c.createdAt)}
                    </span>
                    <div className="nc-pre">{c.body}</div>
                  </div>
                ))}
                <form
                  className="row"
                  style={{ gap: 8 }}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (draft.trim() && (await run(() => apiPost(`/api/ideas/${idea.id}/comments`, { body: draft })))) setDraft('');
                  }}
                >
                  <input className="input grow" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Votre commentaire…" aria-label="Commentaire" />
                  <Button size="sm" type="submit">
                    Envoyer
                  </Button>
                </form>
              </div>
            )}
          </Card>
        ))}
      </div>

      <IdeaWizard open={editing !== null && !editing.id} onClose={() => setEditing(null)} onCreated={(result) => queryClient.setQueryData(['ideas'], result)} />
      <FormModal
        open={editing !== null && !!editing.id}
        title="Modifier l’idée"
        fields={FIELDS}
        initial={editing ?? {}}
        onClose={() => setEditing(null)}
        onSubmit={async (v) => {
          const body = { title: v.title, description: v.description, category: v.category, status: v.status };
          const result = editing.id ? await apiPatch(`/api/ideas/${editing.id}`, body) : await apiPost('/api/ideas', body);
          queryClient.setQueryData(['ideas'], result);
        }}
      />
      <FormModal
        open={converting !== null}
        title="Créer l’événement"
        subtitle={converting?.title}
        submitLabel="Créer"
        fields={[
          { name: 'startAt', label: 'Début', type: 'datetime-local', required: true },
          { name: 'endAt', label: 'Fin', type: 'datetime-local', required: true },
        ]}
        initial={{ startAt: '', endAt: '' }}
        onClose={() => setConverting(null)}
        onSubmit={async (v) => {
          const { eventId } = await apiPost<{ eventId: number }>(`/api/ideas/${converting.id}/convert`, {
            startAt: fromDateTimeLocal(v.startAt),
            endAt: fromDateTimeLocal(v.endAt),
          });
          await queryClient.invalidateQueries();
          toast.success('Événement créé en brouillon.');
          navigate(`/evenements/${eventId}`);
        }}
      />
    </>
  );
}
