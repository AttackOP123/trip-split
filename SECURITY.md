# TripSplit Security Policy & Architecture

## Security Controls
1. **Strict Content-Security-Policy (CSP)**:
   - Frontend: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` enforced on both the Node HTTP server (`src/server/static.js`) and Netlify static CDN (`netlify.toml`).
   - API JSON responses: `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`.
2. **XSS Prevention**:
   - All frontend DOM rendering uses `document.createElement` and `textContent` via `web/js/dom.js`.
   - Zero `innerHTML`, `outerHTML`, `document.write`, `eval`, or `new Function` usage — verified by `npm run lint` (`scripts/check-quality.js`).
3. **Parameterized Database Queries**:
   - Every PostgreSQL (`pg`) and SQLite (`node:sqlite`) query uses bound positional parameters (`$1..$N`).
4. **Authentication, Membership Authorization & IDOR Defense**:
   - User passwords are salted with 16-byte random salts and hashed using `crypto.scryptSync` + `crypto.timingSafeEqual`.
   - Every `/api/trips*` endpoint requires an authenticated `auth_sessions` bearer token (`401` when logged out) and verifies trip membership (`403` when signed in as a non-member) before returning snapshots, activity logs, expenses, or CSV/JSON exports.
   - Signing out deletes the session token server-side (`POST /api/auth/logout`) and clears client storage.
   - Cross-trip references (`stopId`, `paidBy`, `memberId`, settlement participants) are validated strictly against the target trip's entities.
   - Sliding-window rate limiting (`src/api/rate-limit.js`) protects authentication, demo, and join-code endpoints (keyed by both IP and user ID). *Note:* In-memory rate-limit buckets are per-process/per-serverless-instance; for multi-instance brute-force enforcement in production, pair with Netlify Edge / Upstash Redis or a Postgres rate-limit table.
   - Server enforces **active** `Trip Admin` privileges (`role === 'admin' && status === 'active'`) on closing/reopening trips, toggling/rotating invite codes, changing roles, reactivating members, editing join dates, and applying late-joiner overrides.
   - Bounded request bodies (`128 KB`, returning HTTP `413`) and sanitized `500`/`503` responses prevent payload exhaustion and stack/SQL error leakage.
5. **Optimistic Concurrency & Row Locking**:
   - Mutations lock the trip row (`SELECT ... FOR UPDATE` on PostgreSQL, `BEGIN IMMEDIATE` on SQLite) and verify `expectedVersion` before applying updates; conflicting concurrent edits return HTTP `409 Conflict` with the latest snapshot.
6. **CSV Formula-Injection Defense**:
   - CSV exports neutralize leading `=`, `+`, `-`, `@`, tab, and carriage-return characters.
7. **Deterministic Financial Math**:
   - All currency amounts and splits execute deterministically in integer minor units (e.g., paise/cents) without LLM involvement.
