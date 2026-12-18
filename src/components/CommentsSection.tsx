import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { MessageCircle, Pencil, Send, Trash2, X } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, errorMessage } from '../lib/api';
import { formatDateTime, fullName, relativeTime } from '../lib/format';
import { MentionText } from '../lib/mentions';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Avatar, Button, EmptyState } from './ui';
import { MentionTextarea, type MemberOption } from './MentionTextarea';

export function CommentsSection({
  entityType,
  entityId,
  comments,
  onCommentsChange,
  canComment = true,
}: {
  entityType: 'event' | 'task';
  entityId: number;
  comments: any[];
  onCommentsChange: (comments: any[]) => void;
  canComment?: boolean;
}) {
  const { user, can } = useAuth();
  const toast = useToast();
  const [body, setBody] = useState('');
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editBody, setEditBody] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const usersQuery = useQuery({
    queryKey: ['user-options'],
    queryFn: () => apiGet<{ users: MemberOption[] }>('/api/users/options'),
    staleTime: 60000,
  });
  const members = usersQuery.data?.users ?? [];

  const post = async () => {
    if (!body.trim()) {
      setError('Écrivez un message avant de publier.');
      return;
    }
    setError(null);
    setPosting(true);
    try {
      const res = await apiPost<{ comments: any[] }>('/api/comments', { entityType, entityId, body: body.trim() });
      onCommentsChange(res.comments);
      setBody('');
      toast.success('Commentaire publié.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPosting(false);
    }
  };

  const startEdit = (comment: any) => {
    setEditingId(comment.id);
    setEditBody(comment.body);
    setError(null);
  };

  const saveEdit = async (commentId: number) => {
    if (!editBody.trim()) {
      setError('Le commentaire ne peut pas être vide.');
      return;
    }
    setSavingEdit(true);
    try {
      const res = await apiPatch<{ comments: any[] }>(`/api/comments/${commentId}`, { body: editBody.trim() });
      onCommentsChange(res.comments);
      setEditingId(null);
      setEditBody('');
      toast.success('Commentaire modifié.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSavingEdit(false);
    }
  };

  const remove = async (commentId: number) => {
    if (!window.confirm('Supprimer ce commentaire ?')) return;
    setDeletingId(commentId);
    try {
      const res = await apiDelete<{ comments: any[] }>(`/api/comments/${commentId}`);
      onCommentsChange(res.comments);
      toast.success('Commentaire supprimé.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="comments">
      {error && (
        <div className="form-error-banner" role="alert">
          {error}
        </div>
      )}
      {comments.length === 0 ? (
        <EmptyState
          compact
          icon={<MessageCircle size={20} />}
          title="Aucun commentaire pour le moment"
          description={canComment ? 'Lancez la discussion ou mentionnez un membre pour l’informer.' : undefined}
        />
      ) : (
        <ul className="comment-list">
          {comments.map((comment) => {
            const author = comment.author;
            const isOwn = !!author && author.id === user?.id;
            const canDelete = isOwn || can('roles.manage');
            return (
              <li className="comment-item" key={comment.id}>
                {author ? (
                  <Link to={`/profil/${author.id}`} aria-label={`Profil de ${fullName(author)}`}>
                    <Avatar firstName={author.firstName} lastName={author.lastName} id={author.id} size="sm" />
                  </Link>
                ) : (
                  <span className="avatar avatar-sm avatar-more">?</span>
                )}
                <div className="comment-bubble">
                  <div className="comment-head">
                    <strong>
                      {author ? (
                        <Link to={`/profil/${author.id}`} className="comment-author">
                          {fullName(author)}
                        </Link>
                      ) : (
                        'Membre supprimé'
                      )}
                    </strong>
                    <span className="small muted" title={formatDateTime(comment.createdAt)}>
                      {relativeTime(comment.createdAt)}
                      {comment.updatedAt && comment.updatedAt !== comment.createdAt ? ' · modifié' : ''}
                    </span>
                    <span className="grow" />
                    {isOwn && editingId !== comment.id && (
                      <button type="button" className="icon-btn comment-action" onClick={() => startEdit(comment)} aria-label="Modifier le commentaire" title="Modifier">
                        <Pencil size={13} />
                      </button>
                    )}
                    {canDelete && editingId !== comment.id && (
                      <button
                        type="button"
                        className="icon-btn comment-action danger"
                        onClick={() => void remove(comment.id)}
                        disabled={deletingId === comment.id}
                        aria-label="Supprimer le commentaire"
                        title="Supprimer"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                  {editingId === comment.id ? (
                    <div className="comment-edit">
                      <MentionTextarea value={editBody} onChange={setEditBody} members={members} rows={2} />
                      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<X size={14} />}
                          onClick={() => {
                            setEditingId(null);
                            setEditBody('');
                          }}
                          disabled={savingEdit}
                        >
                          Annuler
                        </Button>
                        <Button size="sm" loading={savingEdit} onClick={() => void saveEdit(comment.id)}>
                          Enregistrer
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p className="comment-body">
                      <MentionText text={comment.body} />
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {canComment && (
        <div className="comment-composer">
          <Avatar firstName={user?.firstName} lastName={user?.lastName} id={user?.id} size="sm" />
          <div className="grow">
            <MentionTextarea
              value={body}
              onChange={setBody}
              members={members}
              placeholder="Écrire un commentaire… Utilisez « Mentionner » pour notifier un membre."
              rows={3}
            />
            <div className="row-between mt-8">
              <span className="small muted">Les personnes mentionnées reçoivent une notification.</span>
              <Button icon={<Send size={15} />} loading={posting} onClick={() => void post()}>
                Publier
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
