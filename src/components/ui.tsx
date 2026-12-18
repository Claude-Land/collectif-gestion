import { Children, Fragment, isValidElement, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Inbox, Loader2, MoreHorizontal, RefreshCw, X } from 'lucide-react';
import { avatarTone, fullName, initialsOf } from '../lib/format';
import platineUrl from '../assets/3d/platine-320.webp';
import enceinteUrl from '../assets/3d/enceinte-320.webp';
import ideeUrl from '../assets/3d/idee-320.webp';
import eyeGold480 from '../assets/3d/oeil-or-480.webp';
import eyeGold160 from '../assets/3d/oeil-or-160.webp';
import eyeBlue480 from '../assets/3d/oeil-bleu-480.webp';
import eyeBlue160 from '../assets/3d/oeil-bleu-160.webp';

// ------------------------------ Boutons ------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost' | 'subtle';
type ButtonSize = 'sm' | 'md' | 'lg';

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  children,
  className = '',
  disabled,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}) {
  return (
    <button type={type} className={`btn btn-${variant} btn-${size} ${className}`} disabled={disabled || loading} {...rest}>
      {loading ? <Loader2 size={16} className="spin" /> : icon}
      {children}
    </button>
  );
}

export function IconButton({ label, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" className={`icon-btn ${className}`} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

// ------------------------------ Avatars & badges ------------------------------

export function Avatar({
  firstName,
  lastName,
  id,
  size = 'md',
}: {
  firstName?: string | null;
  lastName?: string | null;
  id?: number | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
}) {
  return (
    <span className={`avatar avatar-${size} ${avatarTone(id)}`} title={fullName({ firstName, lastName })} aria-hidden="true">
      {initialsOf(firstName, lastName)}
    </span>
  );
}

export function AvatarStack({
  users,
  max = 4,
  size = 'sm',
}: {
  users: { id: number; firstName: string; lastName: string }[];
  max?: number;
  size?: 'xs' | 'sm' | 'md';
}) {
  const shown = users.slice(0, max);
  const extra = users.length - shown.length;
  return (
    <span className="avatar-stack">
      {shown.map((u) => (
        <Avatar key={u.id} id={u.id} firstName={u.firstName} lastName={u.lastName} size={size} />
      ))}
      {extra > 0 && <span className={`avatar avatar-${size} avatar-more`}>+{extra}</span>}
    </span>
  );
}

type BadgeTone = 'neutral' | 'green' | 'blue' | 'amber' | 'red' | 'purple' | 'teal' | 'outline';

export function Badge({ children, tone = 'neutral', dot = false }: { children: ReactNode; tone?: BadgeTone; dot?: boolean }) {
  return (
    <span className={`badge badge-${tone}`}>
      {dot && <span className="badge-dot" />}
      {children}
    </span>
  );
}

export function BadgeWithColor({ children, color }: { children: ReactNode; color?: string | null }) {
  return (
    <span
      className="badge badge-color"
      style={{
        backgroundColor: `${color || '#8b8476'}1a`,
        color: color || '#c8bea9',
      }}
    >
      <span className="badge-dot" style={{ backgroundColor: color || '#8b8476' }} />
      {children}
    </span>
  );
}

// ------------------------------ Conteneurs ------------------------------

export function Card({ children, className = '', as: Tag = 'div', id }: { children: ReactNode; className?: string; as?: 'div' | 'section' | 'article'; id?: string }) {
  return (
    <Tag className={`card ${className}`} id={id}>
      {children}
    </Tag>
  );
}

/** Aplatit des enfants React (fragments compris) en une liste d’éléments. */
function flattenElements(node: ReactNode): ReactElement[] {
  const out: ReactElement[] = [];
  Children.toArray(node).forEach((child) => {
    if (!isValidElement(child)) return;
    if (child.type === Fragment) out.push(...flattenElements((child.props as { children?: ReactNode }).children));
    else out.push(child);
  });
  return out;
}

function isSecondaryAction(el: ReactElement): boolean {
  const props = el.props as { variant?: string; className?: string };
  return props.variant === 'secondary' || props.variant === 'ghost' || /btn-(secondary|ghost)/.test(props.className ?? '');
}

/** Menu « ⋯ » : sur téléphone, il regroupe les actions secondaires de l’en-tête. */
function MoreMenu({ items }: { items: ReactElement[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="pa-more" ref={ref}>
      <button
        type="button"
        className="icon-btn pa-more-btn"
        aria-label="Plus d’actions"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={20} />
      </button>
      {open && (
        <div className="pa-menu" role="menu" onClickCapture={() => setTimeout(() => setOpen(false), 0)}>
          {items}
        </div>
      )}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  const all = flattenElements(actions);
  const secondary = all.filter(isSecondaryAction);
  const primary = all.filter((el) => !isSecondaryAction(el));
  return (
    <header className="page-header">
      <div className="page-header-text">
        {back && <div className="page-back">{back}</div>}
        <h1>{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {all.length > 0 && (
        <div className="page-actions">
          {secondary.length > 0 && <div className="pa-secondary">{secondary}</div>}
          {secondary.length > 0 && <MoreMenu items={secondary} />}
          {primary}
        </div>
      )}
    </header>
  );
}

export function SectionTitle({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="section-title">
      <div>
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: { key: string; label: string; count?: number; hidden?: boolean }[];
  active: string;
  onChange: (key: string) => void;
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs
        .filter((t) => !t.hidden)
        .map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={active === tab.key}
            className={`tab ${active === tab.key ? 'tab-active' : ''}`}
            onClick={() => onChange(tab.key)}
          >
            {tab.label}
            {tab.count !== undefined && <span className="tab-count">{tab.count}</span>}
          </button>
        ))}
    </div>
  );
}

export function ProgressBar({ value, color, thin = false, label = 'Avancement' }: { value: number; color?: string; thin?: boolean; label?: string }) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div
      className={`progress ${thin ? 'progress-thin' : ''}`}
      role="progressbar"
      aria-label={label}
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="progress-fill" style={{ width: `${clamped}%`, backgroundColor: color || undefined }} />
    </div>
  );
}

// ------------------------------ Formulaires ------------------------------

export function Field({
  label,
  error,
  hint,
  required,
  children,
  className = '',
  full = false,
}: {
  label?: ReactNode;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  children: ReactNode;
  className?: string;
  full?: boolean;
}) {
  return (
    <label className={`field ${full ? 'field-full' : ''} ${className}`}>
      {label && (
        <span className="field-label">
          {label}
          {required && <span className="req"> *</span>}
        </span>
      )}
      {children}
      {error && <span className="field-error">{error}</span>}
      {hint && !error && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={`check ${disabled ? 'check-disabled' : ''}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
      <span>{label}</span>
    </label>
  );
}

// ------------------------------ États ------------------------------

export function Spinner({ size = 22 }: { size?: number }) {
  return <Loader2 size={size} className="spin" aria-label="Chargement" />;
}

export function LoadingBlock({ label = 'Chargement…' }: { label?: string }) {
  return (
    <div className="state-block">
      <Spinner size={24} />
      <p>{label}</p>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="state-block state-error">
      <AlertTriangle size={24} />
      <p>{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" icon={<RefreshCw size={15} />} onClick={onRetry}>
          Réessayer
        </Button>
      )}
    </div>
  );
}

const ART = {
  platine: platineUrl,
  enceinte: enceinteUrl,
  idee: ideeUrl,
} as const;

/**
 * L’œil du logo NØCTRA, en 3D, avec un contenu au centre (jour, compte à rebours).
 * Or : confirmé ou planifié. Bleu : brouillon ou à venir sans date ferme.
 */
export function Eye({
  children,
  tone = 'or',
  size = 64,
  label,
  className = '',
}: {
  children?: ReactNode;
  tone?: 'or' | 'bleu';
  size?: number;
  label?: string;
  className?: string;
}) {
  const src = size > 110 ? (tone === 'or' ? eyeGold480 : eyeBlue480) : tone === 'or' ? eyeGold160 : eyeBlue160;
  return (
    <span className={`eye ${className}`} style={{ width: size, fontSize: size }} role={label ? 'img' : undefined} aria-label={label}>
      <img src={src} alt="" />
      {children !== undefined && (
        <span className="eye-content" aria-hidden={label ? true : undefined}>
          {children}
        </span>
      )}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
  art,
  compact = false,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  /** Objet 3D affiché à la place de l’icône. */
  art?: keyof typeof ART;
  compact?: boolean;
}) {
  return (
    <div className={`empty-state ${compact ? 'empty-compact' : ''} ${art ? 'empty-art' : ''}`}>
      {art ? <img className="empty-art-img" src={ART[art]} alt="" /> : <div className="empty-icon">{icon ?? <Inbox size={22} />}</div>}
      <p className="empty-title">{title}</p>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

// ------------------------------ Modale ------------------------------

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal modal-${size}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fermer">
            <X size={19} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function DetailRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="detail-row">
      <span className="detail-label">{label}</span>
      <span className="detail-value">{children}</span>
    </div>
  );
}
