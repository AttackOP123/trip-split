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
4. **Role-Based Access Control (RBAC) & Session Tokens**:
   - Each trip member receives a high-entropy bearer token (`X-Member-Token`) stored hashed in the database (`SHA-256` / `HMAC-SHA256` with `SESSION_SECRET`) and compared with `crypto.timingSafeEqual`.
   - `token_hash` is stripped before serializing any API response.
   - Server enforces `Trip Admin` privileges on closing/reopening trips, changing roles, reactivating members, editing join dates, and applying late-joiner overrides.
5. **Optimistic Concurrency Control**:
   - Mutations carry `expectedVersion`; conflicting concurrent edits return HTTP `409 Conflict` with the latest snapshot so no updates are silently overwritten.
6. **CSV Formula-Injection Defense**:
   - CSV exports neutralize leading `=`, `+`, `-`, `@`, tab, and carriage-return characters.
7. **Deterministic Financial Math**:
   - All currency amounts and splits execute deterministically in integer minor units (e.g., paise/cents) without LLM involvement.
