import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { Modal } from './ui';

export type WizardStep = {
  key: string;
  /** La question posée, en mots simples. */
  title: string;
  content: ReactNode;
  /** Étape facultative : on peut la passer. */
  optional?: boolean;
  /** Faux tant que l'étape n'est pas remplie. */
  canNext?: boolean;
};

/**
 * Création pas à pas : une question par écran, « Suivant » pour avancer.
 * Pensé pour le téléphone : une seule chose à remplir à la fois.
 */
export function Wizard({
  open,
  onClose,
  title,
  steps,
  onFinish,
  finishLabel = 'Créer',
  saving = false,
  error,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  steps: WizardStep[];
  onFinish: () => void | Promise<void>;
  finishLabel?: string;
  saving?: boolean;
  error?: string | null;
}) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (open) setIndex(0);
  }, [open]);

  const step = steps[Math.min(index, steps.length - 1)];
  if (!step) return null;
  const last = index >= steps.length - 1;
  const blocked = step.canNext === false;

  const next = () => {
    if (blocked || saving) return;
    if (last) void onFinish();
    else setIndex(index + 1);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <div className="wz-foot">
          {index > 0 ? (
            <button type="button" className="btn btn-ghost" onClick={() => setIndex(index - 1)} disabled={saving}>
              <ArrowLeft size={16} /> Retour
            </button>
          ) : (
            <span />
          )}
          <div className="wz-foot-right">
            {step.optional && !last && (
              <button type="button" className="btn btn-ghost" onClick={() => setIndex(index + 1)}>
                Passer
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={next} disabled={blocked || saving}>
              {last ? (
                <>
                  <Check size={16} /> {saving ? 'Un instant…' : finishLabel}
                </>
              ) : (
                <>
                  Suivant <ArrowRight size={16} />
                </>
              )}
            </button>
          </div>
        </div>
      }
    >
      <div className="wz">
        <div className="wz-progress" aria-hidden="true">
          {steps.map((s, i) => (
            <span key={s.key} className={i <= index ? 'on' : ''} />
          ))}
        </div>
        <p className="wz-count">
          Étape {index + 1} sur {steps.length}
          {step.optional ? ' · facultatif' : ''}
        </p>
        <h3 className="wz-title">{step.title}</h3>
        <form
          className="wz-body"
          onSubmit={(e) => {
            e.preventDefault();
            next();
          }}
        >
          {step.content}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>
        {error && (
          <p className="wz-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Grandes cases à toucher pour un choix unique ou multiple. */
export function ChoiceGrid<T extends string | number>({
  options,
  value,
  onChange,
  multiple = false,
  columns = 2,
}: {
  options: { value: T; label: ReactNode; hint?: ReactNode; icon?: ReactNode }[];
  value: T | T[] | null;
  onChange: (next: any) => void;
  multiple?: boolean;
  columns?: 1 | 2 | 3;
}) {
  const selected = (v: T) => (Array.isArray(value) ? value.includes(v) : value === v);
  return (
    <div className={`wz-choices wz-cols-${columns}`} role={multiple ? 'group' : 'radiogroup'}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role={multiple ? 'checkbox' : 'radio'}
          aria-checked={selected(o.value)}
          className={`wz-choice ${selected(o.value) ? 'on' : ''}`}
          onClick={() => {
            if (!multiple) return onChange(o.value);
            const list = Array.isArray(value) ? value : [];
            onChange(list.includes(o.value) ? list.filter((x) => x !== o.value) : [...list, o.value]);
          }}
        >
          {o.icon && <span className="wz-choice-icon">{o.icon}</span>}
          <span className="wz-choice-text">
            <span>{o.label}</span>
            {o.hint && <small>{o.hint}</small>}
          </span>
          {selected(o.value) && <Check size={16} className="wz-choice-check" />}
        </button>
      ))}
    </div>
  );
}
