import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import next from 'next';
import { passport } from './server/auth/session.ts';
import { startGmailWatchWorker } from './server/gmail/gmail-watch.ts';
import { startReminderScheduler } from './server/reminders/reminder-scheduler.ts';
import authRoutes from './routes/auth.ts';
import connectionsRoutes from './routes/connections.ts';
import exchangeRatesRoutes from './routes/exchange-rates.ts';
import extractionRoutes from './routes/extraction.ts';
import remindersRoutes from './routes/reminders.ts';
import reviewCandidatesRoutes from './routes/review-candidates.ts';
import settingsRoutes from './routes/settings.ts';
import subscriptionsRoutes from './routes/subscriptions.ts';
import { protectedPaths, requireSameOrigin } from './routes/same-origin.ts';

dotenv.config();
if (process.env.EXTRACTOR_ENV_PATH) {
  dotenv.config({ path: process.env.EXTRACTOR_ENV_PATH, override: false });
}

const app = express();
const PORT = process.env.PORT || 3500;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDevelopment = !process.argv.includes('--production');
const nextApp = next({ dev: isDevelopment, dir: __dirname });
const handleNextRequest = nextApp.getRequestHandler();

app.use(cors({ origin: true, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(passport.initialize());

// The same-origin check has to come before the routes it protects.
app.use(protectedPaths, requireSameOrigin);
app.use(authRoutes);
app.use(connectionsRoutes);
app.use(exchangeRatesRoutes);
app.use(subscriptionsRoutes);
app.use(settingsRoutes);
app.use(remindersRoutes);
app.use(extractionRoutes);
app.use(reviewCandidatesRoutes);

async function startServer(): Promise<void> {
  await nextApp.prepare();

  app.all('*', (req, res) => handleNextRequest(req, res));

  app.listen(PORT, () => {
    console.log(`=======================================================`);
    console.log(`🚀 SubTrack running on http://localhost:${PORT}`);
    console.log(`🔒 JWT Session Lifetime: 3 Months (90 Days / 7,776,000s)`);
    console.log(`🌐 Sign in with Google: http://localhost:${PORT}/auth/google`);
    console.log(`=======================================================`);
    startReminderScheduler();
    startGmailWatchWorker();
  });
}

startServer().catch((error) => {
  console.error('Failed to start SubTrack:', error);
  process.exit(1);
});
