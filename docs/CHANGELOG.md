# Changelog

All notable changes on the `Trying-structuring` branch.

## Unreleased — Database load fixes

Details, measurements and risks: `DATABASE_LOAD_FIXES.md`.

- **Gmail event table:** one reusable fallback row per mailbox, automatic cleanup, no retries after Google rejects a sign-in, and events are deleted with the account. The dashboard asks the user to reconnect.
- **Audit fixes:** cleanup only deletes finished events, only one worker syncs a mailbox at a time, reminders interrupted while sending are recovered, and dismissed findings stay dismissed.
- **WhatsApp:** a message with an unknown outcome is no longer repeated, except for the last reminder before a renewal. New delivery status: `unconfirmed`.
- **Reminders:** editing a subscription no longer loses a reminder that is still due.
- **Gmail:** reconnecting no longer skips mail, missing permission asks the user to reconnect, rate limits don't, and Connections and Settings show the same status. Watch registration uses the mailbox lock.
- **Tests:** added `Workers/extraction-confirm.test.ts`, an integration test for `/api/extraction/confirm`.
- **Database polling:** the 5-second timers are gone. Reminders and Gmail events run when there is work or when something is due. Background dashboard tabs no longer poll.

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
