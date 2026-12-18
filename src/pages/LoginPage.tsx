import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  CalendarCheck2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MessageSquareText,
  ShieldCheck,
  Sparkles,
  SquareCheckBig,
  Wallet,
  Boxes,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet, errorMessage } from '../lib/api';
import { Avatar, Button, Field, Spinner } from '../components/ui';

type DemoAccount = { label: string; name: string; email: string; password: string; role: string };

const FEATURES = [
  { icon: CalendarCheck2, label: 'Événements, phases et équipes' },
  { icon: SquareCheckBig, label: 'Tâches, Kanban et dépendances' },
  { icon: Boxes, label: 'Matériel, réservations et lieux' },
  { icon: Wallet, label: 'Budgets, dépenses et factures' },
  { icon: MessageSquareText, label: 'Messagerie, annonces et mentions' },
  { icon: ShieldCheck, label: 'Rôles et permissions sur mesure' },
];

export default function LoginPage() {
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from || '/';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [demoLoading, setDemoLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const demoQuery = useQuery({
    queryKey: ['demo-accounts'],
    queryFn: () => apiGet<{ enabled: boolean; accounts: DemoAccount[] }>('/api/auth/demo-accounts'),
    staleTime: Infinity,
  });

  if (loading) {
    return (
      <div className="centered-page">
        <Spinner size={28} />
      </div>
    );
  }
  if (user) return <Navigate to={from} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Renseignez votre adresse e-mail et votre mot de passe.');
      return;
    }
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const quickLogin = async (account: DemoAccount) => {
    setError(null);
    setDemoLoading(account.email);
    try {
      await login(account.email, account.password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDemoLoading(null);
    }
  };

  return (
    <div className="login-page">
      <section className="login-visual">
        <div className="login-brand">
          <div className="brand-mark">
            <Sparkles size={20} />
          </div>
          <span>Collectif</span>
        </div>
        <div className="login-hero">
          <span className="eyebrow">
            <Sparkles size={13} /> Espace de gestion interne
          </span>
          <h1>
            Tout votre collectif,
            <br />
            <em>au même endroit.</em>
          </h1>
          <p>
            Organisez vos événements, répartissez les tâches, suivez les budgets et coordonnez les équipes depuis un seul
            espace clair et fiable.
          </p>
          <div className="login-features">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <div className="login-feature" key={feature.label}>
                  <Icon size={16} />
                  <span>{feature.label}</span>
                </div>
              );
            })}
          </div>
        </div>
        <div className="login-foot">Accès réservé aux membres du collectif · Toutes les actions sont journalisées.</div>
      </section>

      <section className="login-panel">
        <div className="login-card">
          <h2>Connexion</h2>
          <p>Retrouvez vos événements, vos tâches et votre équipe.</p>
          {error && (
            <div className="form-error-banner" role="alert">
              {error}
            </div>
          )}
          <form className="login-form" onSubmit={submit} noValidate>
            <Field label="Adresse e-mail" required>
              <div className="input-with-icon">
                <Mail size={16} />
                <input
                  className="input"
                  type="email"
                  autoComplete="email"
                  placeholder="prenom@collectif.fr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoFocus
                />
              </div>
            </Field>
            <Field label="Mot de passe" required>
              <div className="input-with-icon">
                <Lock size={16} />
                <input
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Votre mot de passe"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="input-icon-btn"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                  title={showPassword ? 'Masquer' : 'Afficher'}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>
            <Button type="submit" size="lg" loading={submitting} icon={!submitting ? <ArrowRight size={17} /> : undefined}>
              {submitting ? 'Connexion…' : 'Se connecter'}
            </Button>
          </form>

          {demoQuery.data?.enabled && demoQuery.data.accounts.length > 0 && (
            <div className="demo-box">
              <div className="demo-box-title">Comptes de démonstration · connexion en un clic</div>
              <div className="demo-accounts">
                {demoQuery.data.accounts.map((account) => (
                  <button
                    key={account.email}
                    type="button"
                    className="demo-account"
                    onClick={() => void quickLogin(account)}
                    disabled={demoLoading !== null || submitting}
                  >
                    <Avatar
                      firstName={account.name.split(' ')[0]}
                      lastName={account.name.split(' ').slice(1).join(' ')}
                      id={account.email.length}
                      size="sm"
                    />
                    <span className="demo-account-info">
                      <strong>
                        {account.name} · {account.label}
                      </strong>
                      <span>
                        {account.email} — {account.password}
                      </span>
                    </span>
                    {demoLoading === account.email ? <Spinner size={16} /> : <ArrowRight size={15} className="muted" />}
                  </button>
                ))}
              </div>
              <p className="small muted mt-8" style={{ marginBottom: 0 }}>
                Ces comptes présentent les différents rôles et les droits associés. À désactiver en production
                (<code>DEMO_MODE=0</code>).
              </p>
            </div>
          )}
          <p className="login-note">Mot de passe oublié ? Contactez un administrateur du collectif.</p>
        </div>
      </section>
    </div>
  );
}
