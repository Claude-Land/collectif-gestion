import { useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Building2, Handshake, MapPin, Mic2, Sparkles, UserRound, Wrench } from 'lucide-react';
import { apiPost, errorMessage } from '../lib/api';
import { useToast } from '../context/ToastContext';
import { ChoiceGrid, Wizard, type WizardStep } from './Wizard';

type Kind = 'artiste' | 'agent' | 'lieu' | 'prestataire' | 'partenaire' | 'sponsor' | 'autre';

const KINDS: { value: Kind; label: string; hint: string; icon: ReactNode }[] = [
  { value: 'artiste', label: 'Un artiste ou DJ', hint: 'Pour le line-up', icon: <Mic2 size={20} /> },
  { value: 'lieu', label: 'Un lieu', hint: 'Club, salle, open air', icon: <MapPin size={20} /> },
  { value: 'prestataire', label: 'Un prestataire', hint: 'Son, lumière, sécu…', icon: <Wrench size={20} /> },
  { value: 'sponsor', label: 'Un sponsor', hint: 'Il nous soutient', icon: <Sparkles size={20} /> },
  { value: 'partenaire', label: 'Un partenaire', hint: 'Collectif, média…', icon: <Handshake size={20} /> },
  { value: 'agent', label: 'Un agent', hint: 'Il gère des artistes', icon: <Building2 size={20} /> },
  { value: 'autre', label: 'Quelqu’un d’autre', hint: 'Un contact utile', icon: <UserRound size={20} /> },
];

/** Les champs proposés dépendent de ce qu'on ajoute. */
const EXTRA: Record<Kind, { name: string; label: string; placeholder?: string; type?: string }[]> = {
  artiste: [
    { name: 'roleTitle', label: 'Son style', placeholder: 'Techno, house…' },
    { name: 'instagram', label: 'Instagram', placeholder: '@compte' },
    { name: 'soundcloud', label: 'SoundCloud', placeholder: 'Lien ou nom' },
  ],
  lieu: [
    { name: 'address', label: 'Adresse', placeholder: 'Rue, ville' },
    { name: 'capacity', label: 'Combien de personnes ?', placeholder: '300', type: 'number' },
    { name: 'instagram', label: 'Instagram', placeholder: '@compte' },
  ],
  prestataire: [
    { name: 'roleTitle', label: 'Ce qu’il fait', placeholder: 'Sono, lumières…' },
    { name: 'website', label: 'Site', placeholder: 'exemple.ch' },
  ],
  sponsor: [
    { name: 'website', label: 'Site', placeholder: 'exemple.ch' },
    { name: 'instagram', label: 'Instagram', placeholder: '@compte' },
  ],
  partenaire: [
    { name: 'website', label: 'Site', placeholder: 'exemple.ch' },
    { name: 'instagram', label: 'Instagram', placeholder: '@compte' },
  ],
  agent: [{ name: 'organisation', label: 'Son agence', placeholder: 'Nom de l’agence' }],
  autre: [{ name: 'roleTitle', label: 'Ce qu’il fait', placeholder: 'Photographe, graphiste…' }],
};

const ORGANISATIONS: Kind[] = ['lieu', 'prestataire', 'sponsor', 'partenaire'];

export function FicheWizard({ open, onClose, defaultKind }: { open: boolean; onClose: () => void; defaultKind?: string }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<Kind | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setKind(KINDS.some((k) => k.value === defaultKind) ? (defaultKind as Kind) : null);
    setValues({});
    setError(null);
  }, [open, defaultKind]);

  const set = (name: string) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [name]: e.target.value }));
  const input = (f: { name: string; label: string; placeholder?: string; type?: string }, autoFocus = false) => (
    <label key={f.name} className="wz-field">
      <span>{f.label}</span>
      <input
        className="input"
        type={f.type ?? 'text'}
        inputMode={f.type === 'number' ? 'numeric' : f.name === 'phone' ? 'tel' : undefined}
        placeholder={f.placeholder}
        value={values[f.name] ?? ''}
        onChange={set(f.name)}
        autoFocus={autoFocus}
      />
    </label>
  );

  const finish = async () => {
    if (!kind) return;
    setSaving(true);
    setError(null);
    try {
      await apiPost('/api/network', {
        name: (values.name ?? '').trim(),
        kind: ORGANISATIONS.includes(kind) ? 'organisation' : 'person',
        categories: [kind],
        organisation: values.organisation ?? '',
        roleTitle: values.roleTitle ?? '',
        email: values.email ?? '',
        phone: values.phone ?? '',
        instagram: values.instagram ?? '',
        soundcloud: values.soundcloud ?? '',
        website: values.website ?? '',
        address: values.address ?? '',
        capacity: values.capacity ? Number(values.capacity) : null,
        notes: values.notes ?? '',
        links: '',
      });
      await queryClient.invalidateQueries({ queryKey: ['network'] });
      toast.success('Ajouté au réseau !');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const steps: WizardStep[] = [
    {
      key: 'kind',
      title: 'Tu ajoutes qui ?',
      canNext: kind !== null,
      content: <ChoiceGrid columns={2} value={kind} onChange={setKind} options={KINDS} />,
    },
    {
      key: 'name',
      title: kind === 'lieu' ? 'Comment s’appelle le lieu ?' : kind === 'artiste' ? 'Son nom d’artiste ?' : 'Son nom ?',
      canNext: (values.name ?? '').trim().length >= 2,
      content: (
        <input
          className="input wz-big-input"
          autoFocus
          placeholder={kind === 'lieu' ? 'Ex. La Halle' : 'Ex. DJ Alpha'}
          value={values.name ?? ''}
          onChange={set('name')}
          aria-label="Nom"
        />
      ),
    },
  ];
  if (kind && EXTRA[kind].length) {
    steps.push({
      key: 'extra',
      title: kind === 'artiste' ? 'Où on peut l’écouter ?' : kind === 'lieu' ? 'C’est où, et c’est grand comment ?' : 'Quelques infos en plus',
      optional: true,
      content: <div className="wz-fields">{EXTRA[kind].map((f, i) => input(f, i === 0))}</div>,
    });
  }
  steps.push(
    {
      key: 'contact',
      title: 'Comment on le contacte ?',
      optional: true,
      content: (
        <div className="wz-fields">
          {input({ name: 'phone', label: 'Téléphone', placeholder: '+41 79 …' }, true)}
          {input({ name: 'email', label: 'E-mail', placeholder: 'nom@exemple.ch', type: 'email' })}
        </div>
      ),
    },
    {
      key: 'notes',
      title: 'Un truc à retenir ?',
      optional: true,
      content: (
        <textarea
          className="textarea"
          rows={4}
          autoFocus
          placeholder={kind === 'artiste' ? 'Ex. demande 400 CHF, dispo en février' : 'Ex. contact via Marc, préfère les messages'}
          value={values.notes ?? ''}
          onChange={set('notes')}
          aria-label="Notes"
        />
      ),
    },
  );

  return <Wizard open={open} onClose={onClose} title="Ajouter au réseau" steps={steps} onFinish={finish} finishLabel="Ajouter" saving={saving} error={error} />;
}
