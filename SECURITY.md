# TripSplit Security Policy & Architecture

## Security Controls
1. **Strict Content-Security-Policy (CSP)**:
   - `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
   - Enforced on both the Node HTTP server (`src/server/static.js`) and Netlify static CDN (`netlify.toml`).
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
   - Sliding-window rate limiting (`src/api/rate-limit.js`) protects authentication and join-code endpoints from brute-force attempts.
   - Server enforces `Trip Admin` privileges on closing/reopening trips, toggling/rotating invite codes, changing roles, reactivating members, editing join dates, and applying late-joiner overrides.
5. **Optimistic Concurrency Control**:
   - Mutations carry `expectedVersion`; conflicting concurrent edits return HTTP `409 Conflict` with the latest snapshot so no updates are silently overwritten.
6. **CSV Formula-Injection Defense**:
   - CSV exports neutralize leading `=`, `+`, `-`, `@`, tab, and carriage-return characters.
7. **Deterministic Financial Math**:
   - All currency amounts and splits execute deterministically in integer minor units (e.g., paise/cents) without LLM involvement.
