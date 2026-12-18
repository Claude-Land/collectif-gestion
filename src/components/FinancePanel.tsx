import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  FileText,
  Pencil,
  Plus,
  Paperclip,
  Receipt,
  Trash2,
  Wallet,
} from 'lucide-react';
import { apiDelete, apiGet, apiPatch, errorMessage } from '../lib/api';
import { formatCents, formatDateOnly } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  ProgressBar,
  Tabs,
} from './ui';
import { BudgetItemModal, EntryModal, PAYMENT_METHODS } from './FinanceModals';

type FinanceTab = 'overview' | 'budget' | 'entries' | 'invoices';
type PaymentFilter = 'all' | 'pending' | 'paid' | 'overdue';

function methodLabel(value: string | null | undefined): string {
  if (!value) return '';
  return PAYMENT_METHODS.find((m) => m.value === value)?.label ?? value;
}

export function FinancePanel({ eventId }: { eventId: number }) {
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<FinanceTab>('overview');
  const [kindFilter, setKindFilter] = useState<'all' | 'expense' | 'income'>('all');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');
  const [search, setSearch] = useState('');
  const [budgetModal, setBudgetModal] = useState<{ open: boolean; item: any | null }>({ open: false, item: null });
  const [entryModal, setEntryModal] = useState<{ open: boolean; entry: any | null; kind: 'expense' | 'income' }>({
    open: false,
    entry: null,
    kind: 'expense',
  });
  const [busyId, setBusyId] = useState<number | null>(null);

  const canView = can('finance.view');
  const financeQuery = useQuery({
    queryKey: ['event-finance', eventId],
    queryFn: () => apiGet<any>(`/api/events/${eventId}/finance`),
    enabled: canView && eventId > 0,
  });
  const data = financeQuery.data;
  const canManage = !!data?.canManage;

  const invalidateFinance = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['event-finance', eventId] }),
      queryClient.invalidateQueries({ queryKey: ['finance-overview'] }),
      queryClient.invalidateQueries({ queryKey: ['event', eventId] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    ]);
  };

  const summary = data?.summary;
  const budgetItems: any[] = data?.budgetItems ?? [];
  const entries: any[] = data?.entries ?? [];
  const invoices: any[] = data?.invoices ?? [];
  const byCategory: any[] = data?.byCategory ?? [];

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (kindFilter !== 'all' && e.kind !== kindFilter) return false;
      if (paymentFilter === 'paid' && e.paymentStatus !== 'paid') return false;
      if (paymentFilter === 'pending' && e.paymentStatus !== 'pending') return false;
      if (paymentFilter === 'overdue' && !e.isOverdue) return false;
      if (q) {
        const haystack = `${e.label} ${e.category} ${e.counterparty ?? ''} ${e.invoiceNumber ?? ''}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [entries, kindFilter, paymentFilter, search]);

  if (!canView) {
    return (
      <Card>
        <EmptyState
          icon={<Wallet size={24} />}
          title="Suivi financier non accessible"
          description="Votre rôle ne permet pas de consulter les finances des événements."
        />
      </Card>
    );
  }

  const markPaid = async (entry: any) => {
    setBusyId(entry.id);
    try {
      await apiPatch(`/api/entries/${entry.id}`, { paymentStatus: 'paid' });
      toast.success(`« ${entry.label} » marquée payée.`);
      await invalidateFinance();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const deleteEntry = async (entry: any) => {
    if (
      !window.confirm(
        `Supprimer définitivement ${entry.kind === 'expense' ? 'la dépense' : 'la recette'} « ${entry.label} » (${formatCents(
          entry.amountCents,
        )}) ? Les justificatifs joints seront aussi supprimés.`,
      )
    ) {
      return;
    }
    setBusyId(entry.id);
    try {
      await apiDelete(`/api/entries/${entry.id}`);
      toast.success('Écriture supprimée.');
      await invalidateFinance();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const deleteBudgetItem = async (item: any) => {
    if (!window.confirm(`Supprimer la ligne budgétaire « ${item.label || item.category} » (${formatCents(item.plannedCents)}) ?`)) return;
    setBusyId(item.id);
    try {
      await apiDelete(`/api/budget-items/${item.id}`);
      toast.success('Ligne budgétaire supprimée.');
      await invalidateFinance();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const openOverdue = () => {
    setKindFilter('all');
    setPaymentFilter('overdue');
    setSearch('');
    setTab('entries');
  };

  const paymentBadge = (entry: any) => {
    if (entry.paymentStatus === 'paid') return <Badge tone="green">Payé</Badge>;
    if (entry.isOverdue) return <Badge tone="red">En retard</Badge>;
    return <Badge tone="amber">En attente</Badge>;
  };

  const renderEntryActions = (entry: any) => (
    <div className="table-actions">
      {canManage && entry.paymentStatus === 'pending' && (
        <button
          type="button"
          className="icon-btn"
          title="Marquer comme payé"
          aria-label={`Marquer ${entry.label} comme payé`}
          disabled={busyId === entry.id}
          onClick={() => void markPaid(entry)}
        >
          <CheckCircle2 size={16} />
        </button>
      )}
      {canManage && (
        <>
          <button
            type="button"
            className="icon-btn"
            title="Modifier"
            aria-label={`Modifier ${entry.label}`}
            disabled={busyId === entry.id}
            onClick={() => setEntryModal({ open: true, entry, kind: entry.kind })}
          >
            <Pencil size={15} />
          </button>
          <button
            type="button"
            className="icon-btn danger"
            title="Supprimer"
            aria-label={`Supprimer ${entry.label}`}
            disabled={busyId === entry.id}
            onClick={() => void deleteEntry(entry)}
          >
            <Trash2 size={15} />
          </button>
        </>
      )}
    </div>
  );

  return (
    <div className="stack">
      {financeQuery.isLoading ? (
        <Card>
          <LoadingBlock label="Chargement du suivi financier…" />
        </Card>
      ) : financeQuery.isError ? (
        <Card>
          <ErrorState message={errorMessage(financeQuery.error)} onRetry={() => void financeQuery.refetch()} />
        </Card>
      ) : data && summary ? (
        <>
          <Tabs
            active={tab}
            onChange={(key) => setTab(key as FinanceTab)}
            tabs={[
              { key: 'overview', label: 'Synthèse' },
              { key: 'budget', label: 'Budget prévisionnel', count: budgetItems.length },
              { key: 'entries', label: 'Dépenses & recettes', count: entries.length },
              { key: 'invoices', label: 'Factures', count: invoices.length },
            ]}
          />

          {tab === 'overview' && (
            <>
              <div className="finance-kpis">
                <Card className="finance-kpi">
                  <span className="finance-kpi-label">Budget prévisionnel</span>
                  <strong className="finance-kpi-value">{formatCents(summary.plannedCents)}</strong>
                  <span className="small muted">
                    {budgetItems.length} ligne{budgetItems.length > 1 ? 's' : ''} budgétaire{budgetItems.length > 1 ? 's' : ''}
                  </span>
                </Card>
                <Card className="finance-kpi">
                  <span className="finance-kpi-label">Dépenses engagées</span>
                  <strong className={`finance-kpi-value ${summary.expenseCents > summary.plannedCents && summary.plannedCents > 0 ? 'text-danger' : ''}`}>
                    {formatCents(summary.expenseCents)}
                  </strong>
                  <span className="small muted">
                    {summary.plannedCents > 0
                      ? `${summary.budgetUsagePercent} % du budget prévu`
                      : 'Aucun budget prévisionnel défini'}
                  </span>
                  {summary.plannedCents > 0 && (
                    <ProgressBar
                      value={summary.budgetUsagePercent}
                      thin
                      color={summary.expenseCents > summary.plannedCents ? 'var(--danger)' : undefined}
                    />
                  )}
                </Card>
                <Card className="finance-kpi">
                  <span className="finance-kpi-label">Recettes encaissées / prévues</span>
                  <strong className="finance-kpi-value text-success">{formatCents(summary.incomeCents)}</strong>
                  <span className="small muted">
                    {formatCents(summary.paidIncomeCents)} encaissés · {formatCents(summary.pendingIncomeCents)} en attente
                  </span>
                </Card>
                <Card className="finance-kpi">
                  <span className="finance-kpi-label">Solde réel</span>
                  <strong className={`finance-kpi-value ${summary.balanceCents < 0 ? 'text-danger' : 'text-success'}`}>
                    {summary.incomeCents - summary.expenseCents < 0 ? '−' : ''}
                    {formatCents(Math.abs(summary.balanceCents))}
                  </strong>
                  <span className="small muted">
                    Reste à engager : {summary.remainingCents < 0 ? `dépassement de ${formatCents(Math.abs(summary.remainingCents))}` : formatCents(summary.remainingCents)}
                  </span>
                </Card>
              </div>

              {summary.overdueCount > 0 && (
                <div className="warning-banner">
                  <AlertTriangle size={17} />
                  <span>
                    <strong>{summary.overdueCount}</strong> paiement{summary.overdueCount > 1 ? 's' : ''} en retard
                    {summary.overdueCount > 1 ? ' sont' : ' est'} à régulariser.
                  </span>
                  <Button variant="secondary" size="sm" onClick={openOverdue}>
                    Voir les paiements en retard
                  </Button>
                </div>
              )}
              {summary.plannedCents > 0 && summary.expenseCents > summary.plannedCents && (
                <div className="warning-banner warning-banner-danger">
                  <AlertTriangle size={17} />
                  <span>
                    Les dépenses dépassent le budget prévisionnel de <strong>{formatCents(summary.expenseCents - summary.plannedCents)}</strong>.
                  </span>
                </div>
              )}

              <div className="finance-mini-stats">
                <div className="mini-stat">
                  <span className="small muted">Dépenses payées</span>
                  <strong>{formatCents(summary.paidExpenseCents)}</strong>
                </div>
                <div className="mini-stat">
                  <span className="small muted">Dépenses en attente</span>
                  <strong>{formatCents(summary.pendingExpenseCents)}</strong>
                </div>
                <div className="mini-stat">
                  <span className="small muted">Factures enregistrées</span>
                  <strong>
                    {summary.invoiceCount} <span className="small muted">· {summary.pendingInvoiceCount} à régler</span>
                  </strong>
                </div>
                <div className="mini-stat">
                  <span className="small muted">Paiements en retard</span>
                  <strong className={summary.overdueCount > 0 ? 'text-danger' : ''}>{summary.overdueCount}</strong>
                </div>
              </div>

              <div className="finance-overview-grid">
                <Card className="finance-block">
                  <div className="finance-block-head">
                    <h3>Répartition par catégorie</h3>
                    <span className="small muted">Prévu vs réel</span>
                  </div>
                  {byCategory.length === 0 ? (
                    <EmptyState compact icon={<Wallet size={20} />} title="Aucune donnée financière" description="Ajoutez un budget prévisionnel ou des dépenses/recettes." />
                  ) : (
                    <ul className="category-list">
                      {byCategory.map((cat) => {
                        const ratio = cat.plannedCents > 0 ? Math.round((cat.expenseCents / cat.plannedCents) * 100) : cat.expenseCents > 0 ? 100 : 0;
                        const over = cat.plannedCents > 0 && cat.expenseCents > cat.plannedCents;
                        return (
                          <li key={cat.category} className="category-row">
                            <div className="row-between">
                              <strong>{cat.category}</strong>
                              <span className="small">
                                <span className="muted">Prévu {formatCents(cat.plannedCents)}</span> ·{' '}
                                <span className={over ? 'text-danger' : ''}>Réel {formatCents(cat.expenseCents)}</span>
                                {cat.incomeCents > 0 && <span className="text-success"> · Recettes {formatCents(cat.incomeCents)}</span>}
                              </span>
                            </div>
                            <ProgressBar value={ratio} thin color={over ? 'var(--danger)' : undefined} />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Card>

                <Card className="finance-block">
                  <div className="finance-block-head">
                    <h3>Dernières écritures</h3>
                    <button type="button" className="link-btn small" onClick={() => setTab('entries')}>
                      Tout voir
                    </button>
                  </div>
                  {entries.length === 0 ? (
                    <EmptyState compact icon={<Receipt size={20} />} title="Aucune écriture" description="Enregistrez les dépenses et recettes réelles de l’événement." />
                  ) : (
                    <ul className="finance-recent-list">
                      {entries.slice(0, 5).map((entry) => (
                        <li key={entry.id} className="finance-recent-item">
                          <span className={`finance-recent-icon ${entry.kind === 'income' ? 'income' : 'expense'}`}>
                            {entry.kind === 'income' ? <ArrowUpRight size={16} /> : <ArrowDownRight size={16} />}
                          </span>
                          <div className="grow">
                            <div className="row-wrap" style={{ gap: 6 }}>
                              <strong>{entry.label}</strong>
                              {paymentBadge(entry)}
                            </div>
                            <span className="small muted">
                              {entry.category} · {formatDateOnly(entry.entryDate)}
                              {entry.counterparty ? ` · ${entry.counterparty}` : ''}
                            </span>
                          </div>
                          <div className="finance-recent-amount">
                            <span className={entry.kind === 'income' ? 'amount-income' : 'amount-expense'}>
                              {entry.kind === 'income' ? '+' : '−'}
                              {formatCents(entry.amountCents)}
                            </span>
                            {entry.attachments?.length > 0 && (
                              <span className="small muted">
                                <Paperclip size={11} /> {entry.attachments.length}
                              </span>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>
              <p className="small muted">
                Chaque création, modification, paiement ou suppression est enregistrée dans l’historique de l’événement.
              </p>
            </>
          )}

          {tab === 'budget' && (
            <Card className="finance-block">
              <div className="finance-block-head">
                <div>
                  <h3>Budget prévisionnel</h3>
                  <p className="small muted">Définissez les enveloppes par catégorie pour comparer le prévu et le réel.</p>
                </div>
                {canManage && (
                  <Button icon={<Plus size={15} />} size="sm" onClick={() => setBudgetModal({ open: true, item: null })}>
                    Ajouter une ligne
                  </Button>
                )}
              </div>
              {budgetItems.length === 0 ? (
                <EmptyState
                  icon={<Wallet size={24} />}
                  title="Aucun budget prévisionnel"
                  description={
                    canManage
                      ? 'Ajoutez des lignes par catégorie (technique, communication, artistes…) pour piloter les dépenses.'
                      : 'Le budget prévisionnel n’a pas encore été saisi pour cet événement.'
                  }
                  action={
                    canManage ? (
                      <Button icon={<Plus size={15} />} onClick={() => setBudgetModal({ open: true, item: null })}>
                        Ajouter une ligne budgétaire
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Catégorie</th>
                        <th>Libellé</th>
                        <th className="text-right">Montant prévu</th>
                        <th>Notes</th>
                        {canManage && <th aria-label="Actions" />}
                      </tr>
                    </thead>
                    <tbody>
                      {budgetItems.map((item) => (
                        <tr key={item.id}>
                          <td>
                            <strong>{item.category}</strong>
                          </td>
                          <td>{item.label || <span className="muted">—</span>}</td>
                          <td className="text-right nowrap">
                            <strong>{formatCents(item.plannedCents)}</strong>
                          </td>
                          <td className="small muted">{item.notes || '—'}</td>
                          {canManage && (
                            <td>
                              <div className="table-actions">
                                <button
                                  type="button"
                                  className="icon-btn"
                                  title="Modifier"
                                  aria-label={`Modifier la ligne ${item.label || item.category}`}
                                  disabled={busyId === item.id}
                                  onClick={() => setBudgetModal({ open: true, item })}
                                >
                                  <Pencil size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn danger"
                                  title="Supprimer"
                                  aria-label={`Supprimer la ligne ${item.label || item.category}`}
                                  disabled={busyId === item.id}
                                  onClick={() => void deleteBudgetItem(item)}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={2}>
                          <strong>Total prévisionnel</strong>
                        </td>
                        <td className="text-right nowrap">
                          <strong>{formatCents(summary.plannedCents)}</strong>
                        </td>
                        <td colSpan={canManage ? 2 : 1} />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </Card>
          )}

          {tab === 'entries' && (
            <Card className="finance-block">
              <div className="finance-block-head">
                <div>
                  <h3>Dépenses & recettes</h3>
                  <p className="small muted">Suivez les montants réels, les paiements et les justificatifs.</p>
                </div>
                {canManage && (
                  <div className="row-wrap">
                    <Button size="sm" variant="secondary" icon={<Plus size={15} />} onClick={() => setEntryModal({ open: true, entry: null, kind: 'income' })}>
                      Nouvelle recette
                    </Button>
                    <Button size="sm" icon={<Plus size={15} />} onClick={() => setEntryModal({ open: true, entry: null, kind: 'expense' })}>
                      Nouvelle dépense
                    </Button>
                  </div>
                )}
              </div>
              <div className="entries-filters">
                <input
                  className="input input-sm"
                  placeholder="Rechercher (libellé, tiers, facture, catégorie)…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Rechercher une écriture"
                />
                <select className="select select-sm" value={kindFilter} onChange={(e) => setKindFilter(e.target.value as any)} aria-label="Filtrer par type">
                  <option value="all">Dépenses et recettes</option>
                  <option value="expense">Dépenses</option>
                  <option value="income">Recettes</option>
                </select>
                <select className="select select-sm" value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value as PaymentFilter)} aria-label="Filtrer par paiement">
                  <option value="all">Tous les paiements</option>
                  <option value="pending">En attente</option>
                  <option value="paid">Payé</option>
                  <option value="overdue">En retard</option>
                </select>
              </div>
              {filteredEntries.length === 0 ? (
                <EmptyState
                  icon={<Receipt size={24} />}
                  title={entries.length === 0 ? 'Aucune écriture financière' : 'Aucune écriture ne correspond aux filtres'}
                  description={
                    entries.length === 0
                      ? canManage
                        ? 'Enregistrez une dépense ou une recette pour suivre le budget réel de l’événement.'
                        : 'Aucune dépense ou recette n’a encore été enregistrée.'
                      : 'Modifiez les filtres pour afficher d’autres écritures.'
                  }
                  action={
                    entries.length > 0 ? (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setKindFilter('all');
                          setPaymentFilter('all');
                          setSearch('');
                        }}
                      >
                        Réinitialiser les filtres
                      </Button>
                    ) : canManage ? (
                      <Button icon={<Plus size={15} />} onClick={() => setEntryModal({ open: true, entry: null, kind: 'expense' })}>
                        Nouvelle dépense
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Écriture</th>
                        <th>Type</th>
                        <th className="text-right">Montant</th>
                        <th>Paiement</th>
                        {canManage && <th aria-label="Actions" />}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredEntries.map((entry) => (
                        <tr key={entry.id}>
                          <td className="nowrap">{formatDateOnly(entry.entryDate)}</td>
                          <td>
                            <strong>{entry.label}</strong>
                            <div className="small muted row-wrap" style={{ gap: 6 }}>
                              <span>{entry.category}</span>
                              {entry.counterparty && <span>· {entry.counterparty}</span>}
                              {entry.invoiceNumber && (
                                <Badge tone="blue">
                                  <FileText size={11} /> {entry.invoiceNumber}
                                </Badge>
                              )}
                              {entry.attachments?.length > 0 && (
                                <span title={`${entry.attachments.length} pièce(s) jointe(s)`}>
                                  <Paperclip size={12} /> {entry.attachments.length}
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <Badge tone={entry.kind === 'income' ? 'green' : 'neutral'}>
                              {entry.kind === 'income' ? 'Recette' : 'Dépense'}
                            </Badge>
                          </td>
                          <td className="text-right nowrap">
                            <strong className={entry.kind === 'income' ? 'amount-income' : 'amount-expense'}>
                              {entry.kind === 'income' ? '+' : '−'}
                              {formatCents(entry.amountCents)}
                            </strong>
                          </td>
                          <td>
                            {paymentBadge(entry)}
                            <div className="small muted">
                              {entry.paymentStatus === 'paid'
                                ? `Payé${entry.paidAt ? ` le ${formatDateOnly(entry.paidAt.slice(0, 10))}` : ''}${
                                    entry.paymentMethod ? ` · ${methodLabel(entry.paymentMethod)}` : ''
                                  }`
                                : entry.dueDate
                                  ? `Échéance ${formatDateOnly(entry.dueDate)}`
                                  : 'Sans échéance'}
                            </div>
                          </td>
                          {canManage && <td>{renderEntryActions(entry)}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}

          {tab === 'invoices' && (
            <Card className="finance-block">
              <div className="finance-block-head">
                <div>
                  <h3>Factures</h3>
                  <p className="small muted">
                    Toutes les écritures disposant d’un numéro de facture. Les justificatifs se joignent depuis la fiche de
                    l’écriture.
                  </p>
                </div>
                {canManage && (
                  <Button size="sm" icon={<Plus size={15} />} onClick={() => setEntryModal({ open: true, entry: null, kind: 'expense' })}>
                    Enregistrer une facture
                  </Button>
                )}
              </div>
              {invoices.length === 0 ? (
                <EmptyState
                  icon={<FileText size={24} />}
                  title="Aucune facture enregistrée"
                  description={
                    canManage
                      ? 'Renseignez un numéro de facture sur une dépense ou une recette, puis joignez le document depuis l’écriture.'
                      : 'Aucune facture n’a encore été enregistrée pour cet événement.'
                  }
                />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Facture</th>
                        <th>Libellé / tiers</th>
                        <th>Type</th>
                        <th className="text-right">Montant</th>
                        <th>Échéance</th>
                        <th>Statut</th>
                        <th>Pièces</th>
                        {canManage && <th aria-label="Actions" />}
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.map((entry) => (
                        <tr key={entry.id}>
                          <td>
                            <strong>{entry.invoiceNumber}</strong>
                            <div className="small muted">{entry.invoiceDate ? formatDateOnly(entry.invoiceDate) : 'Date non précisée'}</div>
                          </td>
                          <td>
                            {entry.label}
                            <div className="small muted">
                              {entry.counterparty || 'Tiers non précisé'} · {entry.category}
                            </div>
                          </td>
                          <td>
                            <Badge tone={entry.kind === 'income' ? 'green' : 'neutral'}>
                              {entry.kind === 'income' ? 'Client' : 'Fournisseur'}
                            </Badge>
                          </td>
                          <td className="text-right nowrap">
                            <strong className={entry.kind === 'income' ? 'amount-income' : 'amount-expense'}>
                              {entry.kind === 'income' ? '+' : '−'}
                              {formatCents(entry.amountCents)}
                            </strong>
                          </td>
                          <td className="nowrap">{entry.dueDate ? formatDateOnly(entry.dueDate) : '—'}</td>
                          <td>
                            {paymentBadge(entry)}
                            {entry.paymentStatus === 'paid' && entry.paidAt && (
                              <div className="small muted">le {formatDateOnly(entry.paidAt.slice(0, 10))}</div>
                            )}
                          </td>
                          <td>
                            {entry.attachments?.length ? (
                              <span className="small">
                                <Paperclip size={12} /> {entry.attachments.length}
                              </span>
                            ) : (
                              <span className="small muted">Aucune</span>
                            )}
                          </td>
                          {canManage && <td>{renderEntryActions(entry)}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}

          <BudgetItemModal
            open={budgetModal.open}
            onClose={() => setBudgetModal({ open: false, item: null })}
            eventId={eventId}
            item={budgetModal.item}
          />
          <EntryModal
            open={entryModal.open}
            onClose={() => setEntryModal({ open: false, entry: null, kind: 'expense' })}
            eventId={eventId}
            entry={entryModal.entry}
            defaultKind={entryModal.kind}
          />
        </>
      ) : null}
    </div>
  );
}
