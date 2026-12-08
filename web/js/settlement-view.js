/**
 * Live Balances, End-of-Trip Analytics Charts, Minimized Settlement Plan,
 * 1-Click Settlement Payment Recording, and Share/Export.
 */

import { MEMBER_ROLES } from '/shared/constants.js';
import { fromMinorUnits, getCurrencyInfo, validateSettlementPaymentInput } from '/shared/validation.js';
import { api } from './api-client.js';
import {
  avatarBadge,
  closeModal,
  copyToClipboard,
  el,
  formatMoney,
  formatShortDate,
  getAmountStep,
  guardNumericInput,
  mount,
  openModal,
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
  const errBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });
  const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary', textContent: 'Confirm Payment' });

  openModal(`Record Settlement: ${fromMember?.displayName || fromMember?.name} → ${toMember?.displayName || toMember?.name}`, el('form', {
    className: 'grid-form',
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      errBox.hidden = true;
      const payload = {
        fromMemberId: transfer.fromMemberId,
        toMemberId: transfer.toMemberId,
        amount: amountInput.value,
        method: methodSelect.value,
        note: noteInput.value
      };
      const check = validateSettlementPaymentInput(payload, trip.baseCurrency);
      if (check.error) {
        errBox.textContent = check.error;
        errBox.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      try {
        await onConfirm(payload);
        closeModal();
      } catch (err) {
        errBox.textContent = err.message || 'Could not record payment.';
        errBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    }
  },
    el('p', { className: 'small muted field-full', textContent: 'Recording a settlement updates member net balances without changing total trip spend.' }),
    el('div', { className: 'field' }, el('label', { for: 'pay-amount', textContent: `Amount (${trip.baseCurrency})` }), amountInput),
    el('div', { className: 'field' }, el('label', { for: 'pay-method', textContent: 'Payment Method' }), methodSelect),
    el('div', { className: 'field field-full' }, el('label', { for: 'pay-note', textContent: 'Note' }), noteInput),
    errBox,
    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
      el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }),
      submitBtn
    )
  ));
}

export function renderSettlementView(container, handlers) {
  const snap = state.snapshot;
  if (!snap) return;

  const { trip, members, analytics, settlementPayments = [] } = snap;
  const viewer = snap.viewer;
  const isAdmin = viewer?.role === MEMBER_ROLES.ADMIN;
  const memberById = new Map(members.map((m, i) => [m.id, { ...m, _idx: i }]));
  const decimals = getCurrencyInfo(trip.baseCurrency).minorFactor === 1 ? 0 : 2;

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
            `• ${memberById.get(t.fromMemberId)?.displayName || memberById.get(t.fromMemberId)?.name} pays ${memberById.get(t.toMemberId)?.displayName || memberById.get(t.toMemberId)?.name}: ${formatMoney(t.amountMinor, trip.baseCurrency)}`
        ))
  ].join('\n');

  const settlementCard = el('div', { className: 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap;' },
      el('div', {},
        el('div', { style: 'display:flex;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.25rem;' },
          el('span', { className: 'pill pill-primary', textContent: trip.status === 'closed' ? 'Final Closed Settlement' : 'Live Settlement Preview' }),
          analytics.savedTransactions > 0
            ? el('span', { className: 'pill pill-success', textContent: `Simplified: ${analytics.rawPairwiseCount} debts → ${analytics.transfers.length} transfers` })
            : null,
          analytics.totalSettledMinor > 0
            ? el('span', { className: 'pill pill-warning', textContent: `${formatMoney(analytics.totalSettledMinor, trip.baseCurrency)} already settled` })
            : null
        ),
        el('h2', { textContent: 'Minimized Settlement Plan' }),
        el('p', { className: 'xs muted', textContent: 'Circular debts (A→B→C→A) and mutual balances are automatically eliminated.' })
      ),
      el('div', { className: 'stop-actions' },
        el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => copyToClipboard(summaryText, 'Settlement summary copied!') }, icon('copy', 13), 'Copy Summary'),
        el('button', {
          type: 'button', className: 'btn btn-secondary btn-sm',
          onClick: () => api.downloadExport(trip.joinCode, 'csv').catch((err) => showToast(err.message, 'error'))
        }, icon('download', 13), 'CSV'),
        el('button', {
          type: 'button', className: 'btn btn-ghost btn-sm',
          onClick: () => api.downloadExport(trip.joinCode, 'json').catch((err) => showToast(err.message, 'error')),
          textContent: 'JSON'
        }),
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => window.print() }, icon('printer', 13), 'Print')
      )
    ),
    el('div', { className: 'mt-md' },
      analytics.transfers.length === 0
        ? el('div', {
            className: analytics.expenseCount > 0 ? 'settled-banner small' : 'card-inset small',
            textContent: analytics.expenseCount > 0
              ? 'All settled! Every member’s balance is now zero — 0 transfers remaining.'
              : 'Everyone is even — 0 settlement transfers needed.'
          })
        : analytics.transfers.map((t) => {
            const from = memberById.get(t.fromMemberId);
            const to = memberById.get(t.toMemberId);
            const amountMajor = fromMinorUnits(t.amountMinor, trip.baseCurrency).toFixed(decimals);
            const upiHref =
              trip.baseCurrency === 'INR' && to?.upiId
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
                el('span', { className: 'strong', style: 'font-size:1.05rem;', textContent: formatMoney(t.amountMinor, trip.baseCurrency) }),
                upiHref ? el('a', { className: 'btn btn-secondary btn-sm', href: upiHref, textContent: 'Pay UPI' }) : null,
                viewer
                  ? el('button', {
                      type: 'button', className: 'btn btn-primary btn-sm',
                      onClick: () => openMarkPaidModal(t, from, to, trip, (payload) => handlers.onRecordSettlement(payload))
                    }, icon('check', 13), 'Mark Paid')
                  : null
              )
            );
          })
    )
  );

  const historyCard = settlementPayments.length > 0
    ? el('div', { className: 'card' },
        el('h2', { textContent: `Recorded Settlement Payments (${settlementPayments.length})` }),
        el('div', { className: 'mt-sm' },
          settlementPayments.map((p) => {
            const from = memberById.get(p.fromMemberId);
            const to = memberById.get(p.toMemberId);
            const canRevert = viewer && (isAdmin || p.createdBy === viewer.id || p.fromMemberId === viewer.id || p.toMemberId === viewer.id);
            return el('div', { className: 'list-row' },
              el('div', {},
                el('div', { style: 'display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.2rem;' },
                  el('span', { className: 'pill pill-success', textContent: p.method.toUpperCase() }),
                  el('span', { className: 'xs muted', textContent: formatShortDate(p.paidAt) })
                ),
                el('div', { className: 'small' },
                  el('strong', { textContent: from?.displayName || from?.name || 'Member' }),
                  el('span', { className: 'muted', textContent: ' paid ' }),
                  el('strong', { textContent: to?.displayName || to?.name || 'Member' })
                ),
                p.note ? el('div', { className: 'xs muted', textContent: p.note }) : null
              ),
              el('div', { style: 'display:flex;align-items:center;gap:0.5rem;' },
                el('span', { className: 'strong text-positive', textContent: formatMoney(p.amountMinor, trip.baseCurrency) }),
                canRevert
                  ? el('button', {
                      type: 'button', className: 'btn btn-ghost btn-sm',
                      onClick: () => handlers.onDeleteSettlement(p.id),
                      textContent: 'Revert'
                    })
                  : null
              )
            );
          })
        )
      )
    : null;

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
            el('th', { textContent: 'Settled' }),
            el('th', { textContent: 'Net Balance' })
          )
        ),
        el('tbody', {},
          analytics.memberBalances.map((m) => {
            const settledDelta = (m.settledPaidMinor || 0) - (m.settledReceivedMinor || 0);
            return el('tr', {},
              el('td', { className: 'strong', textContent: m.displayName || m.name }),
              el('td', { className: 'xs muted', textContent: m.status === 'active' ? 'Active' : `Left ${m.leftAt?.slice(0, 10) || ''}` }),
              el('td', { textContent: formatMoney(m.paidMinor, trip.baseCurrency) }),
              el('td', { textContent: formatMoney(m.consumedMinor, trip.baseCurrency) }),
              el('td', { className: 'xs muted', textContent: settledDelta === 0 ? '—' : `${settledDelta > 0 ? '+' : ''}${formatMoney(settledDelta, trip.baseCurrency)}` }),
              el('td', {
                className: m.netMinor > 0 ? 'text-positive' : m.netMinor < 0 ? 'text-negative' : 'muted',
                textContent:
                  m.netMinor > 0
                    ? `+${formatMoney(m.netMinor, trip.baseCurrency)} (owed)`
                    : m.netMinor < 0
                    ? `${formatMoney(m.netMinor, trip.baseCurrency)} (owes)`
                    : formatMoney(0, trip.baseCurrency)
              })
            );
          })
        )
      )
    )
  );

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
