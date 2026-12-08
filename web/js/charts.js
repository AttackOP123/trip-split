/**
 * Accessible, zero-dependency SVG analytics charts for TripSplit.
 */

import { el, formatMoney, svgEl } from './dom.js';

/**
 * Renders a Category-wise Spend Donut + Breakdown Legend.
 */
export function renderCategoryChart(categories, totalMinor, currency) {
  const active = categories.filter((c) => c.totalMinor > 0);
  if (active.length === 0 || totalMinor <= 0) {
    return el('div', { className: 'card-inset' },
      el('h3', { textContent: 'Category Breakdown' }),
      el('p', { className: 'muted small', textContent: 'Log expenses to view category distribution.' })
    );
  }

  const size = 160;
  const cx = 80;
  const cy = 80;
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  const rings = active.map((cat) => {
    const fraction = cat.totalMinor / totalMinor;
    const dash = fraction * circumference;
    const circle = svgEl('circle', {
      cx,
      cy,
      r: radius,
      fill: 'none',
      stroke: cat.color,
      'stroke-width': 22,
      'stroke-dasharray': `${dash} ${circumference - dash}`,
      'stroke-dashoffset': -offset,
      transform: `rotate(-90 ${cx} ${cy})`
    }, svgEl('title', {}, `${cat.label}: ${formatMoney(cat.totalMinor, currency)} (${cat.percent}%)`));
    offset += dash;
    return circle;
  });

  const svg = svgEl(
    'svg',
    { viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: 'img', 'aria-label': 'Category spending breakdown donut chart' },
    svgEl('title', {}, 'Category Spending Breakdown'),
    ...rings,
    svgEl('text', { x: cx, y: cy - 3, 'text-anchor': 'middle', fill: 'currentColor', 'font-size': 12, 'font-weight': 700 }, formatMoney(totalMinor, currency)),
    svgEl('text', { x: cx, y: cy + 14, 'text-anchor': 'middle', fill: 'var(--text-muted)', 'font-size': 10 }, 'Total Spend')
  );

  const legend = el('div', { className: 'mt-sm', style: 'flex:1;min-width:150px;' },
    active.map((cat) =>
      el('div', { className: 'small', style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.35rem;' },
        el('span', { style: 'display:inline-flex;align-items:center;gap:0.4rem;' },
          el('span', { style: `width:10px;height:10px;border-radius:3px;background:${cat.color};display:inline-block;flex-shrink:0;`, 'aria-hidden': 'true' }),
          cat.label
        ),
        el('span', { className: 'strong', textContent: `${formatMoney(cat.totalMinor, currency)} (${cat.percent}%)` })
      )
    )
  );

  const srCatTable = el('table', { className: 'sr-only' },
    el('caption', { textContent: 'Category spending breakdown' }),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'Category' }), el('th', { scope: 'col', textContent: 'Amount' }), el('th', { scope: 'col', textContent: 'Share' }))),
    el('tbody', {}, active.map((cat) =>
      el('tr', {}, el('td', { textContent: cat.label }), el('td', { textContent: formatMoney(cat.totalMinor, currency) }), el('td', { textContent: `${cat.percent}%` }))
    ))
  );

  return el('div', { className: 'card-inset' },
    el('h3', { textContent: 'Category Breakdown' }),
    el('div', { style: 'display:flex;align-items:center;gap:1rem;flex-wrap:wrap;margin-top:0.5rem;' }, svg, legend),
    srCatTable
  );
}

/**
 * Renders Day-wise Spending Trend SVG bar chart (horizontally scales so labels never overlap).
 */
export function renderDayTrendChart(dayTrend, currency) {
  if (!dayTrend || dayTrend.length === 0) {
    return el('div', { className: 'card-inset' },
      el('h3', { textContent: 'Day-wise Spending Trend' }),
      el('p', { className: 'muted small', textContent: 'No dated expenses yet.' })
    );
  }

  const width = Math.max(340, dayTrend.length * 60);
  const height = 180;
  const padL = 14;
  const padR = 14;
  const padT = 24;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = Math.max(...dayTrend.map((d) => d.totalMinor), 1);
  const slotW = plotW / dayTrend.length;
  const barW = Math.min(34, Math.max(16, slotW * 0.56));

  const bars = dayTrend.map((d, idx) => {
    const barH = Math.max(4, (d.totalMinor / maxVal) * plotH);
    const x = padL + idx * slotW + (slotW - barW) / 2;
    const y = padT + (plotH - barH);
    return svgEl('g', {},
      svgEl('rect', {
        x, y, width: barW, height: barH, rx: 4, fill: 'var(--primary)'
      }, svgEl('title', {}, `${d.date}: ${formatMoney(d.totalMinor, currency)} (${d.count} expenses)`)),
      svgEl('text', {
        x: x + barW / 2, y: y - 6, 'text-anchor': 'middle', fill: 'var(--text-muted)', 'font-size': 9.5
      }, formatMoney(d.totalMinor, currency)),
      svgEl('text', {
        x: x + barW / 2, y: height - 10, 'text-anchor': 'middle', fill: 'var(--text-muted)', 'font-size': 9.5
      }, d.date.slice(5))
    );
  });

  const svg = svgEl(
    'svg',
    { viewBox: `0 0 ${width} ${height}`, width: '100%', style: `min-width:${Math.min(width, 340)}px;`, role: 'img', 'aria-label': 'Day-wise spending bar chart' },
    svgEl('title', {}, 'Day-wise Spending Trend'),
    svgEl('line', { x1: padL, y1: padT + plotH, x2: width - padR, y2: padT + plotH, stroke: 'var(--border)' }),
    ...bars
  );

  const srTable = el('table', { className: 'sr-only' },
    el('caption', { textContent: 'Day-wise spending breakdown' }),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'Date' }), el('th', { scope: 'col', textContent: 'Amount' }), el('th', { scope: 'col', textContent: 'Expenses' }))),
    el('tbody', {}, dayTrend.map((d) =>
      el('tr', {},
        el('td', { textContent: d.date }),
        el('td', { textContent: formatMoney(d.totalMinor, currency) }),
        el('td', { textContent: String(d.count) })
      )
    ))
  );

  return el('div', { className: 'card-inset' },
    el('h3', { textContent: 'Day-wise Spending Trend' }),
    el('div', { className: 'chart-scroll' }, svg),
    srTable
  );
}

/**
 * Renders Paid vs Consumed Comparison horizontal bar chart per member.
 */
export function renderPaidVsConsumedChart(memberBalances, currency) {
  if (!memberBalances || memberBalances.length === 0) {
    return el('div', { className: 'card-inset' },
      el('h3', { textContent: 'Paid vs. Consumed Share' }),
      el('p', { className: 'muted small', textContent: 'No member spending data yet.' })
    );
  }

  const maxMinor = Math.max(
    ...memberBalances.map((m) => Math.max(m.paidMinor, m.consumedMinor)),
    1
  );

  const rows = memberBalances.map((m) => {
    const paidPct = m.paidMinor > 0 ? Math.max(2, Math.round((m.paidMinor / maxMinor) * 100)) : 0;
    const consPct = m.consumedMinor > 0 ? Math.max(2, Math.round((m.consumedMinor / maxMinor) * 100)) : 0;
    return el('div', { style: 'margin-bottom:0.75rem;' },
      el('div', { className: 'small strong', style: 'display:flex;justify-content:space-between;gap:0.5rem;' },
        el('span', { textContent: m.displayName || m.name }),
        el('span', { className: 'muted xs', textContent: `Paid ${formatMoney(m.paidMinor, currency)} · Share ${formatMoney(m.consumedMinor, currency)}` })
      ),
      el('div', { style: 'display:flex;flex-direction:column;gap:4px;margin-top:4px;' },
        el('div', { style: 'background:var(--border);height:8px;border-radius:99px;overflow:hidden;', title: `Paid: ${formatMoney(m.paidMinor, currency)}` },
          el('div', { style: `width:${paidPct}%;height:100%;background:var(--primary);` })
        ),
        el('div', { style: 'background:var(--border);height:8px;border-radius:99px;overflow:hidden;', title: `Consumed: ${formatMoney(m.consumedMinor, currency)}` },
          el('div', { style: `width:${consPct}%;height:100%;background:var(--accent);` })
        )
      )
    );
  });

  return el('div', { className: 'card-inset' },
    el('h3', { textContent: 'Paid vs. Actually Consumed' }),
    el('p', { className: 'xs muted' },
      el('span', { style: 'color:var(--primary);font-weight:700;', textContent: '■ Paid  ' }),
      el('span', { style: 'color:var(--accent);font-weight:700;', textContent: '■ Consumed Share' })
    ),
    ...rows
  );
}

/**
 * Renders Spend by Route Stop horizontal bar chart.
 */
export function renderStopSpendChart(stopBreakdown, totalMinor, currency) {
  const nonZero = (stopBreakdown || []).filter((s) => s.totalMinor > 0);
  if (nonZero.length === 0 || totalMinor <= 0) {
    return el('div', { className: 'card-inset' },
      el('h3', { textContent: 'Spend by Route Stop' }),
      el('p', { className: 'muted small', textContent: 'Link expenses to stops to see location spending.' })
    );
  }

  const maxMinor = Math.max(...nonZero.map((s) => s.totalMinor), 1);
  const srStopTable = el('table', { className: 'sr-only' },
    el('caption', { textContent: 'Spending by route stop' }),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col', textContent: 'Stop' }), el('th', { scope: 'col', textContent: 'Amount' }), el('th', { scope: 'col', textContent: 'Share' }))),
    el('tbody', {}, nonZero.map((s) =>
      el('tr', {}, el('td', { textContent: s.name }), el('td', { textContent: formatMoney(s.totalMinor, currency) }), el('td', { textContent: `${Math.round((s.totalMinor / totalMinor) * 100)}%` }))
    ))
  );

  return el('div', { className: 'card-inset' },
    el('h3', { textContent: 'Spend by Route Stop' }),
    el('div', { className: 'mt-sm' },
      nonZero.map((s) => {
        const pct = Math.max(3, Math.round((s.totalMinor / maxMinor) * 100));
        const sharePct = Math.round((s.totalMinor / totalMinor) * 100);
        return el('div', { style: 'margin-bottom:0.65rem;' },
          el('div', { className: 'small', style: 'display:flex;justify-content:space-between;gap:0.5rem;' },
            el('span', { className: 'strong', textContent: s.name }),
            el('span', { className: 'xs muted', textContent: `${formatMoney(s.totalMinor, currency)} (${sharePct}%)` })
          ),
          el('div', {
            className: 'progress-track',
            role: 'progressbar',
            'aria-label': `${s.name} share of trip spend`,
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': sharePct
          },
            el('div', { className: 'progress-fill', style: `width:${pct}%;` })
          )
        );
      })
    ),
    srStopTable
  );
}
