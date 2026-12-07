# TripSplit

**Collaborative Group Trip Planner with Multi-Stop Routes and Smart Expense Settlement**

TripSplit solves the real-world chaos of group travel where itineraries evolve mid-trip, friends join late or leave early, travel modes vary leg-by-leg, and expenses accumulate across bookings and daily spends.

---

## Vertical & Problem Statement Alignment
- **Problem Vertical:** Group Travel Collaboration & Deterministic Shared Expense Settlement
- **Core Workflow:**
  1. **Plan:** Build a shared multi-stop route (`Origin → Stops → Destination`) with per-leg travel modes (`car`, `bus`, `train`, `flight`, `bike`, `walk`), arrival/departure timings, stay duration, and notes. Insert, edit, or reorder stops anytime—even in the middle of an ongoing trip.
  2. **Collaborate:** Invite friends via a shareable link or 6-character join code. Multiple users view and edit the same persisted trip with live `ETag`-cached polling sync and optimistic concurrency (`version` conflict detection). Includes `Trip Admin` and `Member` roles.
  3. **Track:** Log fixed upfront costs (hotel bookings, tickets) and day-to-day expenses with `Equal` or `Exact` splits, automatic late-joiner/early-leaver filtering, Admin overrides, and exact integer minor-unit rounding.
  4. **Settle:** View live net balances, close the trip for end-of-trip analytics charts (category donut, day-wise spend trend, paid vs. consumed comparison), and get a minimized settlement plan that eliminates circular debts.

---

## Tech Stack & Open-Source Dependencies
- **Frontend:** Vanilla HTML5, CSS3 design system (light/dark themes, mobile-first, `prefers-contrast` & `prefers-reduced-motion` support), ES Modules, accessible SVG charts & interactive SVG route map (zero frontend framework or CDN dependencies).
- **Backend & Serverless Adapter:** Node.js 22+ HTTP server (`src/server/index.js`) + Netlify Functions adapter (`netlify/functions/api.mjs`) sharing a unified Web `Request`/`Response` API router (`src/api/router.js`).
- **Database:** PostgreSQL (`pg` v8.23.1) for production (`DATABASE_URL` — compatible with Neon, Supabase, Render Postgres, or Netlify DB) + built-in `node:sqlite` for zero-config local development and automated tests.
- **Declared Dependencies:** `pg` (PostgreSQL client). All tests, linting, and static bundling use Node.js built-ins.

---

## How Late-Joiner, Rounding & Debt-Simplification Logic Works

### 1. Exact Minor-Unit Arithmetic & Rounding (`src/shared/validation.js`, `src/shared/settlement.js`)
- Decimal inputs (e.g., `"2400.50"`) are parsed via string digit splitting directly into integer minor units (paise/cents) to eliminate IEEE-754 floating-point drift.
- For an **Equal Split** of `totalMinor` across `n` participants, each participant receives `Math.floor(totalMinor / n)` and the remainder `totalMinor % n` distributes `+1` minor unit deterministically across the first `remainder` participants. Thus `sum(shares) === totalMinor` always holds down to the last cent/paisa.
- **Self-pay handling:** When the payer is also included in the split, their net effect is `paidMinor - ownShareMinor`, so they never owe themselves.

### 2. Late-Joiner & Early-Leaver Rule (`isMemberEligibleForExpense`)
- Every member stores `joinedAt` (recorded when joining) and optional `leftAt` (recorded when marked left/inactive).
- When logging an expense dated `expenseDate`:
  - A member is **automatically eligible** only if `joinedAt <= expenseDate` and (`leftAt` is unset OR `expenseDate <= leftAt`).
  - Late joiners (e.g., joining on Day 4) are **automatically excluded** from earlier Day 1 fixed hotel bookings and Day 2 dinners.
  - Early leavers are **automatically excluded** from expenses after their exit date/time.
  - **Admin Override:** Only an authenticated `Trip Admin` can toggle `adminOverride: true` to explicitly include an out-of-window member (flagged visibly on the expense).

### 3. Minimal-Transaction Debt Simplification (`simplifyDebts`)
1. Aggregate each member's `netMinor = paidMinor - consumedMinor` (`> 0` creditor, `< 0` debtor).
2. **Exact-Pair Matching:** Settle any debtor whose debt exactly matches a creditor's credit in 1 transfer.
3. **Greedy Min-Cash-Flow:** Iteratively match the largest remaining debtor with the largest remaining creditor for `min(debt, credit)` until all balances reach `0`.
4. Circular debts (e.g., `A → B → C → A`) cancel out automatically (`0` transfers), and total transfers never exceed `N - 1`.

---

## Extra Features Implemented (Working on Live Deployment)
1. **All Trips Directory (Ongoing & Past Settled Trips):** Dedicated dashboard organizing active journeys and completed trips with search, status filtering (`All`, `Ongoing`, `Past & Settled`), spend totals, and two pre-filled showcase trips: **`RAJ2026`** (*Rajasthan Explorer*, Ongoing with Day 4 late joiner Neha) and **`GOA2025`** (*Goa Coastal Weekend*, Past & Settled with Day 2 early leaver Tanya).
2. **Collaborative Food, Stay, Activity & Checklist Planner (`Food & Plans`):** Plan restaurants, local dishes, hotel bookings, sightseeing, and shared packing checklists per stop, update status (`planned → booked → done`), and convert any planned meal or booking into an expense in 1 click.
3. **Dining Tax/Tip % & Weighted Shares Splitting:** Split restaurant bills by portions/shares (`2x`, `1x`) with optional GST/VAT & tip percentages computed deterministically in integer minor units alongside Equal and Exact splits.
4. **Interactive SVG Route Map & Curated Stop Guide:** Plots stops with leg travel-mode badges; clicking any stop displays Haversine distance/duration estimates, top places to visit, local foods, and travel tips (works 100% offline, with optional Gemini AI enrichment via `GEMINI_API_KEY`—strictly for tips, never money).
5. **Multi-Currency Expense Conversion:** Log expenses in `INR`, `USD`, `EUR`, `GBP`, `AED`, `SGD`, `THB`, or `JPY` with editable conversion rates stored alongside base-currency minor units.
6. **Optimistic Concurrency (`version` + `409 Conflict`) & Live `ETag`/`304` Sync:** Simultaneous edits are protected by transactional version checks and low-bandwidth conditional polling.
7. **Before vs. After Debt-Simplification Metric & Exports:** Displays how many raw pairwise debts were eliminated, plus **WhatsApp Summary Copy**, **UPI Deep Links** (`upi://pay?...` for INR), **CSV Export** (with formula-injection protection), **JSON Export**, and **Print / PDF**.
8. **Strict Input Validation & Hygiene:** Rejects impossible calendar dates (e.g., Feb 30), punctuation-only strings, malformed UPI IDs, negative/scientific-notation numbers, and `leftAt < joinedAt` transitions on both client and server.

---

## Local Setup & Commands

```bash
# 1. Install dependencies (Node.js 22+ required)
npm install

# 2. Optional: configure environment variables
cp .env.example .env

# 3. Start local server (uses zero-config SQLite at .data/tripsplit.db by default)
npm start
# Open http://localhost:3000
```

### Verification Scripts
```bash
npm run lint    # Syntax, XSS sink, secret scan, and modularity checks across all JS modules
npm test        # Unit, 500-trial fuzz, SQLite persistence/concurrency, HTTP API/RBAC, and a11y tests
npm run build   # Builds static Netlify publish directory at _site/
```

---

## Environment Variables (`.env.example`)
| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | HTTP server port for local/Render/Docker (`3000` default) |
| `DATABASE_URL` | Prod | PostgreSQL connection string (Neon, Supabase, Render Postgres, Netlify DB). Omit locally to use SQLite |
| `SQLITE_PATH` | No | Local SQLite file path (default `.data/tripsplit.db`) |
| `SESSION_SECRET` | Recommended | HMAC secret for member session tokens |
| `GEMINI_API_KEY` | No | Optional key for AI stop travel/food tips (falls back cleanly to built-in curated guide) |

---

## Deployment Guide

### Option 1: Netlify (Static `_site/` + Netlify Functions + Free Neon/Supabase PostgreSQL)
1. Provision a free PostgreSQL database on [Neon](https://neon.tech) or [Supabase](https://supabase.com) (no billing/credit card required) and copy its `DATABASE_URL`.
2. Push this repository to GitHub (single `main` branch).
3. Import the repo in Netlify:
   - **Build command:** `npm run lint && npm test && npm run build`
   - **Publish directory:** `_site`
   - **Functions directory:** `netlify/functions` (configured automatically in `netlify.toml`)
4. In Netlify **Site configuration → Environment variables**, add `DATABASE_URL` (and optionally `SESSION_SECRET`) with **Functions** scope enabled, then trigger deploy. Migrations and the `RAJ2026` demo trip run automatically on first API request (or manually via `npm run db:migrate`).

### Option 2: Render / Railway / Docker
1. Create a Web Service from this repo (or `Dockerfile`), attach a PostgreSQL database, set `DATABASE_URL`, and use `npm start`.
