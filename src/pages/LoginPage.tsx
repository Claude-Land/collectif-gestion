import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Eye, EyeOff, Lock, Mail } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiGet, errorMessage } from '../lib/api';
import { Avatar, Button, Field, Spinner } from '../components/ui';
import emblemUrl from '../assets/3d/embleme-880.webp';
import emblemSmallUrl from '../assets/3d/embleme-440.webp';
import wordmarkUrl from '../assets/wordmark.webp';

type DemoAccount = { label: string; name: string; email: string; password: string; role: string };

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
    <div className="nx-login">
      <section className="nx-login-visual" aria-hidden="true">
        <img className="nx-login-emblem" src={emblemUrl} srcSet={`${emblemSmallUrl} 440w, ${emblemUrl} 880w`} sizes="(max-width: 900px) 220px, 440px" alt="" />
      </section>

      <section className="nx-login-panel">
        <div className="nx-login-card">
          <img className="nx-login-word" src={wordmarkUrl} alt="NØCTRA" />
          {error && (
            <div className="form-error-banner" role="alert">
              {error}
            </div>
          )}
          <form className="login-form" onSubmit={submit} noValidate>
            <Field label="E-mail">
              <div className="input-with-icon">
                <Mail size={16} />
                <input
                  className="input"
                  type="email"
                  autoComplete="email"
                  placeholder="prenom@exemple.ch"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoFocus
                />
              </div>
            </Field>
            <Field label="Mot de passe">
              <div className="input-with-icon">
                <Lock size={16} />
                <input
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  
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
              {submitting ? 'Connexion…' : 'Entrer'}
            </Button>
          </form>

          {demoQuery.data?.enabled && demoQuery.data.accounts.length > 0 && (
            <div className="nx-demo">
              <span>Démo</span>
              {demoQuery.data.accounts.map((account, index) => (
                <button
                  key={account.email}
                  type="button"
                  onClick={() => void quickLogin(account)}
                  disabled={demoLoading !== null || submitting}
                  title={`${account.name} · ${account.role}`}
                >
                  {demoLoading === account.email ? (
                    <Spinner size={14} />
                  ) : (
                    <Avatar firstName={account.name.split(' ')[0]} lastName={account.name.split(' ').slice(1).join(' ')} id={index} size="sm" />
                  )}
                  {account.name.split(' ')[0]}
                </button>
              ))}
            </div>
          )}
          <p className="nx-login-foot">Mot de passe oublié ? Demande à l’admin du serveur.</p>
        </div>
      </section>
    </div>
  );
}
