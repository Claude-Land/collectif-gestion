import { useEffect, useState, type FormEvent } from 'react';
import { errorMessage } from '../lib/api';
import { Button, Field, Modal } from './ui';

export type FieldDef = {
  name: string;
  label: string;
  type?: 'text' | 'email' | 'password' | 'textarea' | 'select' | 'date' | 'datetime-local' | 'number' | 'checks';
  options?: { value: string; label: string }[];
  required?: boolean;
  full?: boolean;
  hint?: string;
  placeholder?: string;
};

export type FormValues = Record<string, any>;

/** Formulaire en fenêtre, décrit par une liste de champs. `onSubmit` lève en cas d’erreur. */
export function FormModal({
  open,
  title,
  subtitle,
  fields,
  initial,
  submitLabel = 'Enregistrer',
  onSubmit,
  onClose,
  onDelete,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  fields: FieldDef[];
  initial: FormValues;
  submitLabel?: string;
  onSubmit: (values: FormValues) => Promise<unknown>;
  onClose: () => void;
  /** Affiche un bouton « Supprimer » à gauche. */
  onDelete?: () => Promise<unknown>;
}) {
  const [values, setValues] = useState<FormValues>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setValues(initial);
      setError(null);
    }
    // Les valeurs initiales ne sont reprises qu’à l’ouverture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = (name: string, value: unknown) => setValues((v) => ({ ...v, [name]: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await onSubmit(values);
      onClose();
    } catch (err) {
      const fieldErrors = (err as { fields?: Record<string, string> }).fields;
      setError([errorMessage(err), ...Object.values(fieldErrors ?? {})].join(' '));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={subtitle} size="lg">
      <form onSubmit={submit}>
        {error && (
          <div className="form-error-banner" role="alert">
            {error}
          </div>
        )}
        <div className="form-grid">
          {fields.map((f) => {
            const value = values[f.name] ?? (f.type === 'checks' ? [] : '');
            if (f.type === 'checks') {
              return (
                <fieldset className="nc-checks" key={f.name}>
                  <legend>{f.label}</legend>
                  {f.options!.map((o) => (
                    <label className="check" key={o.value}>
                      <input
                        type="checkbox"
                        checked={(value as string[]).includes(o.value)}
                        onChange={(e) =>
                          set(f.name, e.target.checked ? [...value, o.value] : (value as string[]).filter((x) => x !== o.value))
                        }
                      />
                      <span>{o.label}</span>
                    </label>
                  ))}
                </fieldset>
              );
            }
            return (
              <Field key={f.name} label={f.label} required={f.required} full={f.full || f.type === 'textarea'} hint={f.hint}>
                {f.type === 'textarea' ? (
                  <textarea className="textarea" rows={3} value={value} onChange={(e) => set(f.name, e.target.value)} placeholder={f.placeholder} />
                ) : f.type === 'select' ? (
                  <select className="select" value={value} onChange={(e) => set(f.name, e.target.value)} required={f.required}>
                    {f.options!.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="input"
                    type={f.type ?? 'text'}
                    step={f.type === 'number' ? 'any' : undefined}
                    min={f.type === 'number' ? 0 : undefined}
                    value={value}
                    onChange={(e) => set(f.name, e.target.value)}
                    required={f.required}
                    placeholder={f.placeholder}
                  />
                )}
              </Field>
            );
          })}
        </div>
        <div className="nc-form-actions">
          {onDelete && (
            <Button
              variant="danger"
              className="nc-form-delete"
              onClick={async () => {
                if (!window.confirm('Supprimer ?')) return;
                try {
                  await onDelete();
                  onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Suppression impossible.');
                }
              }}
            >
              Supprimer
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" loading={saving}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
