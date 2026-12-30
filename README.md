# SubTrack

SubTrack finds subscriptions and free trials in a person's Gmail, lets them confirm what it found, and reminds them on WhatsApp before each one renews.

- **Finding subscriptions:** Gemini reads likely emails, from a scan the person starts and from new mail as it arrives. Nothing is saved until they confirm it. They can also add subscriptions by hand.
- **Overview:** monthly and yearly totals in US dollars, and upcoming renewals.
- **Reminders:** WhatsApp messages 1, 3 or 7 days before a renewal, repeated daily until it renews. They start between 9 AM and 6 PM in the person's time zone. A subscription saved inside its reminder window is announced immediately.

One Node process runs everything: Express handles sign-in and the API, Next.js serves the pages, and the reminder and Gmail jobs run in the background. Data is in PostgreSQL through Prisma.

## Run it on your computer

You need Node 24 and a PostgreSQL database that isn't the live one.

1. Install the packages:

   ```
   npm install
   ```

2. Create a file named `.env` in the project folder with the settings below. It is ignored by git, so keep all secrets there.

3. Create the database tables:

   ```
   npx prisma migrate deploy
   ```

4. Start the app and open the address it prints:

   ```
   npm run dev
   ```

> **Check `DATABASE_URL` first.** Starting the app also starts the reminder and Gmail jobs for everyone in that database, so a local copy connected to the live database can message real people.

## Settings

Needed:

| Name | What it's for |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string. With Neon, use the pooled one. |
| `JWT_SECRET` | Long random text that signs sessions and encrypts saved Gmail access. Changing it signs everyone out, and they have to reconnect Gmail. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in and Gmail access |
| `GOOGLE_REDIRECT_URI` | `<app address>/auth/google/callback`. It must match a redirect address on the Google client exactly, including the port. |
| `GEMINI_API_KEY` | Reading emails |

Optional:

| Name | Default | What it's for |
|---|---|---|
| `PORT` | `3500` | Port the app runs on |
| `REDIRECT_URI_BASE` | `http://localhost:3500` | Used for sign-in when `GOOGLE_REDIRECT_URI` isn't set |
| `NODE_ENV` | none | Set to `production` on the live site, so cookies are only sent over HTTPS |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | none | Sending reminders. Without both, no WhatsApp messages are sent. |
| `WHATSAPP_REMINDER_TEMPLATE_NAME`, `WHATSAPP_REMINDER_TEMPLATE_LANGUAGE` | none, `en_US` | Approved reminder template. Without one, WhatsApp only delivers reminders within 24 hours of the person's last message. |
| `WHATSAPP_CONFIRMATION_TEMPLATE_NAME`, `WHATSAPP_CONFIRMATION_TEMPLATE_LANGUAGE` | `hello_world`, `en_US` | Message sent when a number is connected |
| `WHATSAPP_API_VERSION` | `v21.0` | WhatsApp API version |
| `GMAIL_PUBSUB_TOPIC`, `GMAIL_WEBHOOK_TOKEN` | none | Instant Gmail notifications. See [GMAIL_WEBHOOK_SETUP.md](GMAIL_WEBHOOK_SETUP.md). |
| `GMAIL_FALLBACK_INTERVAL_MS` | 1 minute, or 15 with Pub/Sub | How often to check Gmail without a notification. `900000` lets a Neon database sleep between checks. |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | Model that reads the emails |
| `GEMINI_BATCH_SIZE`, `GEMINI_MAX_ATTEMPTS`, `GEMINI_REQUEST_INTERVAL_MS`, `GEMINI_TIMEOUT_MS` | `8`, `3`, `6500`, `60000` | Gemini speed and retry limits |
| `EXTRACTOR_ENV_PATH` | none | A second settings file. It never overrides `.env`. |

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Starts the app for development |
| `npm run build` | Builds it for production |
| `npm start` | Starts the built app |
| `npm test` | Runs all the tests |
| `npm run typecheck` | Checks the types |
| `npm run db:migrate` | Creates a migration after a change to `prisma/schema.prisma`. Development databases only. |
| `npm run db:studio` | Opens a page for browsing the database |

## Tests

`npm test` works without any setup, but skips the tests that write to a database unless `DATABASE_URL` points to one on your own computer. They never run against a hosted database. Google, Gemini and WhatsApp are always faked.

To run everything, use an empty local database. In PowerShell:

```powershell
$env:DATABASE_URL = 'postgresql://postgres:PASSWORD@localhost:5432/subtrack_test'
$env:JWT_SECRET = 'any-text-for-tests'
npx prisma migrate deploy
npm run build
npm test
```

These settings last until you close that terminal, and take priority over `.env`.

## Where things are

| Folder | What's in it |
|---|---|
| `server.ts` | Sets up and starts the app |
| `routes/` | Sign-in and the API, one file per area |
| `server/auth/` | Sessions |
| `server/gmail/` | Reading Gmail, access tokens, attachments and new-mail monitoring |
| `server/extraction/` | Scans, and Gemini reading the emails |
| `server/reminders/` | Reminder timing and WhatsApp |
| `server/subscriptions/` | Saving subscriptions and matching duplicates |
| `server/db.ts` | Database connection |
| `app/` | Pages. `app/dashboard/` has one file and one stylesheet per screen. |
| `prisma/` | Database structure and its migrations |
| `docs/` | [Changes](docs/CHANGELOG.md), [known issues](docs/TECHNICAL_DEBT.md) and older reports |

Tests sit next to the code they check and end in `.test.ts`.

## Good to know

- Scans are kept in memory, so a restart loses one that hasn't been confirmed.
- Reminders only go out while the app is running. Hosting that sleeps can miss a day.
- Until Google verifies the app, only test users added in Google Cloud can connect Gmail.
