# SubTrack Cleanup Progress

## Phases

| Phase | Status | Commits |
|---|---|---|
| 1 — Codebase cleanup | Done, pushed | `2784ab2` |
| 2 — Dead code and dependencies | In progress: Batches 1–2 done | see batches |
| 3 — Restructuring | Not started | — |

## Phase 2 batches

| Batch | Contents | Status | Commit |
|---|---|---|---|
| 1 | P2-D1 to P2-D4: unused imports, the unused `'preparing'` stage, 6 unneeded `export`s | Done | `chore(cleanup): phase 2 batch 1` (`git log --grep "batch 1"`) |
| 2 | P2-P1: move 5 `@types/*` packages to `devDependencies` | Done | `chore(deps): phase 2 batch 2` |

## Metrics

Baseline is commit `2784ab2`, measured 2026-12-10. "Source" means tracked `.ts`, `.tsx`, `.mjs` and `.css` files, excluding `next-env.d.ts`.

| Metric | Phase 2 baseline | After Batch 2 |
|---|---|---|
| Tracked files | 59 | 59 |
| Source files | 39 (8 of them tests) | 39 |
| Lines of source | 8,210 | 8,206 |
| Lines of non-test TS/TSX | 5,051 | 5,047 |
| Lines of CSS | 2,541 | 2,541 |
| Direct dependencies | 23 runtime + 8 dev = 31 | 18 runtime + 13 dev = 31 |
| Unused exports (Knip, tests counted) | 10 exports + 3 types | 2 exports + 3 types (all intentionally kept) |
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
