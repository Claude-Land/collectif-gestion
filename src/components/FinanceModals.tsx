import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { apiPatch, apiPost, errorMessage, fieldError } from '../lib/api';
import { centsToInput, inputToCents, todayInputDate } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { Button, Field, Modal } from './ui';
import { AttachmentsSection } from './AttachmentsSection';
import { budgetItemSchema, financeEntryCreateSchema, financeEntryUpdateSchema } from '../../shared/schemas';

export const FINANCE_CATEGORIES = [
  'Production',
  'Technique',
  'Artistes',
  'Communication',
  'Logistique',
  'Restauration',
  'Administratif',
  'Sécurité',
  'Divers',
];

export const PAYMENT_METHODS = [
  { value: 'transfer', label: 'Virement' },
  { value: 'card', label: 'Carte bancaire' },
  { value: 'cash', label: 'Espèces' },
  { value: 'check', label: 'Chèque' },
  { value: 'other', label: 'Autre' },
];

// ------------------------------ Ligne budgétaire ------------------------------

export function BudgetItemModal({
  open,
  onClose,
  eventId,
  item,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  eventId: number;
  item?: any | null;
  onSaved?: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [category, setCategory] = useState('');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCategory(item?.category ?? '');
    setLabel(item?.label ?? '');
    setAmount(item ? centsToInput(item.plannedCents) : '');
    setNotes(item?.notes ?? '');
    setError(null);
    setSaving(false);
  }, [open, item]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!category.trim()) {
      setError('Indiquez une catégorie budgétaire.');
      return;
    }
    const plannedCents = inputToCents(amount);
    if (!amount.trim() || !Number.isFinite(plannedCents) || plannedCents < 0) {
      setError('Indiquez un montant prévisionnel valide (par exemple 1500 ou 1500,50).');
      return;
    }
    const parsed = budgetItemSchema.safeParse({
      category: category.trim(),
      label: label.trim(),
      plannedCents,
      notes: notes.trim(),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Vérifiez les informations saisies.');
      return;
    }
    setSaving(true);
    try {
      if (item) {
        await apiPatch(`/api/budget-items/${item.id}`, parsed.data);
        toast.success('Ligne budgétaire mise à jour.');
      } else {
        await apiPost(`/api/events/${eventId}/budget-items`, parsed.data);
        toast.success('Ligne budgétaire ajoutée.');
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['event-finance', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['finance-overview'] }),
        queryClient.invalidateQueries({ queryKey: ['event', eventId] }),
      ]);
      onSaved?.();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={item ? 'Modifier la ligne budgétaire' : 'Ajouter au budget prévisionnel'}
      subtitle="Le budget prévisionnel est comparé automatiquement aux dépenses et recettes réelles de l’événement."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Annuler
          </Button>
          <Button type="submit" form="budget-item-form" loading={saving} icon={<Save size={15} />}>
            {item ? 'Enregistrer' : 'Ajouter'}
          </Button>
        </>
      }
    >
      <form id="budget-item-form" onSubmit={submit} noValidate className="stack">
        {error && (
          <div className="form-error-banner" role="alert">
            {error}
          </div>
        )}
        <div className="form-grid">
          <Field label="Catégorie" required>
            <input
              className="input"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              list="finance-budget-categories"
              placeholder="Ex. Technique"
              maxLength={80}
              autoFocus
            />
          </Field>
          <Field label="Montant prévu (€)" required>
            <input
              className="input"
              type="number"
              min={0}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0,00"
            />
          </Field>
          <Field label="Libellé" full hint="Optionnel — précise la nature de l’enveloppe budgétaire.">
            <input
              className="input"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Ex. Location de la scène"
              maxLength={160}
            />
          </Field>
          <Field label="Notes" full>
            <textarea
              className="textarea"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={1000}
            />
          </Field>
        </div>
        <datalist id="finance-budget-categories">
          {FINANCE_CATEGORIES.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </form>
    </Modal>
  );
}

// ------------------------------ Écriture financière ------------------------------

export function EntryModal({
  open,
  onClose,
  eventId,
  entry,
  defaultKind = 'expense',
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  eventId: number;
  entry?: any | null;
  defaultKind?: 'expense' | 'income';
  onSaved?: (saved: any) => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const [category, setCategory] = useState('');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [entryDate, setEntryDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [paymentStatus, setPaymentStatus] = useState<'pending' | 'paid'>('pending');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setFieldErrors({});
    setSaving(false);
    if (entry) {
      setKind(entry.kind);
      setCategory(entry.category ?? '');
      setLabel(entry.label ?? '');
      setAmount(centsToInput(entry.amountCents));
      setEntryDate(entry.entryDate ?? todayInputDate());
      setDueDate(entry.dueDate ?? '');
      setPaymentStatus(entry.paymentStatus ?? 'pending');
      setPaymentMethod(entry.paymentMethod ?? '');
      setInvoiceNumber(entry.invoiceNumber ?? '');
      setInvoiceDate(entry.invoiceDate ?? '');
      setCounterparty(entry.counterparty ?? '');
      setNotes(entry.notes ?? '');
    } else {
      setKind(defaultKind);
      setCategory('');
      setLabel('');
      setAmount('');
      setEntryDate(todayInputDate());
      setDueDate('');
      setPaymentStatus('pending');
      setPaymentMethod('');
      setInvoiceNumber('');
      setInvoiceDate('');
      setCounterparty('');
      setNotes('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, entry?.id]);

  const amountCents = inputToCents(amount);
  const isInvoice = invoiceNumber.trim().length > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const nextErrors: Record<string, string> = {};
    if (!category.trim()) nextErrors.category = 'Catégorie requise.';
    if (label.trim().length < 2) nextErrors.label = 'Libellé trop court (2 caractères minimum).';
    if (!amount.trim() || !Number.isFinite(amountCents) || amountCents <= 0) {
      nextErrors.amountCents = 'Le montant doit être supérieur à zéro.';
    }
    if (!entryDate) nextErrors.entryDate = 'Date requise.';
    if (dueDate && entryDate && dueDate < entryDate) {
      nextErrors.dueDate = 'L’échéance doit être postérieure à la date de l’écriture.';
    }
    if (Object.keys(nextErrors).length) {
      setFieldErrors(nextErrors);
      return;
    }
    const payload = {
      kind,
      category: category.trim(),
      label: label.trim(),
      amountCents,
      entryDate,
      dueDate: dueDate || null,
      paymentStatus,
      paymentMethod: paymentMethod || null,
      invoiceNumber: invoiceNumber.trim() || null,
      invoiceDate: invoiceDate || null,
      counterparty: counterparty.trim() || null,
      notes: notes.trim(),
    };
    const parsed = (entry ? financeEntryUpdateSchema : financeEntryCreateSchema).safeParse(payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(issue?.message ?? 'Vérifiez les informations saisies.');
      return;
    }
    setSaving(true);
    try {
      const res = entry
        ? await apiPatch<{ entry: any }>(`/api/entries/${entry.id}`, parsed.data)
        : await apiPost<{ entry: any }>(`/api/events/${eventId}/entries`, parsed.data);
      toast.success(entry ? 'Écriture mise à jour.' : kind === 'expense' ? 'Dépense enregistrée.' : 'Recette enregistrée.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['event-finance', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['finance-overview'] }),
        queryClient.invalidateQueries({ queryKey: ['event', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
      onSaved?.(res.entry);
      onClose();
    } catch (err) {
      const next: Record<string, string> = {};
      for (const key of ['kind', 'category', 'label', 'amountCents', 'entryDate', 'dueDate', 'paymentStatus', 'paymentMethod', 'invoiceNumber', 'invoiceDate', 'counterparty', 'notes']) {
        const message = fieldError(err, key);
        if (message) next[key] = message;
      }
      setFieldErrors(next);
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={entry ? 'Modifier l’écriture financière' : kind === 'expense' ? 'Nouvelle dépense' : 'Nouvelle recette'}
      subtitle={
        entry
          ? 'Mettez à jour le montant, le paiement ou les informations de facture.'
          : 'Enregistrez une dépense ou une recette réelle. Une facture peut être associée via son numéro puis jointe en pièce jointe.'
      }
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Annuler
          </Button>
          <Button type="submit" form="finance-entry-form" loading={saving} icon={<Save size={15} />}>
            {entry ? 'Enregistrer' : 'Ajouter l’écriture'}
          </Button>
        </>
      }
    >
      <form id="finance-entry-form" onSubmit={submit} noValidate className="stack">
        {error && (
          <div className="form-error-banner" role="alert">
            {error}
          </div>
        )}
        <div className="form-grid">
          <Field label="Type" required>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value as 'expense' | 'income')}>
              <option value="expense">Dépense</option>
              <option value="income">Recette</option>
            </select>
          </Field>
          <Field label="Montant (€)" required error={fieldErrors.amountCents}>
            <input
              className="input"
              type="number"
              min={0.01}
              step="0.01"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setFieldErrors((prev) => ({ ...prev, amountCents: '' }));
              }}
              placeholder="0,00"
            />
          </Field>
          <Field label="Catégorie" required error={fieldErrors.category}>
            <input
              className="input"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setFieldErrors((prev) => ({ ...prev, category: '' }));
              }}
              list="finance-entry-categories"
              placeholder="Ex. Technique"
              maxLength={80}
            />
          </Field>
          <Field label="Libellé" required error={fieldErrors.label}>
            <input
              className="input"
              value={label}
              onChange={(e) => {
                setLabel(e.target.value);
                setFieldErrors((prev) => ({ ...prev, label: '' }));
              }}
              placeholder={kind === 'expense' ? 'Ex. Location sonorisation' : 'Ex. Billetterie en ligne'}
              maxLength={200}
            />
          </Field>
          <Field label="Date de l’écriture" required error={fieldErrors.entryDate}>
            <input
              className="input"
              type="date"
              value={entryDate}
              onChange={(e) => {
                setEntryDate(e.target.value);
                setFieldErrors((prev) => ({ ...prev, entryDate: '' }));
              }}
            />
          </Field>
          <Field label="Tiers (fournisseur / client)" error={fieldErrors.counterparty}>
            <input
              className="input"
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              placeholder="Ex. Sono Pro SARL"
              maxLength={160}
            />
          </Field>
        </div>

        <div className="form-section">
          <div className="form-section-title">Paiement</div>
          <div className="form-grid">
            <Field label="Statut du paiement" required error={fieldErrors.paymentStatus}>
              <select
                className="select"
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value as 'pending' | 'paid')}
              >
                <option value="pending">En attente</option>
                <option value="paid">Payé</option>
              </select>
            </Field>
            <Field label="Moyen de paiement" error={fieldErrors.paymentMethod}>
              <select className="select" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                <option value="">Non précisé</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Échéance de paiement"
              error={fieldErrors.dueDate}
              hint="Utilisée pour signaler les paiements en retard."
            >
              <input
                className="input"
                type="date"
                value={dueDate}
                onChange={(e) => {
                  setDueDate(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, dueDate: '' }));
                }}
              />
            </Field>
          </div>
        </div>

        <div className="form-section">
          <div className="form-section-title">Facture</div>
          <div className="form-grid">
            <Field label="Numéro de facture" error={fieldErrors.invoiceNumber} hint="Unique pour cet événement. Renseigner un numéro classe l’écriture dans les factures.">
              <input
                className="input"
                value={invoiceNumber}
                onChange={(e) => {
                  setInvoiceNumber(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, invoiceNumber: '' }));
                }}
                placeholder="Ex. FAC-2026-014"
                maxLength={80}
              />
            </Field>
            <Field label="Date de facture" error={fieldErrors.invoiceDate}>
              <input className="input" type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
            </Field>
            {isInvoice && counterparty.trim() && (
              <p className="small muted" style={{ gridColumn: '1 / -1', margin: 0 }}>
                Facture {invoiceNumber.trim()} · {counterparty.trim()}
              </p>
            )}
          </div>
        </div>

        <Field label="Notes" error={fieldErrors.notes}>
          <textarea className="textarea" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
        </Field>

        <datalist id="finance-entry-categories">
          {FINANCE_CATEGORIES.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>

        {entry && (
          <div className="form-section">
            <div className="form-section-title">Pièces jointes (facture, justificatif, reçu…)</div>
            <AttachmentsSection entityType="finance_entry" entityId={entry.id} canManage onChanged={onSaved ? () => onSaved(entry) : undefined} />
          </div>
        )}
      </form>
    </Modal>
  );
}
