# SubTrack Technical Debt

These items are known and deliberately deferred. Each one says which phase should pick it up.

| ID | Area | Item | Why it's deferred | Target |
|---|---|---|---|---|
| TD-1 | Duplication | Redundant implementations P2-R1 to P2-R12 (see `CODEBASE_AUDIT.md`) | Merging them means changing modules and their interfaces | Phase 3 |
| TD-2 | Security | `npm audit`: 10 vulnerabilities (2 critical, 3 high) in `next`, `express` and related packages | Needs package upgrades, which are out of scope for cleanup | Dedicated upgrade task |
| TD-3 | Security | `cors({ origin: true, credentials: true })`; the cross-origin guard doesn't cover `/api/settings/*`; no OAuth `state`; `GET` logout; `JWT_SECRET` also encrypts the Gmail tokens; JWTs can't be revoked | Fixing these changes behaviour | Phase 3 |
| TD-4 | Performance | The reminder scheduler scans every subscription every 5 seconds. Gmail monitoring in polling mode re-analyses recent mail every 6 hours. | Fixing these changes behaviour | Phase 3 |
| TD-5 | Data | Emails are used as foreign keys and are lowercased inconsistently. Statuses are strings, amounts are text, dates are `DateTime`. Event and delivery tables are never cleaned up. | Needs schema changes, which are restricted | Schema phase |
| TD-6 | Tooling | No ESLint. No `test` script (`node --test` on a folder fails on Node 24). | Adding ESLint means a new dependency, so it needs your approval | Your decision |
| TD-7 | Testing | `subscription-store.test.ts` writes to the database in `.env`, which is the real Neon database | Needs a separate test database | Phase 3 |
| TD-8 | Structure | `server.ts` is a 668-line file holding every route. `Workers/` is really the service layer. Scan jobs are kept in memory. | Restructuring is out of scope | Phase 3 |
| TD-9 | Config | No `.env.example`. The code reads 23 env vars, and `.env` sets 8 (one of them, `GOOGLE_JAVASCRIPT_ORIGIN`, is never read). Config isn't validated at startup. `NODE_ENV` and `--production` disagree on whether the app is in production. | Config redesign | Phase 3 |
| TD-10 | Dependencies | `googleapis` (115 MB) where only Gmail is used. Two icon libraries. `@types/node` 20 on Node 24. | Working dependencies aren't replaced in this phase | Later |
| TD-11 | Open Phase 1 items | V1 `scripts/migrate-direct.mjs`, V2 `next-env.d.ts` tracked in git, V3 `EXTRACTOR_ENV_PATH`, V4 `.npm-cache/` | Waiting on your decision | Your decision |
| TD-12 | API | `GET /api/me` and `GET /api/status` have no caller in the app (P2-S1, P2-S2) | They're public API contracts | Your decision |
| TD-13 | Styles | `reminder-panels.tsx:91` uses `styles.coverageList`, which isn't defined in `dashboard.module.css`. It was like this before Phase 1. | Adding a style could change how the page looks | Your decision |
| TD-14 | Testing | The database test failed once in 8 runs during the verification audit (on the Phase 1 version). The error wasn't captured, so the cause is unknown. | Needs a separate test database (TD-7) to investigate safely | Phase 3 |
