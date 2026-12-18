import { useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronRight,
  Download,
  File,
  FileArchive,
  FileAudio,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  LayoutGrid,
  List,
  Pencil,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiUpload, errorMessage } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Button, EmptyState, ErrorState, LoadingBlock, Modal } from './ui';
import { DOCUMENT_CATEGORIES, labelFor } from '../../shared/permissions';

export type LibraryDoc = {
  id: number;
  title: string;
  description: string;
  category: string;
  createdAt: string;
  updatedAt: string;
  file: { id: number; originalName: string; mimeType: string; size: number; url: string };
  uploadedBy: { id: number; firstName: string; lastName: string } | null;
};

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

function fileKind(doc: LibraryDoc): { icon: ReactNode; tone: string; ext: string } {
  const mime = doc.file.mimeType;
  const ext = (doc.file.originalName.split('.').pop() ?? '').slice(0, 4).toUpperCase();
  if (mime.startsWith('image/')) return { icon: <FileImage size={30} />, tone: 'img', ext };
  if (mime.startsWith('video/')) return { icon: <FileVideo size={30} />, tone: 'vid', ext };
  if (mime.startsWith('audio/')) return { icon: <FileAudio size={30} />, tone: 'aud', ext };
  if (mime === 'application/pdf') return { icon: <FileText size={30} />, tone: 'pdf', ext: 'PDF' };
  if (/sheet|excel|csv/.test(mime)) return { icon: <FileSpreadsheet size={30} />, tone: 'xls', ext };
  if (/zip|compressed|tar|rar/.test(mime)) return { icon: <FileArchive size={30} />, tone: 'zip', ext };
  if (/word|text|document|rtf/.test(mime)) return { icon: <FileText size={30} />, tone: 'doc', ext };
  return { icon: <File size={30} />, tone: 'other', ext };
}

const sizeLabel = (bytes: number) =>
  bytes < 1024 ? `${bytes} o` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} Ko` : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('fr-CH', { day: 'numeric', month: 'short' });
const stem = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || name;

/** Aperçu : miniature pour les images, sinon une icône colorée selon le type. */
function Thumb({ doc, large = false }: { doc: LibraryDoc; large?: boolean }) {
  const kind = fileKind(doc);
  const [broken, setBroken] = useState(false);
  if (kind.tone === 'img' && !broken) {
    return (
      <span className={`fb-thumb fb-thumb-img ${large ? 'fb-thumb-lg' : ''}`}>
        <img src={doc.file.url} alt="" loading="lazy" onError={() => setBroken(true)} />
      </span>
    );
  }
  return (
    <span className={`fb-thumb fb-tone-${kind.tone} ${large ? 'fb-thumb-lg' : ''}`}>
      {kind.icon}
      {kind.ext && <b>{kind.ext}</b>}
    </span>
  );
}

/**
 * Les fichiers du collectif, rangés en dossiers comme sur un Mac :
 * on glisse un fichier pour l'ajouter, on touche pour l'ouvrir.
 */
export function FileBrowser() {
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [open, setOpen] = useState<LibraryDoc | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  const query = useQuery({ queryKey: ['library'], queryFn: () => apiGet<{ documents: LibraryDoc[]; canManage: boolean }>('/api/library') });
  const canManage = query.data?.canManage ?? can('resources.manage');
  const docs = query.data?.documents ?? [];

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const d of docs) map[d.category] = (map[d.category] ?? 0) + 1;
    return map;
  }, [docs]);

  const term = search.trim().toLowerCase();
  const shown = docs.filter((d) => (folder ? d.category === folder : true) && (!term || `${d.title} ${d.file.originalName}`.toLowerCase().includes(term)));
  const atRoot = folder === null && !term;

  const uploadFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length || !canManage) return;
    for (const file of list) {
      if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
        toast.error(`« ${file.name} » : ${file.size === 0 ? 'fichier vide' : 'trop lourd (25 Mo max)'}.`);
        continue;
      }
      setUploading((u) => [...u, file.name]);
      try {
        const form = new FormData();
        form.append('title', stem(file.name).slice(0, 160));
        form.append('description', '');
        form.append('category', folder ?? (file.type.startsWith('image/') ? 'visual' : 'other'));
        form.append('file', file);
        await apiUpload('/api/library', form);
      } catch (err) {
        toast.error(`« ${file.name} » : ${errorMessage(err)}`);
      } finally {
        setUploading((u) => u.filter((n) => n !== file.name));
      }
    }
    await queryClient.invalidateQueries({ queryKey: ['library'] });
    toast.success(list.length > 1 ? 'Fichiers ajoutés.' : 'Fichier ajouté.');
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) void uploadFiles(e.dataTransfer.files);
  };

  const update = async (doc: LibraryDoc, patch: Partial<Pick<LibraryDoc, 'title' | 'category'>>) => {
    try {
      const res = await apiPatch<{ document: LibraryDoc }>(`/api/library/${doc.id}`, { title: doc.title, description: doc.description, category: doc.category, ...patch });
      await queryClient.invalidateQueries({ queryKey: ['library'] });
      setOpen(res?.document ?? { ...doc, ...patch });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const remove = async (doc: LibraryDoc) => {
    if (!window.confirm(`Supprimer « ${doc.title} » ?`)) return;
    try {
      await apiDelete(`/api/library/${doc.id}`);
      await queryClient.invalidateQueries({ queryKey: ['library'] });
      setOpen(null);
      toast.success('Fichier supprimé.');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <div
      className={`fb ${dragging ? 'fb-dragging' : ''}`}
      onDragOver={(e) => {
        if (!canManage) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <div className="fb-bar">
        {folder ? (
          <nav className="fb-path" aria-label="Emplacement">
            <button type="button" onClick={() => setFolder(null)}>
              Fichiers
            </button>
            <ChevronRight size={15} aria-hidden="true" />
            <span className="current">{labelFor(DOCUMENT_CATEGORIES, folder)}</span>
          </nav>
        ) : (
          <span />
        )}
        <div className="fb-tools">
          <label className="fb-search">
            <Search size={15} />
            <input placeholder="Chercher" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Chercher un fichier" />
          </label>
          <div className="view-switch" role="group" aria-label="Affichage">
            <button type="button" className={view === 'grid' ? 'active' : ''} aria-pressed={view === 'grid'} aria-label="Icônes" onClick={() => setView('grid')}>
              <LayoutGrid size={15} />
            </button>
            <button type="button" className={view === 'list' ? 'active' : ''} aria-pressed={view === 'list'} aria-label="Liste" onClick={() => setView('list')}>
              <List size={15} />
            </button>
          </div>
          {canManage && (
            <Button icon={<Upload size={16} />} onClick={() => inputRef.current?.click()}>
              Importer
            </Button>
          )}
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) void uploadFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {uploading.length > 0 && (
        <div className="fb-uploading" role="status">
          <span className="fb-spinner" /> Envoi de {uploading.length} fichier{uploading.length > 1 ? 's' : ''}…
        </div>
      )}

      {query.isLoading ? (
        <LoadingBlock />
      ) : query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : (
        <>
          {atRoot && (
            <section className="fb-folders" aria-label="Dossiers">
              {DOCUMENT_CATEGORIES.map((c) => (
                <button key={c.value} type="button" className="fb-folder" onClick={() => setFolder(c.value)}>
                  <Folder size={40} strokeWidth={1.4} />
                  <span>{c.label}</span>
                  <small>{counts[c.value] ?? 0}</small>
                </button>
              ))}
            </section>
          )}
          {atRoot && docs.length > 0 && <h2 className="fb-section">Récents</h2>}
          {shown.length === 0 && !atRoot ? (
            <EmptyState art="platine" title={term ? 'Rien trouvé' : 'Dossier vide'} />
          ) : docs.length === 0 ? (
            <div className="fb-drop-hint">
              <Upload size={22} />
              <span>{canManage ? 'Glisse des fichiers ici ou touche « Importer »' : 'Aucun fichier pour l’instant'}</span>
            </div>
          ) : view === 'grid' ? (
            <div className="fb-grid">
              {(atRoot ? shown.slice(0, 12) : shown).map((d) => (
                <button key={d.id} type="button" className="fb-item" onClick={() => setOpen(d)}>
                  <Thumb doc={d} />
                  <span className="fb-name">{d.title}</span>
                  <small>
                    {sizeLabel(d.file.size)} · {dayLabel(d.createdAt)}
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <div className="fb-list" role="list">
              {(atRoot ? shown.slice(0, 12) : shown).map((d) => (
                <button key={d.id} type="button" role="listitem" className="fb-row" onClick={() => setOpen(d)}>
                  <Thumb doc={d} />
                  <span className="fb-name">{d.title}</span>
                  <small className="fb-row-folder">{labelFor(DOCUMENT_CATEGORIES, d.category)}</small>
                  <small>{sizeLabel(d.file.size)}</small>
                  <small>{dayLabel(d.createdAt)}</small>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {dragging && (
        <div className="fb-drop" aria-hidden="true">
          <Upload size={28} />
          Lâche pour ajouter{folder ? ` dans ${labelFor(DOCUMENT_CATEGORIES, folder)}` : ''}
        </div>
      )}

      <Modal open={open !== null} onClose={() => (setOpen(null), setRenaming(null))} title={open?.title ?? ''} size="sm">
        {open && (
          <div className="fb-preview">
            <Thumb doc={open} large />
            <dl>
              <div>
                <dt>Fichier</dt>
                <dd>{open.file.originalName}</dd>
              </div>
              <div>
                <dt>Taille</dt>
                <dd>{sizeLabel(open.file.size)}</dd>
              </div>
              <div>
                <dt>Ajouté</dt>
                <dd>
                  {dayLabel(open.createdAt)}
                  {open.uploadedBy ? ` par ${open.uploadedBy.firstName}` : ''}
                </dd>
              </div>
              {canManage && (
                <div>
                  <dt>Dossier</dt>
                  <dd>
                    <select className="select" value={open.category} onChange={(e) => void update(open, { category: e.target.value })} aria-label="Dossier">
                      {DOCUMENT_CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </dd>
                </div>
              )}
            </dl>
            {renaming !== null && (
              <form
                className="fb-rename"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (renaming.trim().length >= 2) void update(open, { title: renaming.trim() }).then(() => setRenaming(null));
                }}
              >
                <input className="input" autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)} aria-label="Nouveau nom" />
                <Button type="submit" size="sm">
                  OK
                </Button>
              </form>
            )}
            <div className="fb-actions">
              <a className="btn btn-primary" href={open.file.url} download={open.file.originalName}>
                <Download size={16} /> Télécharger
              </a>
              {canManage && (
                <>
                  <Button variant="secondary" icon={<Pencil size={15} />} onClick={() => setRenaming(open.title)}>
                    Renommer
                  </Button>
                  <Button variant="danger" icon={<Trash2 size={15} />} onClick={() => void remove(open)} aria-label="Supprimer">
                    Supprimer
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
