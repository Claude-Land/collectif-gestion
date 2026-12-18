import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Pencil, Pin, Plus, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage, fieldError } from '../lib/api';
import { formatDateTime, fullName, relativeTime } from '../lib/format';
import { MentionText } from '../lib/mentions';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  LoadingBlock,
  Modal,
  PageHeader,
} from '../components/ui';
import '../styles-comms.css';

type Announcement = {
  id: number;
  title: string;
  body: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  author: { id: number; firstName: string; lastName: string } | null;
};

type AnnouncementsResponse = {
  announcements: Announcement[];
  canManage: boolean;
};

export default function AnnouncementsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['announcements'],
    queryFn: () => apiGet<AnnouncementsResponse>('/api/announcements'),
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [pinned, setPinned] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const canManage = query.data?.canManage ?? can('announcements.manage');
  const announcements = query.data?.announcements ?? [];

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['announcements'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    ]);
  };

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setBody('');
    setPinned(false);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (announcement: Announcement) => {
    setEditing(announcement);
    setTitle(announcement.title);
    setBody(announcement.body);
    setPinned(announcement.pinned);
    setFormError(null);
    setModalOpen(true);
  };

  const closeModal = () => {
    if (saving) return;
    setModalOpen(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (title.trim().length < 3) {
      setFormError('Le titre doit contenir au moins 3 caractères.');
      return;
    }
    if (body.trim().length < 3) {
      setFormError('Le message doit contenir au moins 3 caractères.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload = { title: title.trim(), body: body.trim(), pinned };
      if (editing) {
        await apiPatch(`/api/announcements/${editing.id}`, payload);
        toast.success('Annonce mise à jour.');
      } else {
        await apiPost('/api/announcements', payload);
        toast.success('Annonce publiée. Les membres ont été notifiés.');
      }
      setModalOpen(false);
      await invalidate();
    } catch (error) {
      const precise =
        fieldError(error, 'title') ?? fieldError(error, 'body') ?? fieldError(error, 'pinned') ?? errorMessage(error);
      setFormError(precise);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (announcement: Announcement) => {
    if (!window.confirm(`Supprimer définitivement l’annonce « ${announcement.title} » ?`)) return;
    setDeletingId(announcement.id);
    try {
      await apiDelete(`/api/announcements/${announcement.id}`);
      toast.success('Annonce supprimée.');
      await invalidate();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="page comms-page">
      <PageHeader
        title="Annonces"
        subtitle="Les informations importantes partagées à tout le collectif."
        actions={
          canManage ? (
            <Button icon={<Plus size={16} />} onClick={openCreate}>
              Nouvelle annonce
            </Button>
          ) : undefined
        }
      />

      {query.isLoading && (
        <Card>
          <LoadingBlock label="Chargement des annonces…" />
        </Card>
      )}
      {query.isError && (
        <Card>
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        </Card>
      )}
      {query.isSuccess && announcements.length === 0 && (
        <Card>
          <EmptyState
            icon={<Megaphone size={22} />}
            title="Aucune annonce pour le moment"
            description={
              canManage
                ? 'Publiez une première annonce pour informer les membres du collectif.'
                : 'Les annonces importantes du collectif apparaîtront ici.'
            }
            action={
              canManage ? (
                <Button icon={<Plus size={15} />} onClick={openCreate}>
                  Nouvelle annonce
                </Button>
              ) : undefined
            }
          />
        </Card>
      )}

      {query.isSuccess && announcements.length > 0 && (
        <div className="comms-announcements-list">
          {announcements.map((a) => (
            <Card key={a.id} className={`comms-announcement ${a.pinned ? 'pinned' : ''}`}>
              <article className="comms-announcement-inner">
                <div className="comms-announcement-head">
                  <div className="comms-announcement-heading">
                    <h2>{a.title}</h2>
                    <div className="comms-announcement-meta">
                      <Avatar id={a.author?.id} firstName={a.author?.firstName} lastName={a.author?.lastName} size="xs" />
                      <span>{a.author ? fullName(a.author) : 'Auteur supprimé'}</span>
                      <span className="comms-meta-dot">·</span>
                      <span title={formatDateTime(a.createdAt)}>{relativeTime(a.createdAt)}</span>
                      <span className="comms-meta-dot">·</span>
                      <span>{formatDateTime(a.createdAt)}</span>
                      {new Date(a.updatedAt).getTime() - new Date(a.createdAt).getTime() > 2000 && (
                        <>
                          <span className="comms-meta-dot">·</span>
                          <span className="muted">modifiée {relativeTime(a.updatedAt)}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="comms-announcement-actions">
                    {a.pinned && (
                      <Badge tone="amber">
                        <Pin size={12} /> Épinglée
                      </Badge>
                    )}
                    {canManage && (
                      <>
                        <IconButton label="Modifier l’annonce" onClick={() => openEdit(a)}>
                          <Pencil size={16} />
                        </IconButton>
                        <IconButton
                          label="Supprimer l’annonce"
                          className="danger"
                          disabled={deletingId === a.id}
                          onClick={() => void remove(a)}
                        >
                          <Trash2 size={16} />
                        </IconButton>
                      </>
                    )}
                  </div>
                </div>
                <div className="comms-announcement-body">
                  <MentionText text={a.body} />
                </div>
              </article>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={closeModal}
        title={editing ? 'Modifier l’annonce' : 'Nouvelle annonce'}
        subtitle={editing ? 'Les membres ne sont pas renotifiés lors d’une modification.' : 'Les membres actifs du collectif recevront une notification.'}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={closeModal} disabled={saving}>
              Annuler
            </Button>
            <Button type="submit" form="comms-announcement-form" loading={saving}>
              {editing ? 'Enregistrer' : 'Publier l’annonce'}
            </Button>
          </>
        }
      >
        <form id="comms-announcement-form" onSubmit={submit} className="stack">
          {formError && <div className="form-error-banner">{formError}</div>}
          <Field label="Titre" required>
            <input
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex. Appel à bénévoles pour le festival"
              maxLength={160}
              required
              autoFocus
            />
          </Field>
          <Field label="Message" required hint={`${body.length} / 5000 caractères`}>
            <textarea
              className="input textarea"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Rédigez votre annonce…"
              rows={7}
              maxLength={5000}
              required
            />
          </Field>
          <Checkbox
            checked={pinned}
            onChange={setPinned}
            label={
              <span>
                <strong>Épingler cette annonce</strong>
                <span className="muted small"> — elle restera en tête de la liste et du tableau de bord.</span>
              </span>
            }
          />
        </form>
      </Modal>
    </div>
  );
}
