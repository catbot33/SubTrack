# Changelog

All notable changes on the `Trying-structuring` branch.

## Unreleased — Structure

- **Routes:** `server.ts` (746 lines) now only sets up and starts the app. The 35 routes moved unchanged into `routes/`, one file per area. The same-origin check is in `routes/same-origin.ts` and covers the same paths as before.
- **Dashboard:** `dashboard-client.tsx` (867 lines) now only holds navigation and shared state. Each screen has its own component and stylesheet in `app/dashboard/` (`overview`, `subscriptions`, `review`, `reminders`, `connections`, `settings`). `shared.module.css` holds the styles that several screens use, and scan and review logic is in `use-review.ts`. Look and behaviour are unchanged.
- **Backend folders:** `Workers/` is now `server/`, grouped into `auth`, `gmail`, `extraction` (scans and AI email reading), `reminders` and `subscriptions`, with `db.ts` next to them. `Authentication-JWT.ts` is now `auth/session.ts`. Only import paths changed. Older entries and the cleanup and audit docs use the old paths.
- **Project setup:** added `README.md` and `npm test`. Every test that writes to a database now skips itself unless that database is on this computer. The package is named `subtrack` instead of `google-outlook-auth-jwt`.

## Unreleased — Database load fixes

Details, measurements and risks: `DATABASE_LOAD_FIXES.md`.

- **Gmail event table:** one reusable fallback row per mailbox, automatic cleanup, no retries after Google rejects a sign-in, and events are deleted with the account. The dashboard asks the user to reconnect.
- **Audit fixes:** cleanup only deletes finished events, only one worker syncs a mailbox at a time, reminders interrupted while sending are recovered, and dismissed findings stay dismissed.
- **WhatsApp:** a message with an unknown outcome is no longer repeated, except for the last reminder before a renewal. New delivery status: `unconfirmed`.
- **Reminders:** editing a subscription no longer loses a reminder that is still due.
- **Same-day reminders:** a subscription that renews today now gets one reminder, but only if no earlier reminder went out for that renewal.
- **Reminder times:** daily reminders start at 9 AM in the user's time zone, which the dashboard reads from the browser. New ones aren't started after 6 PM. A subscription saved inside its reminder window is announced immediately, at any hour.
- **Duplicates:** a finding from a merchant that is already saved updates that subscription, unless the user chooses to keep both. The add form warns about an existing one.
- **Cancellations:** a cancellation email for a saved subscription asks the user whether to remove it. Nothing is removed automatically.
- **Billing dates:** the stored date stays as the user confirmed it and the next renewal is worked out from it, so a plan billed on the 31st no longer drifts to the 28th.
- **Review:** complete findings can be saved while others still need details, unfinished scans come back after a page refresh (not after a server restart), and findings whose last email is old are marked.
- **Costs and Overview:** amounts such as `Rs. 1,500`, `Rs500` and `R$ 20` are read correctly, and the Overview states what really needs attention.
- **WhatsApp template:** reminders use an approved template when `WHATSAPP_REMINDER_TEMPLATE_NAME` is set (and `WHATSAPP_REMINDER_TEMPLATE_LANGUAGE`, default `en_US`). The template body needs 3 variables: `{{1}}` name and cost, `{{2}}` when, `{{3}}` date. Without it, reminders are plain text, which WhatsApp only delivers within 24 hours of the person's last message.
- **Gmail:** reconnecting no longer skips mail, missing permission asks the user to reconnect, rate limits don't, and Connections and Settings show the same status. Watch registration uses the mailbox lock.
- **Tests:** added `server/extraction/extraction-confirm.test.ts`, an integration test for `/api/extraction/confirm`.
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
