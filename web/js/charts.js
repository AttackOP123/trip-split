/**
 * Accessible, zero-dependency SVG analytics charts for TripSplit.
 */

import { el, formatMoney, svgEl } from './dom.js';

/**
 * Renders a Category-wise Spend Donut + Breakdown Bar chart.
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

  const legend = el('div', { className: 'mt-sm' },
    active.map((cat) =>
      el('div', { className: 'small', style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.35rem;' },
        el('span', { style: 'display:inline-flex;align-items:center;gap:0.4rem;' },
          el('span', { style: `width:10px;height:10px;border-radius:3px;background:${cat.color};display:inline-block;`, 'aria-hidden': 'true' }),
          cat.label
        ),
        el('span', { className: 'strong', textContent: `${formatMoney(cat.totalMinor, currency)} (${cat.percent}%)` })
      )
    )
  );

  return el('div', { className: 'card-inset' },
    el('h3', { textContent: 'Category Breakdown' }),
    el('div', { style: 'display:flex;align-items:center;gap:1rem;flex-wrap:wrap;margin-top:0.5rem;' }, svg, legend)
  );
}

/**
 * Renders Day-wise Spending Trend SVG bar chart.
 */
export function renderDayTrendChart(dayTrend, currency) {
  if (!dayTrend || dayTrend.length === 0) {
    return el('div', { className: 'card-inset' },
      el('h3', { textContent: 'Day-wise Spending Trend' }),
      el('p', { className: 'muted small', textContent: 'No dated expenses yet.' })
    );
  }

  const width = 340;
  const height = 175;
  const padL = 12;
  const padR = 12;
  const padT = 22;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = Math.max(...dayTrend.map((d) => d.totalMinor), 1);
  const slotW = plotW / dayTrend.length;
  const barW = Math.min(34, Math.max(12, slotW * 0.56));

  const bars = dayTrend.map((d, idx) => {
    const barH = Math.max(4, (d.totalMinor / maxVal) * plotH);
    const x = padL + idx * slotW + (slotW - barW) / 2;
    const y = padT + (plotH - barH);
    return svgEl('g', {},
      svgEl('rect', {
        x,
        y,
        width: barW,
        height: barH,
        rx: 4,
        fill: 'var(--primary)'
      }, svgEl('title', {}, `${d.date}: ${formatMoney(d.totalMinor, currency)} (${d.count} expenses)`)),
      svgEl('text', {
        x: x + barW / 2,
        y: y - 5,
        'text-anchor': 'middle',
        fill: 'var(--text-muted)',
        'font-size': 9
      }, formatMoney(d.totalMinor, currency)),
      svgEl('text', {
        x: x + barW / 2,
        y: height - 10,
        'text-anchor': 'middle',
        fill: 'var(--text-muted)',
        'font-size': 9
      }, d.date.slice(5))
    );
  });

  const svg = svgEl(
    'svg',
    { viewBox: `0 0 ${width} ${height}`, width: '100%', role: 'img', 'aria-label': 'Day-wise spending bar chart' },
    svgEl('title', {}, 'Day-wise Spending Trend'),
    svgEl('line', { x1: padL, y1: padT + plotH, x2: width - padR, y2: padT + plotH, stroke: 'var(--border)' }),
    ...bars
  );

  return el('div', { className: 'card-inset' },
    el('h3', { textContent: 'Day-wise Spending Trend' }),
    svg
  );
}

/**
 * Renders Paid vs Consumed Comparison horizontal SVG bar chart per member.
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
    const paidPct = Math.round((m.paidMinor / maxMinor) * 100);
    const consPct = Math.round((m.consumedMinor / maxMinor) * 100);
    return el('div', { style: 'margin-bottom:0.75rem;' },
      el('div', { className: 'small strong', style: 'display:flex;justify-content:space-between;' },
        el('span', { textContent: m.name }),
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
