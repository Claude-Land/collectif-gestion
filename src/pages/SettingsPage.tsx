import { useRef, useState, type ChangeEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  Database,
  Download,
  FileArchive,
  FileText,
  HardDrive,
  History,
  Lock,
  Package,
  Paperclip,
  RefreshCw,
  ShieldCheck,
  Upload,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
} from '../components/ui';
import { apiGet, apiUpload, errorMessage } from '../lib/api';
import { fileSize, formatDateTime } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import '../styles-admin.css';

type BackupInfo = { name: string; size: number; createdAt: string };

type AdminStats = {
  counts: {
    users: number;
    roles: number;
    events: number;
    tasks: number;
    resources: number;
    financeEntries: number;
    files: number;
  };
  storage: { databaseBytes: number; uploadsBytes: number };
  databaseOpen: boolean;
  recentBackups: BackupInfo[];
};

const MAX_RESTORE_BYTES = 200 * 1024 * 1024;

export default function SettingsPage() {
  const { refresh } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  const statsQuery = useQuery({
    queryKey: ['admin-stats'],
    queryFn: () => apiGet<AdminStats>('/api/admin/stats'),
  });

  // ------------------------------ Sauvegarde ------------------------------
  const [downloading, setDownloading] = useState(false);

  async function handleBackupDownload() {
    setDownloading(true);
    try {
      const res = await fetch('/api/admin/backup', {
        method: 'GET',
        credentials: 'same-origin',
        headers: { 'X-Requested-With': 'collectif-app' },
      });
      if (!res.ok) {
        if (res.status === 401) {
          window.dispatchEvent(new Event('app:unauthorized'));
        }
        let message = 'Téléchargement de la sauvegarde impossible.';
        try {
          const data = await res.json();
          if (data && typeof data.error === 'string') message = data.error;
        } catch {
          // Réponse non JSON
        }
        throw new Error(message);
      }
      const blob = await res.blob();
      if (blob.size === 0) throw new Error('La sauvegarde générée est vide.');
      const disposition = res.headers.get('content-disposition') ?? '';
      const match = /filename="?([^";\r\n]+)"?/i.exec(disposition);
      const filename = match && match[1] ? decodeURIComponent(match[1]) : `sauvegarde-collectif-${new Date().toISOString().slice(0, 10)}.zip`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast.success(`Sauvegarde téléchargée (${fileSize(blob.size)}).`);
      await queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDownloading(false);
    }
  }

  // ------------------------------ Restauration ------------------------------
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreSuccess, setRestoreSuccess] = useState<string | null>(null);

  function clearSelectedFile() {
    setBackupFile(null);
    setConfirmed(false);
    if (inputRef.current) inputRef.current.value = '';
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setRestoreError(null);
    setRestoreSuccess(null);
    setConfirmed(false);
    if (!file) {
      setBackupFile(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setRestoreError('Le fichier sélectionné doit être une archive ZIP générée par l’application.');
      setBackupFile(null);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    if (file.size > MAX_RESTORE_BYTES) {
      setRestoreError('Ce fichier dépasse la taille maximale autorisée pour une restauration (200 Mo).');
      setBackupFile(null);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    setBackupFile(file);
  }

  async function handleRestore() {
    if (!backupFile) {
      setRestoreError('Sélectionnez d’abord une archive ZIP de sauvegarde.');
      return;
    }
    if (!confirmed) {
      setRestoreError('Cochez la case de confirmation avant de lancer la restauration.');
      return;
    }
    const ok = window.confirm(
      'Dernière confirmation : la restauration va remplacer TOUTES les données actuelles (membres, événements, tâches, ressources, finances, messages et fichiers) par le contenu de cette sauvegarde.\n\nUne copie de sécurité de l’état actuel sera créée automatiquement. Continuer ?',
    );
    if (!ok) return;

    setRestoring(true);
    setRestoreError(null);
    setRestoreSuccess(null);
    try {
      const formData = new FormData();
      formData.append('backup', backupFile);
      const result = await apiUpload<{ ok: boolean; safetyBackup: string }>('/api/admin/restore', formData, 'POST');
      setRestoreSuccess(result.safetyBackup);
      clearSelectedFile();
      toast.success('Sauvegarde restaurée. Les données ont été remplacées.');
      await queryClient.invalidateQueries();
      await refresh();
    } catch (error) {
      const message = errorMessage(error);
      setRestoreError(message);
      toast.error(message);
    } finally {
      setRestoring(false);
    }
  }

  const stats = statsQuery.data;
  const totalBytes = stats ? stats.storage.databaseBytes + stats.storage.uploadsBytes : 0;

  return (
    <div className="page">
      <PageHeader
        title="Paramètres & données"
        subtitle="Surveillez le contenu de la base, téléchargez des sauvegardes complètes et restaurez l’espace du collectif en cas de besoin."
        actions={
          <Button
            variant="secondary"
            icon={<RefreshCw size={16} />}
            loading={statsQuery.isFetching && !statsQuery.isLoading}
            onClick={() => statsQuery.refetch()}
          >
            Actualiser
          </Button>
        }
      />

      {statsQuery.isLoading && (
        <Card>
          <LoadingBlock label="Chargement des statistiques…" />
        </Card>
      )}

      {statsQuery.isError && (
        <Card>
          <ErrorState message={errorMessage(statsQuery.error)} onRetry={() => statsQuery.refetch()} />
        </Card>
      )}

      {stats && (
        <>
          <div className="adm-metrics-grid">
            <Card className="adm-metric-card">
              <div className="adm-stat-icon adm-icon-green">
                <Users size={19} />
              </div>
              <div>
                <div className="adm-stat-value">{stats.counts.users}</div>
                <div className="adm-stat-label">Membres</div>
              </div>
            </Card>
            <Card className="adm-metric-card">
              <div className="adm-stat-icon adm-icon-purple">
                <ShieldCheck size={19} />
              </div>
              <div>
                <div className="adm-stat-value">{stats.counts.roles}</div>
                <div className="adm-stat-label">Rôles</div>
              </div>
            </Card>
            <Card className="adm-metric-card">
              <div className="adm-stat-icon adm-icon-blue">
                <CalendarDays size={19} />
              </div>
              <div>
                <div className="adm-stat-value">{stats.counts.events}</div>
                <div className="adm-stat-label">Événements</div>
              </div>
            </Card>
            <Card className="adm-metric-card">
              <div className="adm-stat-icon adm-icon-amber">
                <CheckSquare size={19} />
              </div>
              <div>
                <div className="adm-stat-value">{stats.counts.tasks}</div>
                <div className="adm-stat-label">Tâches</div>
              </div>
            </Card>
            <Card className="adm-metric-card">
              <div className="adm-stat-icon adm-icon-teal">
                <Package size={19} />
              </div>
              <div>
                <div className="adm-stat-value">{stats.counts.resources}</div>
                <div className="adm-stat-label">Matériels</div>
              </div>
            </Card>
            <Card className="adm-metric-card">
              <div className="adm-stat-icon adm-icon-green">
                <Wallet size={19} />
              </div>
              <div>
                <div className="adm-stat-value">{stats.counts.financeEntries}</div>
                <div className="adm-stat-label">Écritures financières</div>
              </div>
            </Card>
            <Card className="adm-metric-card">
              <div className="adm-stat-icon adm-icon-blue">
                <Paperclip size={19} />
              </div>
              <div>
                <div className="adm-stat-value">{stats.counts.files}</div>
                <div className="adm-stat-label">Fichiers stockés</div>
              </div>
            </Card>
            <Card className="adm-metric-card">
              <div className="adm-stat-icon adm-icon-purple">
                <HardDrive size={19} />
              </div>
              <div>
                <div className="adm-stat-value">{fileSize(totalBytes)}</div>
                <div className="adm-stat-label">
                  Stockage · base {fileSize(stats.storage.databaseBytes)} · fichiers {fileSize(stats.storage.uploadsBytes)}
                </div>
              </div>
            </Card>
          </div>

          <div className="adm-storage-strip">
            <span className="row-wrap">
              <Database size={16} />
              <strong>Base de données :</strong> {fileSize(stats.storage.databaseBytes)}
              {stats.databaseOpen ? (
                <Badge tone="green" dot>
                  Ouverte et opérationnelle
                </Badge>
              ) : (
                <Badge tone="amber" dot>
                  État à vérifier
                </Badge>
              )}
            </span>
            <span className="muted small">
              Fichiers téléversés : {fileSize(stats.storage.uploadsBytes)} · Dernière actualisation : {formatDateTime(new Date().toISOString())}
            </span>
          </div>

          <div className="adm-settings-grid mt-16">
            {/* ------------------------------ Colonne sauvegarde ------------------------------ */}
            <div className="stack">
              <Card>
                <div className="card-head">
                  <h2 className="row">
                    <Download size={18} /> Sauvegarde complète
                  </h2>
                </div>
                <div className="card-body stack-sm">
                  <p>
                    Générez une archive ZIP cohérente de tout l’espace du collectif. Vous pouvez la conserver hors du serveur
                    et l’utiliser plus tard pour restaurer les données.
                  </p>
                  <ul className="adm-check-list">
                    <li>
                      <CheckCircle2 size={15} /> Un instantané cohérent de la base de données SQLite (même pendant l’activité).
                    </li>
                    <li>
                      <CheckCircle2 size={15} /> Tous les fichiers téléversés : documents d’événements, tâches, factures et
                      bibliothèque partagée.
                    </li>
                    <li>
                      <CheckCircle2 size={15} /> Un manifeste JSON (version, date, nombre de fichiers) pour vérifier l’archive.
                    </li>
                  </ul>
                  <div className="mt-8">
                    <Button icon={<Download size={16} />} loading={downloading} onClick={handleBackupDownload}>
                      Télécharger la sauvegarde complète
                    </Button>
                  </div>
                  <p className="muted small">
                    Le téléchargement est enregistré dans le journal d’activité. Pensez à sauvegarder régulièrement et à
                    conserver au moins une copie en dehors du serveur.
                  </p>
                </div>
              </Card>

              <Card>
                <div className="card-head">
                  <h2 className="row">
                    <History size={18} /> Sauvegardes de sécurité récentes
                  </h2>
                  <Badge tone="neutral">{stats.recentBackups.length}</Badge>
                </div>
                {stats.recentBackups.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<FileArchive size={20} />}
                    title="Aucune copie de sécurité enregistrée"
                    description="Une copie ZIP complète est créée automatiquement sur le serveur avant chaque restauration. Elle apparaîtra ici."
                  />
                ) : (
                  <div className="table-wrap">
                    <table className="table adm-backup-table">
                      <thead>
                        <tr>
                          <th>Archive de sécurité</th>
                          <th>Taille</th>
                          <th>Créée le</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.recentBackups.map((backup) => (
                          <tr key={backup.name}>
                            <td>
                              <span className="row">
                                <FileArchive size={15} />
                                <span className="break-word">{backup.name}</span>
                              </span>
                            </td>
                            <td className="nowrap">{fileSize(backup.size)}</td>
                            <td className="nowrap">{formatDateTime(backup.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="adm-table-note">
                  Ces copies sont conservées dans le dossier de sauvegardes du serveur et ne sont pas téléchargeables depuis
                  l’interface. Téléchargez une sauvegarde complète pour en conserver une copie externe.
                </div>
              </Card>
            </div>

            {/* ------------------------------ Colonne restauration ------------------------------ */}
            <div className="stack">
              <Card>
                <div className="card-head">
                  <h2 className="row">
                    <Upload size={18} /> Restaurer une sauvegarde
                  </h2>
                </div>
                <div className="card-body stack-sm">
                  <div className="adm-warning-box" role="note">
                    <AlertTriangle size={19} />
                    <div>
                      <strong>Opération sensible et irréversible depuis l’interface.</strong>
                      <p>
                        La restauration remplace <strong>toutes les données actuelles</strong> : membres, rôles, événements,
                        tâches, messages, ressources, finances et fichiers. Une copie de sécurité complète de l’état actuel
                        est créée automatiquement sur le serveur avant le remplacement.
                      </p>
                    </div>
                  </div>

                  {restoreError && (
                    <div className="form-error-banner" role="alert">
                      {restoreError}
                    </div>
                  )}

                  {restoreSuccess && (
                    <div className="adm-success-box" role="status">
                      <CheckCircle2 size={19} />
                      <div>
                        <strong>Sauvegarde restaurée avec succès.</strong>
                        <p>
                          Les données ont été remplacées par le contenu de l’archive. Une copie de sécurité de l’état précédent
                          a été enregistrée sur le serveur sous le nom <code>{restoreSuccess}</code>.
                        </p>
                        <p>
                          Si votre session n’est plus reconnue, reconnectez-vous. Les utilisateurs présents dans la sauvegarde
                          retrouvent leurs accès d’origine.
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="field">
                    <span className="field-label">Archive de sauvegarde (.zip)</span>
                    <input
                      ref={inputRef}
                      className="input adm-file-input"
                      type="file"
                      accept=".zip,application/zip"
                      onChange={handleFileChange}
                      disabled={restoring}
                      aria-label="Choisir une archive de sauvegarde ZIP"
                    />
                    <span className="field-hint">
                      Sélectionnez une sauvegarde générée par Collectif (taille maximale : 200 Mo).
                    </span>
                  </div>

                  {backupFile && (
                    <div className="adm-file-row">
                      <FileArchive size={18} />
                      <div className="grow">
                        <div className="strong break-word">{backupFile.name}</div>
                        <div className="muted small">{fileSize(backupFile.size)}</div>
                      </div>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={clearSelectedFile}
                        disabled={restoring}
                        aria-label="Retirer le fichier sélectionné"
                        title="Retirer le fichier"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  )}

                  <label className={`check adm-confirm-check ${!backupFile ? 'check-disabled' : ''}`}>
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                      disabled={!backupFile || restoring}
                    />
                    <span>
                      Je comprends que cette opération remplace toutes les données actuelles et je souhaite restaurer cette
                      sauvegarde.
                    </span>
                  </label>

                  <div className="mt-8">
                    <Button
                      variant="danger"
                      icon={<Upload size={16} />}
                      loading={restoring}
                      disabled={!backupFile || !confirmed}
                      onClick={handleRestore}
                    >
                      Restaurer cette sauvegarde
                    </Button>
                  </div>
                  <p className="muted small">
                    La restauration vérifie l’intégrité de la base et des liens avant de remplacer quoi que ce soit. En cas
                    d’archive invalide, aucune donnée n’est modifiée.
                  </p>
                </div>
              </Card>

              <Card>
                <div className="card-head">
                  <h2 className="row">
                    <ShieldCheck size={18} /> Bonnes pratiques de sécurité
                  </h2>
                </div>
                <div className="card-body">
                  <ul className="adm-security-list">
                    <li>
                      <div className="adm-security-icon">
                        <Lock size={16} />
                      </div>
                      <div>
                        <strong>Mots de passe robustes</strong>
                        <p>8 caractères minimum, avec lettres et chiffres. Chaque membre peut changer le sien depuis son profil.</p>
                      </div>
                    </li>
                    <li>
                      <div className="adm-security-icon">
                        <ShieldCheck size={16} />
                      </div>
                      <div>
                        <strong>Sessions protégées</strong>
                        <p>
                          Les sessions utilisent un cookie HttpOnly et SameSite. En production derrière HTTPS, activez le cookie
                          sécurisé (<code>COOKIE_SECURE=1</code>).
                        </p>
                      </div>
                    </li>
                    <li>
                      <div className="adm-security-icon">
                        <FileText size={16} />
                      </div>
                      <div>
                        <strong>Journalisation</strong>
                        <p>
                          Les actions sensibles (rôles, membres, suppressions, sauvegardes, restaurations) sont enregistrées dans
                          le journal d’activité.
                        </p>
                      </div>
                    </li>
                    <li>
                      <div className="adm-security-icon">
                        <Database size={16} />
                      </div>
                      <div>
                        <strong>Sauvegardes régulières</strong>
                        <p>
                          Téléchargez une sauvegarde avant toute opération importante et conservez une copie chiffrée hors du
                          serveur.
                        </p>
                      </div>
                    </li>
                  </ul>
                </div>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
