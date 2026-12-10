# SubTrack Codebase Audit — Phase 2 (Dead Code & Dependencies)

Branch: `Trying-structuring` · Starting commit: `2784ab2` · Started 2026-12-10 · **Completed at `817fc0d`.** The completion report is in `PROGRESS.md`.

Labels used:
- **Confirmed**: proven unused by tooling *and* a manual reference check.
- **Suspected**: no caller found in the repo, but something outside the repo (clients, stored data, tests) may depend on it. Needs a decision.
- **Preserve**: flagged by a tool, but it's in use or worth keeping.

## Tools and method

| Tool | How it was used | Notes |
|---|---|---|
| Knip 5.88.1 | Run with `npx` (not added to `package.json`), with a temporary config in the scratchpad: entries `server.ts`, `Workers/**/*.test.ts`, `scripts/*.mjs`; once normally and once with `--production` | With no config, Knip treats all 8 test files as unused, because there's no test runner config. Those results were discarded. |
| `tsc --noEmit --noUnusedLocals --noUnusedParameters` | One-off run. The project's `tsconfig.json` was not changed. | Finds unused imports and local variables |
| grep | Checked every server route for callers in `app/`, every `public/` asset, every CSS class, and every package's import sites | |
| `npm view <pkg>@<version> deprecated` | Checked every direct dependency | None are deprecated |

## Batch 1 — Confirmed dead code (approved and applied)

| ID | File | Description | Evidence | Severity | Action | Risk | Verification |
|---|---|---|---|---|---|---|---|
| P2-D1 | `app/privacy/page.tsx:7` | `DocumentTextIcon` is imported but never used | `tsc --noUnusedLocals` TS6133. No JSX use. | Low | Remove it from the import list | None. The page renders the same icons. | typecheck, build, render `/privacy` |
| P2-D2 | `app/terms/page.tsx:6` | `CheckCircleIcon` is imported but never used | `tsc --noUnusedLocals` TS6133 | Low | Remove it from the import list | None | typecheck, build, render `/terms` |
| P2-D3 | `Workers/extractor/types.ts:56`, `app/dashboard/dashboard-client.tsx:57`, `:422` | The scan stage `'preparing'` is declared and has a UI label, but the server never sets it | `grep "'preparing'"`: only the two type unions and one label map. `extraction-jobs.ts` sets only `finding`, `reading`, `classifying`, `completed`, `failed`, `cancelled` and `confirmed`. | Low | Remove the `'preparing'` member and its `'Preparing your review'` label | None. The server never produces this value, so the API output doesn't change. | typecheck, tests, build |
| P2-D4 | `Workers/Authentication-JWT.ts` (`SESSION_EXPIRY_STRING`, `SESSION_EXPIRY_SECONDS`), `Workers/subscription-store.ts` (`frequencies`, `validateSubscriptionDetails`), `Workers/extractor/inferred-facts.ts` (`validDate`), `Workers/gmail-watch.ts` (`runGmailWatchCycle`) | Exported, but only used inside their own file | Knip with tests as entries: "Unused exports". A grep found no imports anywhere, tests included. | Low | Remove the `export` keyword and keep the code | None. Nothing imports them. | typecheck, tests, Knip re-run |

## Suspected unused (decision needed, not in a batch)

| ID | File | Description | Evidence | Severity | Recommendation | Risk if removed |
|---|---|---|---|---|---|---|
| P2-S1 | `server.ts` `GET /api/me` | Returns the session user and expiry. No caller in `app/`. | grep for `/api/me` in `app/` finds nothing | Low | **Keep for now.** Auth also accepts `Authorization: Bearer`, which suggests the API was meant for outside clients. Removing it changes a public API, which is restricted in this phase. | An external client or script would break |
| P2-S2 | `server.ts` `GET /api/status` | Public, unauthenticated. Reports whether Google and the JWT secret are configured. No caller in `app/`. | grep finds nothing | Low (also a small information leak) | Keep in Phase 2 because it's part of the public API. Consider removing or protecting it during the Phase 3 security work. | A health check or monitor using it would break |
| P2-S3 | `Workers/extractor/types.ts` `ScrapedEmail.to`, `.snippet`, `.threadId` | Filled in by `GmailService`, but production code never reads them | grep: 0 reads of `.to`; `.snippet` and `.threadId` are only assigned | Low | Keep. They're part of the email data shape, and the tests build them. Removing them saves almost nothing. | Very low |
| P2-S4 | `Workers/extractor/types.ts` `GmailTokens.connectedAt` | Written when Gmail connects, never read | grep `.connectedAt` in Workers: 0 reads | Low | Keep. It's stored inside encrypted token blobs in the database and in cookies, so changing the shape affects stored data. | Low |

## Preserve (tool false positives)

| Item | Why it's kept |
|---|---|
| All 8 `*.test.ts` files | They're the test suite. Knip flags them only because there's no runner config. |
| `analyzeEmail`, `resultFromAI`, `latestActiveSubscriptions`, `geminiResponseError`, `GMAIL_UPDATES_QUERY`, `addCalendarInterval`, `decodeGmailPush`, `addBillingCycle`, `validateManualSubscription`, `createSubscriptionStore`, `closeSubscriptionDatabaseForTests` | The tests import them. `--production` Knip flags them as test-only, which is expected. `closeSubscriptionDatabaseForTests` being in production code is a Phase 3 structural issue. |
| `EmailAnalysis`, `GmailWatch`, `GmailHistory` types | They appear in the signatures of exported functions and methods, so they're part of each module's interface |
| `WhatsAppConfigurationError`, `WhatsAppDeliveryError` | Thrown out of the module. Keeping them exported lets callers use `instanceof`. |
| `scripts/migrate-direct.mjs` | Phase 1 review item V1. Waiting on your decision. |
| All 4 `public/` assets | Each one is referenced by a page |
| CSS (`globals.css`, `legal.module.css`, `dashboard.module.css`) | Every class is referenced. The last unused classes were removed in Phase 1, and 5 unused variables were removed after the verification audit. |
| Fonts | The app uses system fonts (`app/layout.tsx` loads none) |
| Commented-out code | None found |
| Components and hooks | Every `.tsx` file is imported. There are no custom hooks. |
| Unreachable code | Nothing provable. The final `throw` in `requestGemini` is only reached when `attempts` is 0, which `boundedSetting` prevents, but TypeScript requires it for the return type. |

## Redundant code (documented only; consolidation deferred to Phase 3)

| ID | Location | Duplication |
|---|---|---|
| P2-R1 | `server.ts` (4×), `subscription-store.ts` `userRecord`, `Authentication-JWT.ts` | The same "upsert User from the JWT" block appears 6 times |
| P2-R2 | `server.ts:566` and `:651` | Identical confirm-payload validation (frequency list, date regex). It overlaps `validateSubscriptionDetails`. |
| P2-R3 | `gmail-watch.ts` `normalizeMerchant` vs `extraction-jobs.ts` `normalizeServiceName` | Two different merchant normalisers, so live monitoring and scans dedupe differently |
| P2-R4 | `inferred-facts.ts` `validDate`, `gmail-watch.ts` `dateOrNull`, `subscription-store.ts`, `ai-service.ts:136-140` | The `YYYY-MM-DD` validation is written 4 times |
| P2-R5 | `attachment-parser.ts:66-73`, `gmail-service.ts:187-192` | The same HTML-to-text regex chain |
| P2-R6 | `reminder-scheduler.ts:17-23`, `subscription-store.ts` `list()` | The "roll a past renewal date forward" logic, including the DB write |
| P2-R7 | `server.ts` (6×) | The "cancel pending reminder deliveries" `updateMany` |
| P2-R8 | `['weekly','monthly','quarterly','annually']` in `subscription-store.ts`, `server.ts` (2×), `ai-service.ts`, `reminder-utils.ts`, `inferred-facts.ts` | The billing-frequency list is redefined in 6 places |
| P2-R9 | `app/dashboard/dashboard-client.tsx:34-63` | Hand-copied `Subscription` and `JobResponse.stage` types that duplicate `SubscriptionResult` and `ExtractionStage` in `Workers/extractor/types.ts` |
| P2-R10 | `dashboard-client.tsx` `initialsFor` vs `reminder-panels.tsx` `initials` | Two initials helpers that give different output (two letters vs one) |
| P2-R11 | `server.ts`, `Authentication-JWT.ts`, `db.ts` (`dotenv/config`) | `.env` is loaded 3 times |
| P2-R12 | `gmail-watch.ts` `registerWatch` | The polling branch and the Pub/Sub branch repeat the token loading and recent-mail analysis |
