# Changelog

All notable changes on the `Trying-structuring` branch.

## Unreleased — Phase 2 (dead code and dependencies), complete

### Follow-up to the verification audit
- Removed 5 unused CSS variables from `globals.css` and `legal.module.css`
- Corrected wrong figures in the cleanup docs

### Batch 2 — dependency categories (`817fc0d`)
- Moved `@types/passport`, `@types/passport-google-oauth20`, `@types/pg`, `@types/react` and `@types/react-dom` to `devDependencies`. The version ranges and every resolved version are unchanged.

### Batch 1 — confirmed dead code (`4766422`)
- Removed the unused `DocumentTextIcon` import (`app/privacy/page.tsx`) and `CheckCircleIcon` import (`app/terms/page.tsx`)
- Removed the `'preparing'` scan stage, which the server never sets, from `ExtractionStage`, the dashboard's `JobResponse` type and its label map
- Removed `export` from `SESSION_EXPIRY_STRING`, `SESSION_EXPIRY_SECONDS`, `frequencies`, `validateSubscriptionDetails`, `validDate` and `runGmailWatchCycle`. They're only used inside their own files.

## 2026-12-09 — Phase 1 codebase cleanup (`2784ab2`)

### Removed
- `design-qa.md`, a leftover AI design-session note
- `public/subtrack-logo.png`, which nothing referenced
- Unused `.savedList`, `.savedCard` and `.savedIdentity` styles in `dashboard.module.css`
- The dependencies `express-session`, `@types/express-session` and `ts-node`, plus the duplicate `@prisma/client` dev entry
- Obsolete `SCRAPE_CONCURRENCY` setup in `extraction-jobs.test.ts`

### Added
- `docs/CLEANUP_LOG.md`
