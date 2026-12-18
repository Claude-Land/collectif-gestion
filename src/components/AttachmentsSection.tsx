import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, File as FileIcon, FileImage, FileText, Loader2, Paperclip, Trash2, Upload } from 'lucide-react';
import { apiDelete, apiGet, apiUpload, errorMessage } from '../lib/api';
import { fileSize, formatDate, fullName } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { EmptyState } from './ui';

type EntityType = 'event' | 'task' | 'finance_entry';

function iconForMime(mime: string) {
  if (mime.startsWith('image/')) return <FileImage size={17} />;
  if (mime.includes('pdf') || mime.startsWith('text/')) return <FileText size={17} />;
  return <FileIcon size={17} />;
}

export function AttachmentsSection({
  entityType,
  entityId,
  canManage,
  onChanged,
  compact = false,
}: {
  entityType: EntityType;
  entityId: number;
  canManage: boolean;
  onChanged?: () => void;
  compact?: boolean;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const queryKey = ['attachments', entityType, entityId];
  const attachmentsQuery = useQuery({
    queryKey,
    queryFn: () => apiGet<{ attachments: any[] }>(`/api/attachments?entityType=${entityType}&entityId=${entityId}`),
    enabled: entityId > 0,
  });
  const attachments = attachmentsQuery.data?.attachments ?? [];

  const refreshParents = () => {
    void queryClient.invalidateQueries({ queryKey });
    if (entityType === 'task') void queryClient.invalidateQueries({ queryKey: ['task', entityId] });
    if (entityType === 'event') void queryClient.invalidateQueries({ queryKey: ['event', entityId] });
    if (entityType === 'finance_entry') void queryClient.invalidateQueries({ queryKey: ['event-finance'] });
    onChanged?.();
  };

  const upload = async (file: File | null) => {
    if (!file) return;
    if (file.size === 0) {
      toast.error('Le fichier sélectionné est vide.');
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('entityType', entityType);
      fd.append('entityId', String(entityId));
      fd.append('file', file);
      const res = await apiUpload<{ attachments: any[] }>('/api/attachments', fd);
      queryClient.setQueryData(queryKey, res);
      toast.success(`Fichier « ${file.name} » ajouté.`);
      refreshParents();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const remove = async (attachment: any) => {
    if (!window.confirm(`Supprimer définitivement le fichier « ${attachment.file.originalName} » ?`)) return;
    setDeletingId(attachment.id);
    try {
      const res = await apiDelete<{ attachments: any[] }>(`/api/attachments/${attachment.id}`);
      queryClient.setQueryData(queryKey, res);
      toast.success('Fichier supprimé.');
      refreshParents();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className={`attachments ${compact ? 'attachments-compact' : ''}`}>
      <div className="attachments-head">
        <span className="attachments-count">
          <Paperclip size={14} /> {attachments.length} document{attachments.length > 1 ? 's' : ''}
        </span>
        {canManage && (
          <>
            <input
              ref={inputRef}
              type="file"
              className="hidden"
              onChange={(e) => void upload(e.target.files?.[0] ?? null)}
              aria-label="Choisir un fichier à joindre"
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => inputRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
              {uploading ? 'Envoi…' : 'Joindre un fichier'}
            </button>
          </>
        )}
      </div>
      {attachmentsQuery.isLoading ? (
        <div className="row small muted" style={{ padding: '8px 0' }}>
          <Loader2 size={14} className="spin" /> Chargement des documents…
        </div>
      ) : attachments.length === 0 ? (
        <EmptyState
          compact
          icon={<Paperclip size={19} />}
          title="Aucun document joint"
          description={canManage ? 'Ajoutez un fichier (25 Mo maximum).' : 'Aucun fichier n’a encore été partagé.'}
        />
      ) : (
        <ul className="attachment-list">
          {attachments.map((att) => (
            <li key={att.id} className="attachment-item">
              <span className="attachment-icon">{iconForMime(att.file.mimeType)}</span>
              <div className="grow">
                <div className="attachment-name break-word">{att.file.originalName}</div>
                <div className="small muted">
                  {fileSize(att.file.size)}
                  {att.uploadedBy ? ` · ${fullName(att.uploadedBy)}` : ''} · {formatDate(att.createdAt)}
                </div>
              </div>
              <a
                className="icon-btn"
                href={att.file.url}
                title="Télécharger"
                aria-label={`Télécharger ${att.file.originalName}`}
              >
                <Download size={16} />
              </a>
              {canManage && (
                <button
                  type="button"
                  className="icon-btn danger"
                  title="Supprimer"
                  aria-label={`Supprimer ${att.file.originalName}`}
                  onClick={() => void remove(att)}
                  disabled={deletingId === att.id}
                >
                  {deletingId === att.id ? <Loader2 size={15} className="spin" /> : <Trash2 size={16} />}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
