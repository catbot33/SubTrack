# SubTrack Cleanup Log — Phase 1

Branch: `Trying-structuring` (the brief says `try-structuring`; this is the only matching branch, local and on `origin`).
Baseline commit: `b858e2f chore: update Next.js generated types`
Status: **R1–R8 approved and applied. V1–V4 not approved, left unchanged.**

## Baseline validation (before any change)

| Check | Result |
|---|---|
| `npm run typecheck` (`tsc --noEmit`) | Pass, 0 errors |
| Tests (`node --test` on all 8 `*.test.ts` files) | 36 / 36 pass |
| Lint | No linter is configured (no ESLint config, no `lint` script) |
| Build (`next build`) | Not run before cleanup (run after, see below) |

## How references were checked

- Imports and string references: searched `app/`, `Workers/`, `server.ts` and `scripts/` for every file name, export and CSS class.
- Package scripts: `package.json` scripts (`build`, `start`, `dev`, `typecheck`, `db:*`).
- CI/CD: none exists (no `.github/`, no other CI config).
- Dynamic imports: one `createRequire` for `pdf-parse` (in use). No other dynamic `import()`.
- Configuration: `tsconfig.json`, `next.config.ts`, `.gitignore`, `prisma/`.
- Runtime: static assets served from `public/` by `express.static` and Next.

## Files investigated

All 60 tracked files, plus ignored local folders (`.next/`, `.npm-cache/`, `dist/`, `node_modules/`). No backup files (`*.bak`, `*.old`, `*.orig`, `*~`), temp files, logs, mock data folders, fixtures folders, or empty directories were found.

## Remove (all approved)

| # | Path / item | Reason | Risk |
|---|---|---|---|
| R1 | `design-qa.md` | Leftover note from an AI design session. It points to local temp files (`...\Temp\codex-clipboard-....png`, `E:\SubTrack\...`) that don't exist in the repo. Nothing references it. | None |
| R2 | `public/subtrack-logo.png` | Not referenced anywhere. The app only uses `subtrack-logo-dark.png`. | Low. It's served at `/subtrack-logo.png`, so anything outside the repo linking to that URL would break (for example an email template or external listing). Nothing in the repo does. |
| R3 | `app/dashboard/dashboard.module.css`: the `.savedList`, `.savedCard` and `.savedIdentity` rules (lines 365–381, 1495, 1595) | Styles for an old saved-subscriptions list. No component uses them. CSS Modules classes can only be used through `styles.x`, and none exist for these. | None |
| R4 | Dependencies `express-session`, `@types/express-session` | Never imported. Auth is a stateless JWT. | None |
| R5 | Dev dependency `ts-node` | Never used. Node 24 runs `.ts` directly, and no script calls ts-node. | None |
| R6 | Duplicate `@prisma/client` entry in `devDependencies` | Already in `dependencies`, the version it needs at runtime. | None |
| R7 | `Workers/extractor/extraction-jobs.test.ts`: the `SCRAPE_CONCURRENCY` save, set and restore lines | That env var isn't read anywhere in production code, so the test sets a setting that no longer exists. The test still covers what it claims. | None |
| R8 | `server.ts` lines 198–206 | A run of 9 empty lines between route groups. | None |

## Review items (not approved, left unchanged)

| # | Path / item | What it is | Recommendation |
|---|---|---|---|
| V1 | `scripts/migrate-direct.mjs` | A hand-written migration runner. It skips `prisma migrate`, writes `_prisma_migrations` itself, and depends on Neon's `-pooler.` host name. No script references it. | Remove **if** you now apply migrations with `prisma migrate deploy`. Keep it if this is how you update your Neon database. |
| V2 | `next-env.d.ts` | A Next.js generated file, rewritten on every `next dev` or `next build`. That's why the last commit only touched this file. | Untrack it and add it to `.gitignore`, as the Next.js template does. Typecheck regenerates it after a build or dev run. |
| V3 | `EXTRACTOR_ENV_PATH` loading in `server.ts:36-38` | Optionally loads a second `.env` file. It looks like a leftover from when the extractor ran as a separate project. | Remove if you don't set `EXTRACTOR_ENV_PATH` anywhere. It's harmless if you keep it. |
| V4 | Local ignored folders: `.npm-cache/` (332 MB), `dist/` (only `tsconfig.tsbuildinfo`), `.next/` (197 MB) | Local caches. They're not in git, so deleting them changes no commit. | `.npm-cache/` can be deleted to free disk space. `dist/` and `.next/` are regenerated automatically, so leave them. |

## Preserve

| Item | Reason |
|---|---|
| All 8 test files (36 tests) | Each covers different behaviour: extraction rules, AI evidence checks, Gemini retries, date inference, Pub/Sub decoding, reminders, WhatsApp, and DB persistence. Some cover the same functions (for example `latestActiveSubscriptions`), but from different angles, so none are duplicates. |
| `analyzeEmail` in `ai-service.ts` | Only the tests use it (production uses `analyzeEmails`). It's the tests' entry point for the single-email Gemini path, so removing it would lose coverage. |
| `closeSubscriptionDatabaseForTests` in `db.ts` | A test helper inside production code. Moving it is restructuring, so it waits for Phase 2. |
| `GMAIL_WEBHOOK_SETUP.md` | Real setup docs for Gmail Pub/Sub. |
| `public/gmail-logo.svg`, `public/images/subscription-orbit-v2.png`, `public/overview-curve.png`, `public/subtrack-logo-dark.png` | All referenced by pages. |
| `prisma/` (schema and all 7 migrations) | The schema is out of scope. |
| JSX section comments in `privacy/page.tsx` and `terms/page.tsx` | These are labels, not commented-out code. No commented-out code was found anywhere. |
| Startup `console.log` banner, `[reminders]` log | Intentional runtime logging. |
| `cors`, `react-icons` dependencies | Both are imported and used. Removing `cors` would change runtime behaviour, so it belongs with the security work in Phase 2. |
| Exports used only inside their own file (`frequencies`, `validDate`, `SESSION_EXPIRY_*`, `WhatsApp*Error`, and others) | They work. Tightening exports is a structural change for Phase 2. |

## Outstanding concerns (not cleanup, reported only)

- **Branch name mismatch.** The brief says `try-structuring`, but the branch is `Trying-structuring`. I'm working on the existing branch.
- **No linter.** "Run linting" can't be done without adding ESLint, which would be a new tool, not cleanup.
- **The DB test uses your real database.** `subscription-store.test.ts` writes to (and cleans up) whatever `DATABASE_URL` in `.env` points to.
- **No `test` script.** Tests must be run with `node --test` on each file. Passing a directory fails on Node 24.
- **Other branches left alone:** `backup-agent-work`, `main`, `master`.

## Files removed

| Item | Change |
|---|---|
| R1 `design-qa.md` | Deleted |
| R2 `public/subtrack-logo.png` | Deleted |
| R3 `app/dashboard/dashboard.module.css` | Removed the `.savedList`, `.savedCard` and `.savedIdentity` rules (19 lines, including 2 inside media queries). Verified no `saved*` class is left in the file and none is referenced in `app/`. |
| R7 `Workers/extractor/extraction-jobs.test.ts` | Removed the 4 `SCRAPE_CONCURRENCY` lines (save, set, restore). No other test logic changed. |
| R8 `server.ts` | Removed 9 empty lines (former lines 198–206). One blank line is kept between sections. |

## Dependencies removed

Removed with `npm uninstall`, so `package-lock.json` was regenerated by npm (271 lock lines removed, including their transitive packages):

- `express-session` (dependency)
- `@types/express-session` (dependency)
- `ts-node` (devDependency)
- `@prisma/client` duplicate entry in `devDependencies`. The real one in `dependencies` is unchanged.

## Validation results after cleanup

| Check | Result |
|---|---|
| `npm run typecheck` | Pass, 0 errors |
| Tests (all 8 files, `node --test`) | 36 / 36 pass |
| `npm run build` (`next build`) | Pass. Routes: `/`, `/dashboard` (dynamic), `/privacy`, `/terms`, `/_not-found` (static) |
| Lint | Not run, because no linter is configured |
| Server smoke run | Not run. Starting `server.ts` would start the background jobs against the real database, Gmail and WhatsApp. No runtime code changed beyond blank lines, and the removed packages were never imported. |

Notes from the build: Node printed `DEP0169` warnings (`url.parse()` deprecated) from inside a dependency, not from app code. This was not caused by the cleanup.

## Outstanding concerns found during cleanup

- **`npm audit --omit=dev` reports 10 vulnerabilities (5 moderate, 3 high, 2 critical)**, including `next` 16.0.0–16.4.4, `body-parser`, `qs`, `proxy-addr`, `sharp` and `uuid`. I checked against the lockfile from before the cleanup and got the identical result, so these existed already. Fixing them means upgrading dependencies (Next and Express), which is outside Phase 1.
- Review items V1–V4 are still open (see above).

## Git commits

| Commit | Description |
|---|---|
| The commit that adds this file (find it with `git log -1 -- docs/CLEANUP_LOG.md`) | `chore: phase 1 codebase cleanup` on `Trying-structuring`, based on `b858e2f` |

---

# Phase 2 — Dead Code & Dependency Cleanup

Started 2026-12-10 on `Trying-structuring`, from `2784ab2`. Detailed findings are in `CODEBASE_AUDIT.md`, package notes in `DEPENDENCIES.md`, deferred items in `TECHNICAL_DEBT.md`, and metrics in `PROGRESS.md`.

| Batch | Findings | Status | Commit |
|---|---|---|---|
| 1 | P2-D1 to P2-D4 (confirmed dead code) | Done. Removed 2 unused icon imports and the never-set `'preparing'` stage with its label. Un-exported 6 names only used in their own file. Verified with typecheck, the unused-locals check, 36/36 tests, build, Knip and a page smoke test. | `4766422` |
| 2 | P2-P1 (5 `@types/*` moved to `devDependencies`) | Done. The lockfile only changed `dev` flags, with 0 version changes. Verified with typecheck, 36/36 tests, build, `npm ls --omit=dev`, Knip and a page smoke test. | `817fc0d` |

**Phase 2 complete.** The full completion report, with metrics, validation, outstanding findings and Phase 3 readiness, is in `PROGRESS.md`.

**Follow-up after the verification audit (2026-12-11).** Removed 5 unused CSS variables that Phase 2 missed, and corrected wrong figures in these docs. Details are in `PROGRESS.md`.
