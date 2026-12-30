# SubTrack Technical Debt

These items are known and deliberately deferred. Each one says which phase should pick it up.

TD-4 (the reminder scheduler polling every 5 seconds, and Gmail re-analysing recent mail every 6 hours) was resolved by the database load fixes. Details and evidence for TD-15 to TD-26: `DATABASE_LOAD_FIXES.md`.

| ID | Area | Item | Why it's deferred | Target |
|---|---|---|---|---|
| TD-1 | Duplication | Redundant implementations P2-R1 to P2-R12 (see `CODEBASE_AUDIT.md`) | Merging them means changing modules and their interfaces | Phase 3 |
| TD-2 | Security | `npm audit`: 10 vulnerabilities (2 critical, 3 high) in `next`, `express` and related packages | Needs package upgrades, which are out of scope for cleanup | Dedicated upgrade task |
| TD-3 | Security | `cors({ origin: true, credentials: true })`; the cross-origin guard doesn't cover `/api/settings/*`; no OAuth `state`; `GET` logout; `JWT_SECRET` also encrypts the Gmail tokens; JWTs can't be revoked | Fixing these changes behaviour | Phase 3 |
| TD-5 | Data | Emails are used as foreign keys and are lowercased inconsistently. Statuses are strings, amounts are text, dates are `DateTime`. The delivery table is never cleaned up. | Needs schema changes, which are restricted | Schema phase |
| TD-6 | Tooling | No ESLint. No `test` script (`node --test` on a folder fails on Node 24). | Adding ESLint means a new dependency, so it needs your approval | Your decision |
| TD-7 | Testing | `subscription-store.test.ts` writes to the database in `.env`, which is the real Neon database | Needs a separate test database | Phase 3 |
| TD-8 | Structure | Scan jobs are kept in memory, so they are lost when the server restarts. (Routes, dashboard and `Workers/` have been restructured.) | Restructuring is out of scope | Phase 3 |
| TD-9 | Config | No `.env.example`. The code reads 23 env vars, and `.env` sets 8 (one of them, `GOOGLE_JAVASCRIPT_ORIGIN`, is never read). Config isn't validated at startup. `NODE_ENV` and `--production` disagree on whether the app is in production. | Config redesign | Phase 3 |
| TD-10 | Dependencies | `googleapis` (115 MB) where only Gmail is used. Two icon libraries. `@types/node` 20 on Node 24. | Working dependencies aren't replaced in this phase | Later |
| TD-11 | Open Phase 1 items | V1 `scripts/migrate-direct.mjs`, V2 `next-env.d.ts` tracked in git, V3 `EXTRACTOR_ENV_PATH`, V4 `.npm-cache/` | Waiting on your decision | Your decision |
| TD-12 | API | `GET /api/me` and `GET /api/status` have no caller in the app (P2-S1, P2-S2) | They're public API contracts | Your decision |
| TD-13 | Styles | `reminders-screen.tsx` uses `styles.coverageList`, which isn't defined in `dashboard.module.css`. It was like this before Phase 1. | Adding a style could change how the page looks | Your decision |
| TD-15 | Verification | The load and reliability fixes were tested only against fake Google, WhatsApp and Gemini services and a local PostgreSQL. Real Pub/Sub delivery, Meta's behaviour on slow replies and Google's exact 403 responses are checked only against their documentation. | Needs a staging environment with real credentials | Before or right after deploying |
| TD-16 | Reminders | WhatsApp's send API has no idempotency key. When the outcome is unknown (timeout, dropped connection, gateway error, crash while sending), the last reminder before a renewal is sent once more and may arrive twice. Earlier reminders are marked `unconfirmed` and not repeated, so one of them may never arrive. | Can't be solved without delivery receipts (TD-17) | Accepted |
| TD-17 | Reminders | `sent` means WhatsApp accepted the message, not that it was delivered. Knowing that needs a WhatsApp status webhook. | New endpoint and Meta webhook setup | Later |
| TD-18 | Reminders | A send result that can't be saved because the database is down is kept in memory. If the process also restarts before the database returns, the delivery is treated like a crash while sending (TD-16). | Needs durable storage outside the database | Accepted |
| TD-19 | Gmail | After a crash, another worker waits for the 2-minute lease to run out before syncing that mailbox, including during a new mailbox's first scan. Emails that were in progress are analysed by the AI again. They are saved once. Leases also assume the processes' clocks agree to well within 2 minutes. | Shorter leases mean more database writes | Accepted |
| TD-20 | Gmail | When the saved cursor has also expired, mail is only recovered back to the last sync, up to 30 days. The scan that starts after reconnecting covers older mail, but only in the Updates category. | A longer window costs more AI quota | Accepted |
| TD-21 | Gmail | An email the AI never answers properly is skipped after 5 attempts. Mail that is moved into the inbox later isn't picked up, because only newly added messages are synced. The 6-hourly rescan used to catch some of these. | Rare, and the rescan caused repeated AI calls | Accepted |
| TD-22 | Gmail | The manual scan and live monitoring are separate, so both can send the same email to the AI. | Merging them is a restructuring | Phase 3 |
| TD-23 | Gmail | Temporary Gmail errors are retried every 5 seconds, 5 times, then once per sync interval, with no exponential backoff. | Works within quota as tested | Later |
| TD-24 | Gmail | When Pub/Sub sends several copies of one notification at the same moment, some copies get HTTP 400 because of a race on the event's ID. Pub/Sub redelivers them, and they're recognised as duplicates. | Harmless, and found outside the scope of these fixes | Later |
| TD-25 | Operations | The first start of this version deletes about 108,000 finished Gmail event rows from the live database. This can't be undone from the app. You approved it on 2026-12-15. Neon can only sleep if `GMAIL_FALLBACK_INTERVAL_MS=900000` is set on Render, or Pub/Sub is configured. | Deployment step | Deployment |
| TD-26 | Testing | `server/extraction/extraction-confirm.test.ts` skips itself unless `DATABASE_URL` points to a database on this computer and `npm run build` has run. With no `test` script (TD-6), test files have to be listed by hand. | Same as TD-6 and TD-7 | Phase 3 |
| TD-14 | Testing | The database test failed once in 8 runs during the verification audit (on the Phase 1 version). The error wasn't captured, so the cause is unknown. | Needs a separate test database (TD-7) to investigate safely | Phase 3 |
