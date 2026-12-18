import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, FileText, Wallet } from 'lucide-react';
import { apiGet, errorMessage } from '../lib/api';
import { formatCents, formatEventPeriod } from '../lib/format';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingBlock, PageHeader } from '../components/ui';

export default function FinancePage() {
  const query = useQuery({
    queryKey: ['finance-overview'],
    queryFn: () => apiGet<any>('/api/finance/overview'),
  });

  const events: any[] = query.data?.events ?? [];
  const totals = query.data?.totals;

  return (
    <>
      <PageHeader
        title="Finances"
        subtitle="Vue consolidée des budgets prévisionnels, dépenses, recettes et factures de tous les événements accessibles."
      />

      {query.isLoading ? (
        <Card>
          <LoadingBlock label="Chargement de la synthèse financière…" />
        </Card>
      ) : query.isError ? (
        <Card>
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        </Card>
      ) : (
        <div className="stack">
          {totals && (
            <div className="finance-kpis">
              <Card className="finance-kpi">
                <span className="finance-kpi-label">Budget prévisionnel total</span>
                <strong className="finance-kpi-value">{formatCents(totals.plannedCents)}</strong>
                <span className="small muted">Tous événements accessibles</span>
              </Card>
              <Card className="finance-kpi">
                <span className="finance-kpi-label">Dépenses totales</span>
                <strong className="finance-kpi-value">{formatCents(totals.expenseCents)}</strong>
                <span className="small muted">
                  {totals.plannedCents > 0 ? `${Math.round((totals.expenseCents / totals.plannedCents) * 100)} % du budget prévu` : 'Aucun budget défini'}
                </span>
              </Card>
              <Card className="finance-kpi">
                <span className="finance-kpi-label">Recettes totales</span>
                <strong className="finance-kpi-value text-success">{formatCents(totals.incomeCents)}</strong>
                <span className="small muted">Recettes réelles enregistrées</span>
              </Card>
              <Card className="finance-kpi">
                <span className="finance-kpi-label">Solde global</span>
                <strong className={`finance-kpi-value ${totals.balanceCents < 0 ? 'text-danger' : 'text-success'}`}>
                  {totals.balanceCents < 0 ? '−' : ''}
                  {formatCents(Math.abs(totals.balanceCents))}
                </strong>
                <span className="small muted">Recettes − dépenses</span>
              </Card>
            </div>
          )}

          <Card>
            <div className="finance-block-head">
              <div>
                <h3>Suivi par événement</h3>
                <p className="small muted">Cliquez sur un événement pour ouvrir son budget, ses écritures et ses factures.</p>
              </div>
            </div>
            {events.length === 0 ? (
              <EmptyState
                icon={<Wallet size={24} />}
                title="Aucun événement à suivre"
                description="Créez un événement pour commencer à piloter son budget prévisionnel et ses dépenses."
                action={
                  <Link to="/evenements" className="btn btn-primary btn-md">
                    Voir les événements
                  </Link>
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Événement</th>
                      <th className="text-right">Budget prévu</th>
                      <th className="text-right">Dépenses</th>
                      <th className="text-right">Recettes</th>
                      <th className="text-right">Solde</th>
                      <th className="text-right">Reste à engager</th>
                      <th>Factures</th>
                      <th>Échéances</th>
                      <th aria-label="Ouvrir" />
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((ev) => {
                      const usage = ev.plannedCents > 0 ? Math.round((ev.expenseCents / ev.plannedCents) * 100) : 0;
                      const over = ev.plannedCents > 0 && ev.expenseCents > ev.plannedCents;
                      return (
                        <tr key={ev.id}>
                          <td>
                            <Link to={`/evenements/${ev.id}?tab=finances`} className="link-btn task-title-link">
                              {ev.name}
                            </Link>
                            <div className="small muted row-wrap" style={{ gap: 6 }}>
                              <Badge tone={ev.status === 'cancelled' ? 'red' : ev.status === 'completed' ? 'green' : 'blue'}>
                                {ev.statusLabel}
                              </Badge>
                              {ev.archivedAt && <Badge tone="outline">Archivé</Badge>}
                              <span>{formatEventPeriod(ev.startAt, ev.endAt)}</span>
                            </div>
                          </td>
                          <td className="text-right nowrap">{formatCents(ev.plannedCents)}</td>
                          <td className={`text-right nowrap ${over ? 'text-danger' : ''}`}>
                            <strong>{formatCents(ev.expenseCents)}</strong>
                            {ev.plannedCents > 0 && <div className="small muted">{usage} % du prévu</div>}
                          </td>
                          <td className="text-right nowrap text-success">{formatCents(ev.incomeCents)}</td>
                          <td className={`text-right nowrap ${ev.balanceCents < 0 ? 'text-danger' : 'text-success'}`}>
                            <strong>{formatCents(ev.balanceCents)}</strong>
                          </td>
                          <td className={`text-right nowrap ${ev.remainingCents < 0 ? 'text-danger' : ''}`}>
                            {ev.remainingCents < 0 ? `Dépassement ${formatCents(Math.abs(ev.remainingCents))}` : formatCents(ev.remainingCents)}
                          </td>
                          <td className="nowrap">
                            <span className="row" style={{ gap: 4 }}>
                              <FileText size={14} className="muted" /> {ev.invoiceCount}
                            </span>
                          </td>
                          <td className="nowrap">
                            {ev.overdueCount > 0 ? (
                              <Badge tone="red">
                                <AlertTriangle size={11} /> {ev.overdueCount} en retard
                              </Badge>
                            ) : (
                              <span className="small muted">À jour</span>
                            )}
                          </td>
                          <td>
                            <Link
                              to={`/evenements/${ev.id}?tab=finances`}
                              className="btn btn-secondary btn-sm"
                              aria-label={`Ouvrir le suivi financier de ${ev.name}`}
                            >
                              Suivi <ArrowRight size={14} />
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <p className="small muted">
            Seuls les événements que votre rôle vous autorise à consulter apparaissent dans cette synthèse. Les montants sont
            exprimés en euros TTC.
          </p>
        </div>
      )}
    </>
  );
}
