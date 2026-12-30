# SubTrack Cleanup Progress

## Phases

| Phase | Status | Commits |
|---|---|---|
| 1 — Codebase cleanup | Done, pushed | `2784ab2` |
| 2 — Dead code and dependencies | Done, pushed | `4766422`, `817fc0d` |
| 3 — Restructuring | Done, not pushed. See `CHANGELOG.md`. | `d59508d`, `e0a0a26`, `1a9902b`, `aeb9829` and the README commit |

## Phase 2 batches

| Batch | Contents | Status | Commit |
|---|---|---|---|
| 1 | P2-D1 to P2-D4: unused imports, the unused `'preparing'` stage, 6 unneeded `export`s | Done `4766422` |
| 2 | P2-P1: move 5 `@types/*` packages to `devDependencies` | Done | `817fc0d` |

## Metrics

Baseline is commit `2784ab2`, measured 2026-12-10. "Source" means tracked `.ts`, `.tsx`, `.mjs` and `.css` files, excluding `next-env.d.ts`.

| Metric | Phase 2 baseline | After Batch 2 (final) |
|---|---|---|
| Tracked files | 59 | 59 |
| Source files | 39 (8 of them tests) | 39 |
| Lines of source | 8,210 | 8,206 |
| Lines of non-test TS/TSX | 5,051 | 5,047 |
| Lines of CSS | 2,541 | 2,541 |
| Direct dependencies | 23 runtime + 8 dev = 31 | 18 runtime + 13 dev = 31 |
| Unused exports (Knip, tests counted) | 8 exports + 3 types | 2 exports + 3 types (all intentionally kept) |
| Public assets | 4 (1.3 MB) | 4 |
| Client JS (`.next/static/**/*.js`) | 700,175 B | 700,141 B |
| Client CSS (`.next/static/**/*.css`) | 63,190 B | 63,190 B |

## Validation baseline

| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| Tests (8 files) | 36 / 36 pass |
| `npm run build` | Pass |
| ESLint | Not configured (TD-6) |
| Smoke test | `next start` page render (see each batch) |

## Batch 1 validation

| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| `tsc --noUnusedLocals --noUnusedParameters` (one-off) | 0 TS6133, down from 2 |
| Tests | 36 / 36 pass |
| `npm run build` | Pass |
| Knip re-run | Only the intentionally kept `WhatsApp*Error`, `EmailAnalysis`, `GmailWatch` and `GmailHistory` remain |
| Smoke test (`next start -p 3917`) | `/` 200, `/privacy` 200, `/terms` 200, `/dashboard` 307 to `/` when signed out (expected). Both legal pages still render 11 icons. |

## Batch 2 validation

| Check | Result |
|---|---|
| Lockfile diff | 0 version changes, 0 packages added or removed. 21 entries flipped to `"dev": true` (the 5 moved `@types/*`, their `@types` sub-dependencies, `csstype` and `undici-types`). |
| `npm ls --omit=dev` | 0 missing or invalid |
| `npm run typecheck` | Pass |
| Tests | 36 / 36 pass |
| `npm run build` | Pass. Client JS 700,141 B and CSS 63,190 B, unchanged as expected. |
| Knip (dependencies, devDependencies, unlisted) | No findings |
| Smoke test (`next start -p 3917`) | `/` 200, `/privacy` 200, `/terms` 200, `/dashboard` 307 to `/` |

## Phase 2 completion report

Phase 2 ran from `2784ab2` to `817fc0d` on `Trying-structuring` (2026-12-10). The commits are pushed to `origin`.

### Totals

| Item | Result |
|---|---|
| Files removed | 0. Phase 1 had already removed every unused file. Knip found no unused app files. |
| Lines of code removed | Net 4 lines of source (8,210 → 8,206). 11 lines deleted and 7 added across 8 source files. |
| Dependencies removed | 0. Knip and the import checks found no unused packages. |
| Dependencies recategorised | 5 `@types/*` packages moved to `devDependencies` |
| Assets removed | 0. All 4 `public/` assets are in use. |
| Unused exports | 11 → 5. The 5 left are kept on purpose (see `CODEBASE_AUDIT.md`). |
| Unused imports or locals | 2 → 0 |
| New docs | `CODEBASE_AUDIT.md`, `DEPENDENCIES.md`, `TECHNICAL_DEBT.md`, `PROGRESS.md`, `CHANGELOG.md`. `CLEANUP_LOG.md` was extended. |

### Before and after

| Metric | Phase 2 start (`2784ab2`) | Phase 2 end (`817fc0d`) |
|---|---|---|
| Tracked files | 59 | 64 (+5 docs) |
| Source files | 39 | 39 |
| Lines of source | 8,210 | 8,206 |
| Direct dependencies | 23 runtime / 8 dev | 18 runtime / 13 dev |
| Packages a production-only install skips | — | 21 more (type packages) |
| Unused exports (Knip, tests counted) | 11 | 5 (all kept on purpose) |
| Client JS | 700,175 B | 700,141 B |
| Client CSS | 63,190 B | 63,190 B |
| Deprecated packages | 0 | 0 |

Combined Phases 1 and 2, from `b858e2f`, excluding docs and the lockfile: 14 files changed, 103 lines deleted, 12 lines added. 2 files, 3 packages and 1 duplicate package entry removed.

### Final validation (`817fc0d`)

| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| Tests | 36 / 36 pass, with no tests removed or weakened |
| `npm run build` | Pass |
| `npm ls --omit=dev` | Clean |
| Knip | Only the 5 intentionally kept exports |
| Smoke test (`next start`) | `/`, `/privacy` and `/terms` return 200. `/dashboard` returns 307 to sign-in when signed out. |
| ESLint | Not available, because it isn't configured (TD-6) |
| Full server run | Not run. `server.ts` would start the reminder and Gmail jobs against the real database, Gmail and WhatsApp. |

### Commits

| Commit | Contents |
|---|---|
| `4766422` | Batch 1: confirmed dead code, plus the Phase 2 docs |
| `817fc0d` | Batch 2: `@types/*` moved to `devDependencies` |
| (this commit) | The completion report |

### Outstanding findings (need your decision)

- **P2-S1 and P2-S2:** `GET /api/me` and `GET /api/status` have no caller in the app. Kept because they're public API contracts.
- **P2-S3 and P2-S4:** data fields that are written but never read. Kept, because one of them is stored data.
- **Phase 1 V1 to V3:** `scripts/migrate-direct.mjs`, `next-env.d.ts` tracked in git, and `EXTRACTOR_ENV_PATH`.
- **TD-6:** add ESLint so linting can be validated.
- **Package metadata:** the name was `google-outlook-auth-jwt` until the restructuring renamed it to `subtrack`.
- **TD-2:** `npm audit` reports 10 known vulnerabilities, from before Phase 1. These need upgrades.

### Readiness for Phase 3

**Ready.** The codebase has no confirmed dead code, the dependency categories are correct, and validation is green. The Phase 3 inputs are already written down:
- The 12 duplicated implementations (P2-R1 to P2-R12).
- The security, performance and structure items TD-3, TD-4, TD-7, TD-8 and TD-9.

Suggested first steps for Phase 3:
- Add a `test` script and a separate test database (TD-6, TD-7), so the restructuring has a safe test run.
- Merge the duplicate helpers before splitting `server.ts`.

## Verification audit and follow-up (2026-12-11)

Phase 1 (`2784ab2`) and Phase 2 (`95fbea2`) were installed, built and tested from clean clones. Verdict: **conditional pass**, with no regressions found. The two minor issues it raised are now fixed:

- **Unused CSS variables removed:** `--forest-hover` and `--forest-active` (`globals.css`), and `--legal-card-bg`, `--legal-forest-hover` and `--legal-mint` (`legal.module.css`).
- **Wrong figures corrected** in this file, `CLEANUP_LOG.md`, `CODEBASE_AUDIT.md`, `DEPENDENCIES.md` and `TECHNICAL_DEBT.md`.

The tables above describe Phase 2 as it ended at `817fc0d`. After this follow-up:

| Metric | Phase 2 end | After follow-up |
|---|---|---|
| Lines of source | 8,206 | 8,201 |
| Lines of CSS | 2,541 | 2,536 |
| Client JS | 700,141 B | 700,141 B |
| Client CSS | 63,190 B | 63,072 B |

Checks: typecheck passes, 34 / 34 unit tests pass, and the build passes. Apart from the 5 variables, the built CSS is unchanged. The database test wasn't rerun, because no code changed and it writes to the real database.
