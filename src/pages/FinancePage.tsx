import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronRight, Wallet } from 'lucide-react';
import { apiGet, errorMessage } from '../lib/api';
import { formatCents } from '../lib/format';
import { Card, ProgressBar, EmptyState, ErrorState, LoadingBlock, PageHeader } from '../components/ui';

export default function FinancePage() {
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ['finance-overview'],
    queryFn: () => apiGet<any>('/api/finance/overview'),
  });

  const events: any[] = query.data?.events ?? [];
  const totals = query.data?.totals;

  return (
    <>
      <PageHeader title="Finances" />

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
              </Card>
              <Card className="finance-kpi">
                <span className="finance-kpi-label">Solde global</span>
                <strong className={`finance-kpi-value ${totals.balanceCents < 0 ? 'text-danger' : 'text-success'}`}>
                  {totals.balanceCents < 0 ? '−' : ''}
                  {formatCents(Math.abs(totals.balanceCents))}
                </strong>
              </Card>
            </div>
          )}

          <Card>
            <div className="finance-block-head">
              <div>
                <h3>Suivi par événement</h3>
              </div>
            </div>
            {events.length === 0 ? (
              <EmptyState
                icon={<Wallet size={24} />}
                title="Aucun événement à suivre"
                action={
                  <Link to="/evenements" className="btn btn-primary btn-md">
                    Voir les événements
                  </Link>
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="table fin-table">
                  <thead>
                    <tr>
                      <th>Événement</th>
                      <th className="text-right">Budget</th>
                      <th className="fin-spent-h">Dépensé</th>
                      <th className="text-right">Recettes</th>
                      <th className="text-right">Solde</th>
                      <th>
                        <span className="sr-only">Ouvrir</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((ev) => {
                      const usage = ev.plannedCents > 0 ? Math.round((ev.expenseCents / ev.plannedCents) * 100) : 0;
                      const over = ev.plannedCents > 0 && ev.expenseCents > ev.plannedCents;
                      return (
                        <tr key={ev.id} className="table-clickable" onClick={() => navigate(`/evenements/${ev.id}?tab=finances`)}>
                          <td data-label="Événement">
                            <Link to={`/evenements/${ev.id}?tab=finances`} className="fin-name" onClick={(e) => e.stopPropagation()}>
                              {ev.name}
                              {ev.overdueCount > 0 && <AlertTriangle size={13} className="text-danger" aria-label={`${ev.overdueCount} facture(s) en retard`} />}
                            </Link>
                            <span className="fin-date">
                              {new Date(ev.startAt).toLocaleDateString('fr-CH', { day: 'numeric', month: 'short', year: 'numeric' })}
                              {ev.status === 'cancelled' ? ' · annulé' : ''}
                            </span>
                          </td>
                          <td data-label="Budget" className="text-right nowrap fin-num">
                            {formatCents(ev.plannedCents)}
                          </td>
                          <td data-label="Dépensé" className="fin-spent">
                            <span className={`fin-num ${over ? 'text-danger' : ''}`}>{formatCents(ev.expenseCents)}</span>
                            {ev.plannedCents > 0 && <ProgressBar value={Math.min(usage, 100)} thin color={over ? '#ef8476' : undefined} label="Part du budget" />}
                          </td>
                          <td data-label="Recettes" className="text-right nowrap fin-num">
                            {formatCents(ev.incomeCents)}
                          </td>
                          <td data-label="Solde" className={`text-right nowrap fin-num ${ev.balanceCents < 0 ? 'text-danger' : 'text-success'}`}>
                            <strong>{formatCents(ev.balanceCents)}</strong>
                          </td>
                          <td className="fin-go">
                            <ChevronRight size={16} className="muted" />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
