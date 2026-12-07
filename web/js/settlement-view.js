/**
 * Live Balances, End-of-Trip Analytics Charts, Minimized Settlement Plan,
 * and Share/Export (WhatsApp summary, UPI Deep Links, CSV, JSON, Print PDF).
 */

import { fromMinorUnits } from '/shared/validation.js';
import { copyToClipboard, el, formatMoney, mount } from './dom.js';
import { renderCategoryChart, renderDayTrendChart, renderPaidVsConsumedChart } from './charts.js';
import { state } from './store.js';

export function renderSettlementView(container) {
  const snap = state.snapshot;
  if (!snap) return;

  const { trip, members, analytics } = snap;
  const memberById = new Map(members.map((m) => [m.id, m]));

  const summaryText = [
    `*${trip.name}* (${trip.origin} → ${trip.destination})`,
    `Total Spend: ${formatMoney(analytics.totalMinor, trip.baseCurrency)} (${analytics.expenseCount} expenses)`,
    `Avg Per Person: ${formatMoney(analytics.perPersonAverageMinor, trip.baseCurrency)}`,
    '',
    '*Minimized Settlement Plan:*',
    ...(analytics.transfers.length === 0
      ? ['All balances are settled!']
      : analytics.transfers.map(
          (t) =>
            `• ${memberById.get(t.fromMemberId)?.name} pays ${memberById.get(t.toMemberId)?.name}: ${formatMoney(t.amountMinor, trip.baseCurrency)}`
        ))
  ].join('\n');

  const settlementCard = el('div', { className: 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap;' },
      el('div', {},
        el('div', { style: 'display:flex;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.25rem;' },
          el('span', { className: 'pill pill-primary', textContent: trip.status === 'closed' ? 'Final Closed Settlement' : 'Live Settlement Preview' }),
          analytics.savedTransactions > 0
            ? el('span', { className: 'pill pill-success', textContent: `Simplified: ${analytics.rawPairwiseCount} debts → ${analytics.transfers.length} transfers` })
            : null
        ),
        el('h2', { textContent: 'Minimized Settlement Plan' }),
        el('p', { className: 'xs muted', textContent: 'Circular debts (A→B→C→A) and mutual balances are automatically eliminated.' })
      ),
      el('div', { className: 'stop-actions' },
        el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => copyToClipboard(summaryText, 'Settlement summary copied!'), textContent: 'Copy Summary' }),
        el('a', { className: 'btn btn-secondary btn-sm', href: `/api/trips/${encodeURIComponent(trip.joinCode)}/export?format=csv`, download: `tripsplit-${trip.joinCode}.csv`, textContent: 'CSV' }),
        el('a', { className: 'btn btn-ghost btn-sm', href: `/api/trips/${encodeURIComponent(trip.joinCode)}/export?format=json`, download: `tripsplit-${trip.joinCode}.json`, textContent: 'JSON' }),
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => window.print(), textContent: 'Print' })
      )
    ),
    el('div', { className: 'mt-md' },
      analytics.transfers.length === 0
        ? el('div', { className: 'card-inset small', textContent: 'Everyone is even — 0 settlement transfers needed.' })
        : analytics.transfers.map((t) => {
            const from = memberById.get(t.fromMemberId);
            const to = memberById.get(t.toMemberId);
            const amountMajor = fromMinorUnits(t.amountMinor, trip.baseCurrency).toFixed(2);
            const upiHref =
              trip.baseCurrency === 'INR' && to?.upiId
                ? `upi://pay?pa=${encodeURIComponent(to.upiId)}&pn=${encodeURIComponent(to.name)}&am=${amountMajor}&cu=INR&tn=${encodeURIComponent(`TripSplit ${trip.name}`)}`
                : null;

            return el('div', { className: 'transfer-card' },
              el('div', {},
                el('span', { className: 'strong', textContent: from?.name || 'Member' }),
                el('span', { className: 'muted', textContent: ' pays ' }),
                el('span', { className: 'strong', textContent: to?.name || 'Member' }),
                to?.upiId ? el('div', { className: 'xs muted mono', textContent: `UPI: ${to.upiId}` }) : null
              ),
              el('div', { style: 'display:flex;align-items:center;gap:0.55rem;' },
                el('span', { className: 'strong', style: 'font-size:1.05rem;', textContent: formatMoney(t.amountMinor, trip.baseCurrency) }),
                upiHref ? el('a', { className: 'btn btn-primary btn-sm', href: upiHref, textContent: 'Pay UPI' }) : null
              )
            );
          })
    )
  );

  const balancesTable = el('div', { className: 'card' },
    el('h2', { textContent: 'Member Balances' }),
    el('div', { className: 'table-wrap mt-sm' },
      el('table', {},
        el('thead', {},
          el('tr', {},
            el('th', { textContent: 'Member' }),
            el('th', { textContent: 'Status' }),
            el('th', { textContent: 'Paid' }),
            el('th', { textContent: 'Consumed' }),
            el('th', { textContent: 'Net Balance' })
          )
        ),
        el('tbody', {},
          analytics.memberBalances.map((m) =>
            el('tr', {},
              el('td', { className: 'strong', textContent: m.name }),
              el('td', { className: 'xs muted', textContent: m.status === 'active' ? 'Active' : `Left ${m.leftAt?.slice(0, 10) || ''}` }),
              el('td', { textContent: formatMoney(m.paidMinor, trip.baseCurrency) }),
              el('td', { textContent: formatMoney(m.consumedMinor, trip.baseCurrency) }),
              el('td', {
                className: m.netMinor > 0 ? 'text-positive' : m.netMinor < 0 ? 'text-negative' : 'muted',
                textContent:
                  m.netMinor > 0
                    ? `+${formatMoney(m.netMinor, trip.baseCurrency)} (owed)`
                    : m.netMinor < 0
                    ? `${formatMoney(m.netMinor, trip.baseCurrency)} (owes)`
                    : formatMoney(0, trip.baseCurrency)
              })
            )
          )
        )
      )
    )
  );

  const analyticsCard = el('div', { className: 'card' },
    el('h2', { textContent: 'Spending Analytics' }),
    el('div', { className: 'charts-grid' },
      renderCategoryChart(analytics.categoryBreakdown, analytics.totalMinor, trip.baseCurrency),
      renderDayTrendChart(analytics.dayTrend, trip.baseCurrency),
      renderPaidVsConsumedChart(analytics.memberBalances, trip.baseCurrency)
    )
  );

  mount(container, settlementCard, balancesTable, analyticsCard);
}
