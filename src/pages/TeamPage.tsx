import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, ScrollText, UserCheck, UserPlus, UserX } from 'lucide-react';
import { apiGet, apiPatch, apiPost, errorMessage } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { FormModal, type FieldDef, type FormValues } from '../components/FormModal';
import { Avatar, Badge, Button, Card, ErrorState, IconButton, LoadingBlock, PageHeader } from '../components/ui';

export type Responsibility = { label: string; isSupport: boolean };

type Member = {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  bio: string | null;
  title: string;
  status: 'active' | 'disabled';
  responsibilities: Responsibility[];
  openTasks: number;
};

const splitLabels = (text: string) => text.split(',').map((s) => s.trim()).filter(Boolean);

function toPayload(v: FormValues) {
  return {
    firstName: v.firstName,
    lastName: v.lastName,
    email: v.email,
    phone: v.phone || null,
    bio: v.bio || null,
    title: v.title,
    responsibilities: [
      ...splitLabels(v.main).map((label) => ({ label, isSupport: false })),
      ...splitLabels(v.support).map((label) => ({ label, isSupport: true })),
    ],
  };
}

export default function TeamPage() {
  const { user: me, refresh } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Member | 'new' | null>(null);
  const query = useQuery({ queryKey: ['users'], queryFn: () => apiGet<{ users: Member[] }>('/api/users') });
  const members = query.data?.users ?? [];
  const reload = () =>
    Promise.all([queryClient.invalidateQueries({ queryKey: ['users'] }), queryClient.invalidateQueries({ queryKey: ['user-options'] })]);

  const isNew = editing === 'new';
  const isSelf = !isNew && editing?.id === me?.id;
  const fields: FieldDef[] = [
    { name: 'firstName', label: 'Prénom', required: true },
    { name: 'lastName', label: 'Nom' },
    ...(isNew || isSelf
      ? [{ name: 'email', label: 'E-mail de connexion', type: 'email' as const, required: true }]
      : []),
    { name: 'phone', label: 'Téléphone' },
    ...(isNew ? [{ name: 'password', label: 'Mot de passe provisoire', required: true, hint: '8 caractères, une lettre et un chiffre. Le membre le changera ensuite.' }] : []),
    { name: 'title', label: 'Pôle', placeholder: 'Ex. Booking DJ' },
    { name: 'main', label: 'Responsabilités', hint: 'Séparées par des virgules.', full: true },
    { name: 'support', label: 'En appui sur', hint: 'Séparées par des virgules.', full: true },
    { name: 'bio', label: 'Compétences / à propos', type: 'textarea' },
  ];

  const initial: FormValues =
    editing && editing !== 'new'
      ? {
          firstName: editing.firstName,
          lastName: editing.lastName,
          email: editing.email,
          phone: editing.phone ?? '',
          bio: editing.bio ?? '',
          title: editing.title,
          main: editing.responsibilities.filter((r) => !r.isSupport).map((r) => r.label).join(', '),
          support: editing.responsibilities.filter((r) => r.isSupport).map((r) => r.label).join(', '),
        }
      : { firstName: '', lastName: '', email: '', phone: '', bio: '', title: '', main: '', support: '', password: '' };

  const toggle = async (member: Member) => {
    const status = member.status === 'active' ? 'disabled' : 'active';
    if (status === 'disabled' && !window.confirm(`Désactiver le compte de ${member.firstName} ? Ses données sont conservées.`)) return;
    try {
      await apiPatch(`/api/users/${member.id}`, { status });
      await reload();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <>
      <PageHeader
        title="Équipe"
        actions={
          <>
            <Link to="/journal" className="btn btn-ghost">
              <ScrollText size={16} /> Journal
            </Link>
            <Button variant="secondary" icon={<UserPlus size={16} />} onClick={() => setEditing('new')}>
              Ajouter un membre
            </Button>
          </>
        }
      />
      {query.isLoading && <LoadingBlock />}
      {query.isError && <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />}
      <div className="nc-grid">
        {members.map((m) => (
          <Card key={m.id} className={`nc-card ${m.status === 'disabled' ? 'nc-off' : ''}`}>
            <div className="row" style={{ gap: 12 }}>
              <Avatar id={m.id} firstName={m.firstName} lastName={m.lastName} size="lg" />
              <div className="grow">
                <Link to={`/profil/${m.id}`} className="nc-title">
                  {m.firstName} {m.lastName}
                </Link>
                <div className="small muted">{m.title || 'Pas encore de pôle'}</div>
              </div>
              <IconButton label={`Modifier ${m.firstName}`} onClick={() => setEditing(m)}>
                <Pencil size={14} />
              </IconButton>
              {m.id !== me?.id && (
                <IconButton label={m.status === 'active' ? `Désactiver ${m.firstName}` : `Réactiver ${m.firstName}`} onClick={() => void toggle(m)}>
                  {m.status === 'active' ? <UserX size={14} /> : <UserCheck size={14} />}
                </IconButton>
              )}
            </div>
            <div className="row-wrap" style={{ gap: 6 }}>
              {m.responsibilities.map((r) => (
                <Badge key={r.label} tone={r.isSupport ? 'outline' : 'teal'}>
                  {r.isSupport ? `Appui : ${r.label}` : r.label}
                </Badge>
              ))}
              {!m.responsibilities.length && <span className="small muted">Aucune responsabilité attribuée</span>}
            </div>
            <Link to={`/taches?assigneeId=${m.id}`} className="small">
              {m.openTasks} tâche{m.openTasks > 1 ? 's' : ''} à faire
            </Link>
          </Card>
        ))}
      </div>
      <FormModal
        open={editing !== null}
        title={isNew ? 'Nouveau membre' : 'Modifier le profil'}
        fields={fields}
        initial={initial}
        onClose={() => setEditing(null)}
        onSubmit={async (v) => {
          if (isNew) await apiPost('/api/users', { ...toPayload(v), password: v.password });
          else {
            const body = toPayload(v) as Record<string, unknown>;
            if (!isSelf) delete body.email;
            await apiPatch(`/api/users/${(editing as Member).id}`, body);
            if (isSelf) await refresh();
          }
          await reload();
        }}
      />
    </>
  );
}
