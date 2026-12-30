import { Router } from 'express';
import type { Request, Response } from 'express';
import prisma from '../server/db.ts';
import { authenticateJWT } from '../server/auth/session.ts';
import { cancelExtractionJob, confirmExtractionJob, dismissExtractionResult, getExtractionJob, latestExtractionJob, publicJob, startExtraction } from '../server/extraction/extraction-jobs.ts';
import { openGmailTokens } from '../server/gmail/gmail-token.ts';
import { saveGmailConnection, storeAnalysis } from '../server/gmail/gmail-watch.ts';
import { remindAboutSaved } from '../server/reminders/reminder-scheduler.ts';
import { subscriptionStore } from '../server/subscriptions/subscription-store.ts';
import type { ConfirmedFinding } from '../server/subscriptions/subscription-store.ts';

/** Gmail scans the user starts. */
const router = Router();

router.post('/api/extraction/start', authenticateJWT, async (req: Request, res: Response) => {
  const gmailTokens = openGmailTokens(req.cookies.gmail_connection);
  if (!gmailTokens) {
    res.status(409).json({
      error: 'Gmail is not connected. Connect Gmail before starting a scan.',
      reconnectUrl: '/auth/google/connect',
    });
    return;
  }

  // Also migrates Gmail connections created before persistent monitoring existed.
  void saveGmailConnection(req.user!.email.toLowerCase(), gmailTokens).catch((error) => {
    console.warn('[Gmail watch] Could not enable monitoring:', error instanceof Error ? error.message : error);
  });

  const userEmail = req.user!.email.toLowerCase();
  const job = startExtraction(req.user!.id, gmailTokens, async (cancellations) => {
    for (const cancellation of cancellations) await storeAnalysis(userEmail, cancellation);
  });
  res.status(202).json(publicJob(job));
});

router.get('/api/extraction/latest', authenticateJWT, (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  const job = latestExtractionJob(req.user!.id);
  res.json({ job: job && publicJob(job) });
});

router.post('/api/extraction/dismiss', authenticateJWT, async (req: Request, res: Response) => {
  const emailId = String(req.body?.emailId || '');
  if (!dismissExtractionResult(String(req.body?.jobId || ''), req.user!.id, emailId)) {
    res.status(404).json({ error: 'Review item not found.' });
    return;
  }
  // Live monitoring may have queued the same email.
  await prisma.reviewCandidate.updateMany({
    where: { userEmail: req.user!.email.toLowerCase(), status: 'pending', emailId }, data: { status: 'dismissed' },
  }).catch(() => undefined);
  res.status(204).end();
});

router.get('/api/extraction/status/:jobId', authenticateJWT, (req: Request, res: Response) => {
  const job = getExtractionJob(req.params.jobId, req.user!.id);
  if (!job) {
    res.status(404).json({ error: 'Extraction job not found.' });
    return;
  }
  res.json(publicJob(job));
});

router.post('/api/extraction/cancel/:jobId', authenticateJWT, (req: Request, res: Response) => {
  const job = cancelExtractionJob(req.params.jobId, req.user!.id);
  if (!job) {
    res.status(404).json({ error: 'Extraction job not found.' });
    return;
  }
  res.json(publicJob(job));
});

router.post('/api/extraction/confirm', authenticateJWT, async (req: Request, res: Response) => {
  const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId : '';
  const incoming = Array.isArray(req.body?.subscriptions) ? req.body.subscriptions : [];
  const subscriptions: ConfirmedFinding[] = incoming.slice(0, 500).map((item: any) => {
    const value = item && typeof item === 'object' ? item : {};
    return {
    emailId: String(value.emailId || ''),
    subject: String(value.subject || ''),
    from: String(value.from || ''),
    date: String(value.date || ''),
    timestamp: Number(value.timestamp) || Date.now(),
    isQualified: true,
    tag: value.tag === 'trial' ? 'trial' : 'subscription',
    serviceName: String(value.serviceName || 'Subscription').slice(0, 160),
    amount: value.amount ? String(value.amount).slice(0, 80) : undefined,
    billingFrequency: value.billingFrequency
      ? String(value.billingFrequency).slice(0, 40)
      : undefined,
    renewalOrEndDate: value.renewalOrEndDate
      ? String(value.renewalOrEndDate).slice(0, 80)
      : undefined,
    summary: String(value.summary || '').slice(0, 500),
    saveAs: typeof value.saveAs === 'string' ? value.saveAs : undefined,
  }});

  const original = getExtractionJob(jobId, req.user!.id);
  if (!original || !['completed', 'failed', 'cancelled', 'confirmed'].includes(original.stage) || !original.results.length ||
      subscriptions.some((item) => !original.results.some((result) => result.emailId === item.emailId))) {
    res.status(409).json({ error: 'This extraction is not ready to confirm.' });
    return;
  }
  if (subscriptions.some((item) => !item.serviceName.trim() || !['weekly', 'monthly', 'quarterly', 'annually'].includes(item.billingFrequency || '') ||
      !/^\d{4}-\d{2}-\d{2}$/.test(item.renewalOrEndDate || ''))) {
    res.status(400).json({ error: 'Merchant, billing frequency, and renewal date are required for every subscription.' });
    return;
  }
  if (!subscriptions.length) { res.status(400).json({ error: 'Choose at least one subscription to confirm.' }); return; }
  let saved;
  try { saved = await subscriptionStore.addExtracted(req.user!, subscriptions); }
  catch {
    res.status(500).json({ error: 'Unable to save subscriptions. Your review is still available; please retry.' });
    return;
  }
  void remindAboutSaved(saved.savedIds);
  // Live monitoring may have queued the same emails.
  await prisma.reviewCandidate.updateMany({
    where: { userEmail: req.user!.email.toLowerCase(), status: 'pending', emailId: { in: subscriptions.map((item) => item.emailId) } }, data: { status: 'confirmed' },
  }).catch(() => undefined);
  const job = original.stage === 'confirmed' ? original : confirmExtractionJob(jobId, req.user!.id, subscriptions);
  if (!job) {
    res.status(409).json({ error: 'This extraction is not ready to confirm.' });
    return;
  }
  res.json({ success: true, count: subscriptions.length, savedSubscriptions: saved.subscriptions, ...publicJob(job) });
});

export default router;
