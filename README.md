# TripSplit

**Collaborative Group Trip Planner with Multi-Stop Routes and Smart Expense Settlement**

TripSplit is a production-ready collaborative travel workspace where groups register accounts, plan dynamic multi-stop itineraries with per-leg travel modes, track shared expenses with automatic late-joiner and early-leaver fairness, and settle up in minimal transfers.

---

## Core Workflow
1. **Try Live Demo or Register:** Click **Try Pre-filled Demo Trip (Rajasthan)** on the home page for a 1-click interactive workspace (`Rajasthan Roadtrip (Demo)`), or create an account (`scrypt` salted password hashing + bearer session persistence) and open any trip via shareable link or join code.
2. **Plan:** Build a shared multi-stop route (`Origin → Stops → Destination`) with per-leg travel modes (`car`, `bus`, `train`, `flight`, `bike`, `walk`), arrival/departure timings, stay duration, and notes. Insert, edit, or reorder stops anytime.
3. **Collaborate:** Invite friends via a shareable link or 8-character CSPRNG join code (`XXXX-XXXX`). Trip Admins can pause/resume invites or rotate join codes anytime to revoke old links. Live `ETag`-cached polling (with exponential backoff) + PostgreSQL `FOR UPDATE` row locking + optimistic concurrency (`version` + `409 Conflict`) protect simultaneous edits.
4. **Track:** Log fixed upfront costs (single or **multiple payers**) and daily expenses with **Hotel / Restaurant / Cab / Place Name** tracking, `Equal`, `Weighted Shares`, `Exact`, or **By Sections** (mixing Automatic + Manual splits within one bill), automatic late-joiner/early-leaver filtering, Admin overrides, personal lent/owes impact badges, and exact integer minor-unit rounding.
5. **Settle:** View live net balances, close the trip for end-of-trip analytics charts (category donut, day-wise spend trend, paid vs. consumed comparison, spend by route stop), get a minimized settlement plan eliminating circular debts, and record actual repayments with 1-click **Mark Paid**.

---

## Tech Stack & Security
- **Frontend:** Vanilla HTML5, CSS3 design system (light/dark themes, mobile-first, `prefers-contrast` & `prefers-reduced-motion` support), ES Modules, custom vector SVG icons, accessible SVG analytics charts & interactive SVG route flowchart (zero frontend framework or external CDN dependencies).
- **Backend & Serverless Adapter:** Node.js 22+ HTTP server (`src/server/index.js`) + Netlify Functions adapter (`netlify/functions/api.mjs`) sharing a unified Web `Request`/`Response` API router (`src/api/router.js` + `src/api/trip-routes.js`).
- **Database:** PostgreSQL (`pg` v8.23.1) for production (`DATABASE_URL` / `SUPABASE_DB_URL`) + built-in `node:sqlite` for zero-config local development and automated tests.
- **Authentication & Join Codes:**
  - User passwords hashed with `crypto.scryptSync` + 16-byte random salt and verified with `crypto.timingSafeEqual`.
  - Join codes generated via `crypto.randomBytes(8)` over an unambiguous 32-character alphabet (`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, excluding `0/O/1/I`, zero modulo bias, >1 trillion combinations), formatted as `XXXX-XXXX`, toggleable and rotatable by the Trip Admin.

---

## How Late-Joiner, Rounding & Debt-Simplification Logic Works
- **Exact Minor-Unit Arithmetic:** Decimal inputs convert via string digit splitting into integer minor units (paise/cents). Tax and tip % scale via integer basis points. Weighted splits use `BigInt` micro-share scaling + largest-remainder tie-breaking, and remainders (`totalMinor % n`) distribute deterministically so `sum(shares) === totalMinor` always holds.
- **Late-Joiner & Early-Leaver Guard:** Members are eligible only for expenses dated within `[joinedAt, leftAt]`. Admins can apply an explicit `adminOverride` when needed.
  - *Example (Pre-filled Rajasthan Demo):* Aman, Riya & Karan start on Day 1 (`₹9,000` hotel + `₹2,400` dinner → `₹3,800` each). Neha joins on Day 4 and only splits the Day 4 `₹1,200` scooter (`₹300` each). Total `₹12,600` settles in 3 transfers: Karan → Aman `₹2,900`, Riya → Aman `₹1,700`, Neha → Aman `₹300`.
- **Debt Simplification:** `O(N log N)` exact-pair matching + greedy min-cash-flow eliminates circular debts (`A → B → C → A`) and guarantees at most `N - 1` transfers. Recorded settlement payments update live balances without inflating total trip spend.

---

## Extra Features Implemented
1. **1-Click Pre-filled Rajasthan Demo & User Accounts:** Evaluators can launch an isolated pre-filled Rajasthan Roadtrip demo workspace in one click (`POST /api/demo`), or register/sign in with `scrypt`-backed accounts.
2. **CSPRNG Join Codes with Admin Controls:** Unambiguous 8-character codes (`XXXX-XXXX`), Pause/Resume Invites toggle, and instant Rotate Code revocation.
3. **One-Click "Mark Paid" Settlement Recording & Revert:** Record UPI, cash, or bank repayments (even after closing the trip) to track remaining balances live.
4. **Sectioned Bill Splitting (Automatic + Manual) & Hotel/Place Tracking:** Record the hotel, restaurant, cab, or venue name on any expense, and split complex bills into multiple sections where each section independently uses **Auto (Equal)**, **Auto (Shares)**, or **Manual (Exact)** per-person splits.
5. **In-Place Expense Editing, Quick-Split Presets & Personal Impact Badges:** Edit expenses, filter/search by title/venue/notes, view Splitwise-style `"Lent ₹..."` / `"You owe ₹..."` badges, and split evenly with 1 click.
6. **Interactive Route Flowchart & Collaborative Planner (`Food & Plans`):** Chronological SVG route flowchart with per-leg travel modes, stay hours, and stop spend, plus shared food/stay/activity/checklist planning with 1-click expense conversion.
7. **Multi-Currency, Tax/Tip % & 4 SVG Analytics Charts:** Supports `INR`, `USD`, `EUR`, `GBP`, `AED`, `SGD`, `THB`, `JPY` (0-decimal minor factor), plus Category Donut, Day Trend (with screen-reader table fallback), Paid vs. Consumed, and Spend by Route Stop charts.
8. **Exports & UPI Deep Links:** WhatsApp summary copy, `upi://pay` links, formula-injection-safe CSV export, JSON export, and Print/PDF.

---

## Environment Variables
| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No (default `3000`) | HTTP port for the standalone Node server |
| `DATABASE_URL` | Prod only | PostgreSQL connection URI (`SUPABASE_DB_URL` / `NETLIFY_DB_URL` also supported) |
| `SQLITE_PATH` | No (default `.data/tripsplit.db`) | Local SQLite file path when `DATABASE_URL` is unset |
| `SESSION_SECRET` | Recommended in prod | 64-char hex HMAC secret for session token digests |
| `GEMINI_API_KEY` | No | Optional Google AI Studio key for stop travel/food tips (never used for money math) |

---

## Local Setup & Commands

```bash
npm install
cp .env.example .env
npm start
# Open http://localhost:3000
```

### Verification Scripts
```bash
npm run lint        # Syntax, XSS sink, secret scan, and modularity checks
npm test            # Unit, 500-trial fuzz, SQLite persistence/concurrency, HTTP API/Auth/RBAC, and a11y tests
npm run build       # Builds static Netlify publish directory at _site/
npm run db:migrate  # Runs SQL migrations
```

---

## Deploying with Supabase + Netlify
1. **Supabase:** Create a project → click **Connect → URI** → select **Session Pooler** (`aws-0-<region>.pooler.supabase.com:5432`, IPv4-compatible for Netlify Functions). Copy the URI and replace `[YOUR-PASSWORD]`.
2. **Netlify:** Import your GitHub repo (`_site` publish dir, `netlify/functions` functions dir, build command `npm run lint && npm test && npm run build`).
3. **Environment Variables (Functions scope):**
   - `DATABASE_URL` = your Supabase Session Pooler URI
   - `SESSION_SECRET` = random 64-char hex secret (`openssl rand -hex 32`)
   - `GEMINI_API_KEY` *(optional)* = Google AI Studio key for stop travel/food tips
4. **Deploy:** Run `migrations/001_initial_schema.sql`, `migrations/002_indexes.sql`, and `migrations/003_rate_limits.sql` in Supabase (also auto-applied safely on startup) and verify `/api/health` returns `{"ok":true,"db":"postgres"}`.

---

## Screenshots
| Onboarding & 1-Click Demo | Multi-Stop Route Flowchart |
| --- | --- |
| ![TripSplit Landing & Account Access](docs/screenshots/01-landing.png) | ![Multi-Stop Route Flowchart & Jaipur Guide](docs/screenshots/02-route-flowchart.png) |

| Expense Logging & Personal Impact Ledger | Closed Trip & Minimized Settlement Plan |
| --- | --- |
| ![Expense Tracker & Late-Joiner Ledger](docs/screenshots/03-expenses.png) | ![Closed Trip Minimized Settlement Plan](docs/screenshots/04-settlement-analytics.png) |
