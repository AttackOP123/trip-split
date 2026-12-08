/**
 * Live Balances, End-of-Trip Analytics Charts, Minimized Settlement Plan,
 * 1-Click Settlement Payment Recording, and Share/Export.
 */

import { MEMBER_ROLES, MEMBER_STATUS, TRIP_STATUS } from '/shared/constants.js';
import { fromMinorUnits, getCurrencyInfo, validateSettlementPaymentInput } from '/shared/validation.js';
import { api } from './api-client.js';
import {
  avatarBadge,
  copyToClipboard,
  el,
  formatMoney,
  formatShortDate,
  getAmountStep,
  guardNumericInput,
  mount,
  openFormModal,
  showToast
} from './dom.js';
import {
  renderCategoryChart,
  renderDayTrendChart,
  renderPaidVsConsumedChart,
  renderStopSpendChart
} from './charts.js';
import { icon } from './icons.js';
import { state } from './store.js';

function openMarkPaidModal(transfer, fromMember, toMember, trip, onConfirm) {
  const defaultAmount = String(fromMinorUnits(transfer.amountMinor, trip.baseCurrency));
  const amountInput = guardNumericInput(el('input', {
    id: 'pay-amount', type: 'number', min: getAmountStep(trip.baseCurrency), step: getAmountStep(trip.baseCurrency),
    value: defaultAmount, required: true
  }));
  const methodSelect = el('select', { id: 'pay-method' },
    el('option', { value: 'upi', selected: true }, 'UPI'),
    el('option', { value: 'card' }, 'Card'),
    el('option', { value: 'cash' }, 'Cash'),
    el('option', { value: 'bank' }, 'Bank Transfer'),
    el('option', { value: 'other' }, 'Other')
  );
  const noteInput = el('input', { id: 'pay-note', type: 'text', maxlength: 160, placeholder: 'Optional reference or note' });

  openFormModal({
    title: `Record Settlement: ${fromMember?.displayName || fromMember?.name} → ${toMember?.displayName || toMember?.name}`,
    introNode: el('p', { className: 'small muted field-full', textContent: 'Recording a settlement updates member net balances without changing total trip spend.' }),
    submitLabel: 'Confirm Payment',
    fields: [
      el('div', { className: 'field' }, el('label', { for: 'pay-amount', textContent: `Amount (${trip.baseCurrency})` }), amountInput),
      el('div', { className: 'field' }, el('label', { for: 'pay-method', textContent: 'Payment Method' }), methodSelect),
      el('div', { className: 'field field-full' }, el('label', { for: 'pay-note', textContent: 'Note' }), noteInput)
    ],
    onSubmit: async () => {
      const payload = { fromMemberId: transfer.fromMemberId, toMemberId: transfer.toMemberId, amount: amountInput.value, method: methodSelect.value, note: noteInput.value };
      const check = validateSettlementPaymentInput(payload, trip.baseCurrency);
      if (check.error) throw new Error(check.error);
      await onConfirm(payload);
    }
  });
}

function buildSummaryText(trip, analytics, memberById) {
  const transferLines = analytics.transfers.length === 0
    ? ['All balances are settled!']
    : analytics.transfers.map((t) => {
        const fromName = memberById.get(t.fromMemberId)?.displayName || memberById.get(t.fromMemberId)?.name;
        const toName = memberById.get(t.toMemberId)?.displayName || memberById.get(t.toMemberId)?.name;
        return `• ${fromName} pays ${toName}: ${formatMoney(t.amountMinor, trip.baseCurrency)}`;
      });

  return [
    `*${trip.name}* (${trip.origin} → ${trip.destination})`,
    `Total Spend: ${formatMoney(analytics.totalMinor, trip.baseCurrency)} (${analytics.expenseCount} expenses)`,
    `Avg Per Person: ${formatMoney(analytics.perPersonAverageMinor, trip.baseCurrency)}`,
    '',
    '*Minimized Settlement Plan:*',
    ...transferLines
  ].join('\n');
}

function buildTransferRow({ transfer, trip, memberById, decimals, viewer, onRecordSettlement }) {
  const from = memberById.get(transfer.fromMemberId);
  const to = memberById.get(transfer.toMemberId);
  const amountMajor = fromMinorUnits(transfer.amountMinor, trip.baseCurrency).toFixed(decimals);
  const upiHref = trip.baseCurrency === 'INR' && to?.upiId
    ? `upi://pay?pa=${encodeURIComponent(to.upiId)}&pn=${encodeURIComponent(to.name)}&am=${amountMajor}&cu=INR&tn=${encodeURIComponent(`TripSplit ${trip.name}`)}`
    : null;

  return el('div', { className: 'transfer-card' },
    el('div', { style: 'display:flex;align-items:center;gap:0.55rem;' },
      avatarBadge(from?.displayName || from?.name || 'M', from?._idx || 0),
      el('div', {},
        el('div', {},
          el('span', { className: 'strong', textContent: from?.displayName || from?.name || 'Member' }),
          el('span', { className: 'muted', textContent: ' pays ' }),
          el('span', { className: 'strong', textContent: to?.displayName || to?.name || 'Member' })
        ),
        to?.upiId ? el('div', { className: 'xs muted mono', textContent: `UPI: ${to.upiId}` }) : null
      )
    ),
    el('div', { style: 'display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;' },
      el('span', { className: 'strong', style: 'font-size:1.05rem;', textContent: formatMoney(transfer.amountMinor, trip.baseCurrency) }),
      upiHref ? el('a', { className: 'btn btn-secondary btn-sm', href: upiHref, textContent: 'Pay UPI' }) : null,
      viewer ? el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => openMarkPaidModal(transfer, from, to, trip, onRecordSettlement) }, icon('check', 13), 'Mark Paid') : null
    )
  );
}

function buildSettlementCard({ trip, analytics, memberById, decimals, viewer, summaryText, onRecordSettlement }) {
  const emptyMsg = analytics.expenseCount > 0
    ? 'All settled! Every member’s balance is now zero — 0 transfers remaining.'
    : 'Everyone is even — 0 settlement transfers needed.';

  return el('div', { className: 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap;' },
      el('div', {},
        el('div', { style: 'display:flex;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.25rem;' },
          el('span', { className: 'pill pill-primary', textContent: trip.status === TRIP_STATUS.CLOSED ? 'Final Closed Settlement' : 'Live Settlement Preview' }),
          analytics.savedTransactions > 0 ? el('span', { className: 'pill pill-success', textContent: `Simplified: ${analytics.rawPairwiseCount} debts → ${analytics.transfers.length} transfers` }) : null,
          analytics.totalSettledMinor > 0 ? el('span', { className: 'pill pill-warning', textContent: `${formatMoney(analytics.totalSettledMinor, trip.baseCurrency)} already settled` }) : null
        ),
        el('h2', { textContent: 'Minimized Settlement Plan' }),
        el('p', { className: 'xs muted', textContent: 'Circular debts (A→B→C→A) and mutual balances are automatically eliminated.' })
      ),
      el('div', { className: 'stop-actions' },
        el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => copyToClipboard(summaryText, 'Settlement summary copied!') }, icon('copy', 13), 'Copy Summary'),
        el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => api.downloadExport(trip.joinCode, 'csv').catch((err) => showToast(err.message, 'error')) }, icon('download', 13), 'CSV'),
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => api.downloadExport(trip.joinCode, 'json').catch((err) => showToast(err.message, 'error')), textContent: 'JSON' }),
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => window.print() }, icon('printer', 13), 'Print')
      )
    ),
    el('div', { className: 'mt-md' },
      analytics.transfers.length === 0
        ? el('div', { className: analytics.expenseCount > 0 ? 'settled-banner small' : 'card-inset small', textContent: emptyMsg })
        : analytics.transfers.map((transfer) => buildTransferRow({ transfer, trip, memberById, decimals, viewer, onRecordSettlement }))
    )
  );
}

function buildPaymentHistoryCard({ settlementPayments, memberById, trip, viewer, isAdmin, onDeleteSettlement }) {
  if (settlementPayments.length === 0) return null;
  return el('div', { className: 'card' },
    el('h2', { textContent: `Recorded Settlement Payments (${settlementPayments.length})` }),
    el('div', { className: 'mt-sm' }, settlementPayments.map((p) => {
      const from = memberById.get(p.fromMemberId);
      const to = memberById.get(p.toMemberId);
      const canRevert = viewer && (isAdmin || p.createdBy === viewer.id || p.fromMemberId === viewer.id || p.toMemberId === viewer.id);
      return el('div', { className: 'list-row' },
        el('div', {},
          el('div', { style: 'display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.2rem;' },
            el('span', { className: 'pill pill-success', textContent: p.method.toUpperCase() }),
            el('span', { className: 'xs muted', textContent: formatShortDate(p.paidAt) })
          ),
          el('div', { className: 'small' }, el('strong', { textContent: from?.displayName || from?.name || 'Member' }), el('span', { className: 'muted', textContent: ' paid ' }), el('strong', { textContent: to?.displayName || to?.name || 'Member' })),
          p.note ? el('div', { className: 'xs muted', textContent: p.note }) : null
        ),
        el('div', { style: 'display:flex;align-items:center;gap:0.5rem;' },
          el('span', { className: 'strong text-positive', textContent: formatMoney(p.amountMinor, trip.baseCurrency) }),
          canRevert ? el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => onDeleteSettlement(p.id), textContent: 'Revert' }) : null
        )
      );
    }))
  );
}

function buildBalancesTableCard(trip, analytics) {
  return el('div', { className: 'card' },
    el('h2', { textContent: 'Member Balances' }),
    el('div', { className: 'table-wrap mt-sm' },
      el('table', {},
        el('thead', {}, el('tr', {}, ['Member', 'Status', 'Paid', 'Consumed', 'Settled', 'Net Balance'].map((h) => el('th', { textContent: h })))),
        el('tbody', {}, analytics.memberBalances.map((m) => {
          const settledDelta = (m.settledPaidMinor || 0) - (m.settledReceivedMinor || 0);
          const netText = m.netMinor > 0 ? `+${formatMoney(m.netMinor, trip.baseCurrency)} (owed)` : m.netMinor < 0 ? `${formatMoney(m.netMinor, trip.baseCurrency)} (owes)` : formatMoney(0, trip.baseCurrency);
          return el('tr', {},
            el('td', { className: 'strong', textContent: m.displayName || m.name }),
            el('td', { className: 'xs muted', textContent: m.status === MEMBER_STATUS.ACTIVE ? 'Active' : `Left ${m.leftAt?.slice(0, 10) || ''}` }),
            el('td', { textContent: formatMoney(m.paidMinor, trip.baseCurrency) }),
            el('td', { textContent: formatMoney(m.consumedMinor, trip.baseCurrency) }),
            el('td', { className: 'xs muted', textContent: settledDelta === 0 ? '—' : `${settledDelta > 0 ? '+' : ''}${formatMoney(settledDelta, trip.baseCurrency)}` }),
            el('td', { className: m.netMinor > 0 ? 'text-positive' : m.netMinor < 0 ? 'text-negative' : 'muted', textContent: netText })
          );
        }))
      )
    )
  );
}

/**
 * Render the Settlement & Analytics tab view.
 * @param {HTMLElement} container
 * @param {object} handlers
 */
export function renderSettlementView(container, handlers) {
  const snap = state.snapshot;
  if (!snap) return;

  const { trip, members, analytics, settlementPayments = [] } = snap;
  const viewer = snap.viewer;
  const isAdmin = viewer?.role === MEMBER_ROLES.ADMIN;
  const memberById = new Map(members.map((m, i) => [m.id, { ...m, _idx: i }]));
  const decimals = getCurrencyInfo(trip.baseCurrency).minorFactor === 1 ? 0 : 2;
  const summaryText = buildSummaryText(trip, analytics, memberById);

  const settlementCard = buildSettlementCard({ trip, analytics, memberById, decimals, viewer, summaryText, onRecordSettlement: handlers.onRecordSettlement });
  const historyCard = buildPaymentHistoryCard({ settlementPayments, memberById, trip, viewer, isAdmin, onDeleteSettlement: handlers.onDeleteSettlement });
  const balancesTable = buildBalancesTableCard(trip, analytics);
  const analyticsCard = el('div', { className: 'card' },
    el('h2', { textContent: 'Spending Analytics' }),
    el('div', { className: 'charts-grid' },
      renderCategoryChart(analytics.categoryBreakdown, analytics.totalMinor, trip.baseCurrency),
      renderDayTrendChart(analytics.dayTrend, trip.baseCurrency),
      renderPaidVsConsumedChart(analytics.memberBalances, trip.baseCurrency),
      renderStopSpendChart(analytics.stopBreakdown, analytics.totalMinor, trip.baseCurrency)
    )
  );

  mount(container, settlementCard, historyCard, balancesTable, analyticsCard);
}
