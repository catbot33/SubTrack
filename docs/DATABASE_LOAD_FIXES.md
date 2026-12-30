# Database Load Fixes (2026-12-11)

Two separate fixes. No new dependencies, no schema change, no migration, and no change to the shape of any API response. One new value can appear in an existing field: a Gmail connection's `status` can now be `reconnect_required`.

## Fix 1: the Gmail event table

### Root cause
- The fallback sync created a new `GmailWebhookEvent` row per mailbox per interval (`fallback:<mailbox>:<minute>`), and nothing deleted rows.
- `invalid_grant` (Google rejected the saved sign-in) was treated as temporary. `lastSyncAt` never advanced, so the mailbox got another row every minute, with 5 fresh attempts each time.
- The connection stayed `polling`, so the dashboard said "Monitoring new emails".

### Changes

| File | Change |
|---|---|
| `server/gmail/gmail-watch.ts` | One reusable fallback row per mailbox. A rejected sign-in sets `watchStatus` to `reconnect_required` and stops retries. Finished fallback rows, and other finished events older than 7 days, are deleted at startup and every 6 hours. Pending, processing, paused and retryable events are never deleted. |
| `server.ts` | Deleting an account also deletes its Gmail events. |
| `app/dashboard/connections-screen.tsx` | Shows "Gmail access expired · Reconnect Gmail". |
| `server/gmail/gmail-watch.test.ts` | Test for which errors mean "reconnect". |

## Fix 2: constant database polling

### Root cause
Two 5-second timers queried the database whether or not there was work. Nearly all work starts in the same process or has a known due time. The dashboard also polled every 15 seconds in background tabs.

### Changes

| File | Change |
|---|---|
| `server/reminders/reminder-scheduler.ts` | Sleeps until the next pending delivery or the next local midnight, for at most 1 hour. A change made during a run triggers another run. |
| `server/reminders/reminder-utils.ts` | `nextDateChange()` finds the next local midnight. |
| `server/gmail/gmail-watch.ts` | The event worker runs when events are added, and only wakes itself while some are waiting. The fallback sync drops to hourly when no mailbox can be synced, and returns to normal when one is connected or resumed. |
| `server.ts` | Adding a subscription and confirming findings now trigger the reminder check. They relied on the 5-second timer before. |
| `app/dashboard/dashboard-client.tsx` | A background tab doesn't poll. It refreshes when the user returns. |
| `server/reminders/reminder-scheduler.test.ts` | Tests `nextDateChange()` in every time zone and across a clock change. |

## Before and after

Measured on a local PostgreSQL 18.7 with a fake Google and WhatsApp. "Mixed" is 2 working mailboxes and 4 with expired sign-ins, like the live data. Counts are SQL statements from the Postgres log, after the first 10 seconds.

| Scenario | Before | After Fix 1 | After both |
|---|---|---|---|
| Idle app, statements per minute | 37.2 | not measured | **0** (20 minutes) |
| Idle app, longest quiet gap | 3 s | not measured | **20 min** (the whole run) |
| Mixed, statements per minute | 261.4 | 72.3 | 23.9 (31.8 after the audit fixes) |
| Mixed, longest quiet gap | 4 s | 4 s | 60 s |
| Mixed, event rows after 5 minutes | 36 | 6 | 6 |
| Mixed, Google token requests in 5 minutes | 116 | 4 | 4 |
| Mixed with `GMAIL_FALLBACK_INTERVAL_MS=900000` | not measured | not measured | **1.2** per minute, 15 min gap |

Deleting a 108,500-row backlog took under 0.1 seconds locally.

## Test results

| Check | Result |
|---|---|
| Typecheck, production build | Pass for each fix |
| Unit tests (local database) | 37 / 37 after Fix 1, 38 / 38 after both |
| Fix 1 behaviour | Expired sign-in stops retrying; reconnect resumes from the saved cursor (polling mode only); a temporary Google outage recovers without asking to reconnect; a late failure can't undo a reconnect; cleanup keeps every unfinished event |
| Fix 1 through the server | Connection status, pause and resume, push events with duplicates, account deletion. Passed again after Fix 2. |
| Fix 2 behaviour | Reminder sent at local midnight; failed send retried at its due time; changes during a run aren't missed; no duplicates; leftover events handled at startup; connecting a mailbox while idle restarts syncing |
| Fix 2 through the server | WhatsApp confirmation after 10 s; reminders 0.3 s after adding or confirming a subscription; recovery from a 20 s database outage |
| Browser | Reconnect link shown; 0 requests in 35 s while hidden, 1 on return, then every 15 s |

Not tested: real Google, WhatsApp or Neon.

## Audit fixes

A verification audit compared both fixes with the original code. Four defects were then fixed. The first came from Fix 1. The others were already in the original code.

| Defect | Fix | Checked by |
|---|---|---|
| Cleanup deleted unfinished events older than 7 days | Only `completed`, `ignored` and exhausted `failed` events are deleted (`server/gmail/gmail-watch.ts`) | Every status, attempt count and age |
| Two processes could sync the same mailbox | One worker per mailbox, using a short row lock and a 2-minute lease renewed every 30 seconds. Fallback no longer resets a row that is being synced. (`server/gmail/gmail-watch.ts`) | 3 processes starting together, 6 runs: each email analysed once. A 150-second sync with a second process waiting: no repeats. |
| A reminder stayed in `sending` after a crash | After 2 minutes it is recovered. The final remediation below changed when it is sent again. (`server/reminders/reminder-scheduler.ts`) | Crash and database loss while sending; 3 processes recovering together sent it once |
| Dismissed findings came back | A repeated scan no longer changes a finding's status (`server/gmail/gmail-watch.ts`) | Dismissed, superseded and pending findings |

Account deletion now removes the user before the events, so it locks rows in the same order as the worker (`server.ts`). 40 deletions during syncing gave no deadlocks.

## Final remediation

Seven remaining defects from the audit. No schema change and no new dependency. "Before" is the code with the audit fixes above. Most faults were run on both versions. The sign-in errors in section 4 were only run in full on the new one.

### 1. Duplicate WhatsApp messages
- **Root cause:** a timeout (15 s), a dropped connection and a gateway error were all treated as "not sent" and retried, up to 3 times. A failed database save after a successful send also counted as a failed send. Meta's send API documents no idempotency key, so a repeat can't be detected by WhatsApp.
- **Fix:** `server/reminders/whatsapp-service.ts` separates "not sent" (Meta returned an error, or no connection was made) from "unknown". The timeout is now 45 s. "Not sent" is retried as before. "Unknown" becomes the new delivery status `unconfirmed` and isn't repeated, because another reminder goes out the next day. Only the last reminder before a renewal is sent once more. Results that can't be saved are kept in memory and saved when the database returns. A crash while sending follows the same rule.

| Fault | Messages delivered before | After | After, last reminder |
|---|---|---|---|
| Answers after 20 s | 2 or more | 1 | 1 |
| Answers after 50 s | 3 | 1 | 2 |
| Connection dropped after accepting | 3 | 1 | 2 |
| Gateway error after accepting | 3 | 1 | 2 |
| Accepted, database down while saving | 2 | not measured | 1 |
| Killed while sending | 2 | 1 | 2 |

### 2. Cancelled reminders
- **Root cause:** an edit cancels the pending reminder. The scheduler then tried to create it again, found the same unique key and did nothing.
- **Fix:** `dueReminder()` in `server/reminders/reminder-utils.ts` decides what is due today, both when creating and when sending. A cancelled reminder that is still due is brought back, keeping its retry time. One that is no longer due is cancelled instead of sent. The message always uses the current name, cost and date.
- **Tested:** 11 cases (10 kinds of edit, and no edit) while a failed send waits to retry. Before: 5 of the 7 reminders that should have been sent were lost. After: all 11 correct, and editing after the reminder was sent never repeats it.

### 3. Mail missed on reconnection
- **Root cause:** in push mode, registering the watch replaced the saved cursor with Google's current one. After an expired cursor, only 7 days were searched, and the new cursor was read at the same time as the mail list. Emails that couldn't be read were skipped while the cursor moved on.
- **Fix (`server/gmail/gmail-watch.ts`):** the saved cursor always wins. After a 404, the search goes back to the last sync (7 to 30 days), and the cursor is read before the list. If an email can't be read or analysed, the cursor stays and the email is tried again. After 5 attempts, an email the AI never answers properly is skipped.
- **historyId:** Google documents it as a string in push messages, `history.list` and `watch`. Strings are accepted at any length. Whole numbers are accepted too, as long as they're exact.

### 4. Sign-in errors
- **Root cause:** only `invalid_grant` meant "reconnect". Missing permission and a missing refresh token were retried forever. The manual scan had the opposite problem: it told users to reconnect for every 403, including rate limits.
- **Fix:** `gmailAccessProblem()` in `server/gmail/gmail-service.ts` is used by both.

| Asks the user to reconnect | Retried |
|---|---|
| `invalid_grant`, 401 from Gmail, no refresh token | 403 rate and daily limits, 429, 5xx, network errors |
| 403 `insufficientPermissions` | 403 Gmail API not enabled, Pub/Sub topic not authorized |
| 403 `domainPolicy` (blocked by the organization) | `invalid_client` (wrong client secret on the server) |

### 5. Connection status
- **Root cause:** Settings only looked at the pause switch. Pausing also overwrote `reconnect_required`.
- **Fix:** `app/dashboard/gmail-status.ts` is the only place that turns a status into what the user sees, and both screens use it. Pausing no longer hides an expired sign-in. A mailbox that is failing temporarily says so.

### 6. Duplicate Gmail processing
- **Root cause:** watch registration scanned recent mail outside the mailbox lock, at startup and every 6 hours. A worker that had lost its lease could still save its result and move the cursor back.
- **Fix:** registration is now an event (`register:<mailbox>`) under the same lock. The repeated scan of recent mail is gone, because the cursor covers it. A worker can only save if the event's `updatedAt` is exactly what it last wrote.

| Test | Before | After |
|---|---|---|
| 3 processes start together, 8 runs with recent mail | Repeats in all 8 | 0 repeats |
| Started 3 times in a row | Each email analysed 4 times | Once |
| Worker cut off past its lease, then returns | Cursor moved back (260 to 230) | Cursor kept, worker stops |
| 50 s database outage during a 100 s sync | No repeats | No repeats |

### 7. `/api/extraction/confirm`
`server/extraction/extraction-confirm.test.ts` starts the real server and checks the whole flow: scan, rejected requests, confirm, repeated confirm and the reminder. Every outside service is faked. It only runs against a database on this computer and after `npm run build`. Otherwise it is skipped.

### Performance
Same setup as the table above, 5 minutes after startup.

| | Original | Before this round | After |
|---|---|---|---|
| Idle, statements per minute | 37.2 | 0 | 0 |
| Mixed, statements per minute | 261.4 | 31.8 | 29.8 |
| Mixed with a 15-minute interval, statements per minute | not measured | 1.2 (shorter run) | 2.0, with 15-minute quiet gaps |
| Mixed, Gmail requests in 5 minutes | not measured | 24 | 16 |

### Test results
- Typecheck and production build pass. Unit and integration tests: 43 / 43, three times.
- Rerun and passed: cleanup, restart, outage, midnight, 3-process, old-and-new overlap, push, account deletion and API contract suites. 30 reminders with 3 processes: 30 sent, 0 duplicates, 3 runs, with no failed cycles.

### Remaining limitations
- **Not tested against real Google, WhatsApp or Neon.** Real Pub/Sub delivery, Meta's behaviour on timeouts and the exact 403 responses are only checked against their documentation.
- **WhatsApp can still deliver twice, or not at all.** The last reminder can arrive twice. An unconfirmed earlier reminder may never have arrived. "Sent" means WhatsApp accepted the message, not that it was delivered. Knowing that needs a WhatsApp status webhook.
- After a crash, a mailbox waits about 2 minutes for another worker, including during its first scan.
- A crash during a sync means the emails in progress are analysed again. They are saved once.
- Mail older than 30 days isn't recovered automatically if the cursor has also expired. The scan that starts after reconnecting still covers it.
- The manual scan is separate from monitoring, so the same email can be analysed by both.

## Risks

- **The first start deletes the old backlog** (about 108,000 rows) from whichever database `DATABASE_URL` points to. This can't be undone from the app.
- **Neon still won't sleep while a working mailbox syncs every minute.** Neon needs 5 quiet minutes. Set `GMAIL_FALLBACK_INTERVAL_MS=900000` (new mail is found within 15 minutes instead of 1), or set up Pub/Sub.
- After a database outage, reminders recover within 60 seconds instead of 5.
- After a crash during a Gmail sync, that mailbox waits about 2 minutes (or until the next fallback check, if later) before another worker takes over. It was about 3 seconds before.
- A reminder with an unknown outcome is only sent again if it is the last one before the renewal. The user may get that one twice.
- Rows changed directly in the database, or by a second copy of the app, can take up to an hour to be noticed.
- A rejected sign-in needs the user to reconnect. In Google's testing mode this happens every 7 days.
