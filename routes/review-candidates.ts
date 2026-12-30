import { Router } from 'express';
import type { Request, Response } from 'express';
import prisma from '../server/db.ts';
import { authenticateJWT } from '../server/auth/session.ts';
import { openGmailTokens } from '../server/gmail/gmail-token.ts';
import { connectionStatus, saveGmailConnection, serializeCandidate } from '../server/gmail/gmail-watch.ts';
import { remindAboutSaved } from '../server/reminders/reminder-scheduler.ts';
import { subscriptionStore } from '../server/subscriptions/subscription-store.ts';
import type { ConfirmedFinding } from '../server/subscriptions/subscription-store.ts';

/** Findings from live Gmail monitoring that wait for the user. */
const router = Router();

router.get('/api/review-candidates', authenticateJWT, async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  try {
    const userEmail = req.user!.email.toLowerCase();
    const loadConnections = () => prisma.gmailConnection.findMany({
      where: { ownerEmail: userEmail }, orderBy: { createdAt: 'asc' },
      select: { watchStatus: true, watchExpiration: true, lastError: true, owner: { select: { monitoringPaused: true } } },
    });
    let connections = await loadConnections();
    if (!connections.length) {
      const cookieTokens = openGmailTokens(req.cookies.gmail_connection);
      if (cookieTokens) {
        await saveGmailConnection(userEmail, cookieTokens);
        connections = await loadConnections();
      }
    }
    const records = await prisma.reviewCandidate.findMany({ where: { userEmail, status: 'pending' }, orderBy: { receivedAt: 'desc' }, take: 200 });
    const connection = connections.find((item) => item.watchStatus === 'reconnect_required') ?? connections[0];
    res.json({
      candidates: records.map(serializeCandidate),
      monitoring: connection ? { status: connectionStatus(connection.watchStatus, connection.owner.monitoringPaused), expiresAt: connection.watchExpiration?.toISOString() || null, error: connection.lastError }
        : { status: 'disconnected', expiresAt: null, error: null },
    });
  } catch { res.status(500).json({ error: 'Unable to load new Gmail findings.' }); }
});

router.post('/api/review-candidates/confirm', authenticateJWT, async (req: Request, res: Response) => {
  const incoming = Array.isArray(req.body?.subscriptions) ? req.body.subscriptions.slice(0, 200) : [];
  const candidateIds = incoming.map((item: any) => String(item?.candidateId || '')).filter(Boolean);
  if (!candidateIds.length || candidateIds.length !== incoming.length) {
    res.status(400).json({ error: 'Choose at least one new subscription to confirm.' });
    return;
  }
  const userEmail = req.user!.email.toLowerCase();
  const records = await prisma.reviewCandidate.findMany({ where: { id: { in: candidateIds }, userEmail, status: 'pending', tag: { not: 'cancellation' } } });
  if (records.length !== candidateIds.length) {
    res.status(409).json({ error: 'One of these findings is no longer awaiting review.' });
    return;
  }
  const allowed = new Map(records.map((record) => [record.id, record]));
  const subscriptions: ConfirmedFinding[] = incoming.map((item: any) => {
    const original = allowed.get(String(item.candidateId))!;
    return {
      emailId: original.emailId, subject: original.subject, from: original.sender,
      date: original.receivedAt.toUTCString(), timestamp: original.receivedAt.getTime(), isQualified: true,
      tag: item.tag === 'trial' ? 'trial' : 'subscription',
      serviceName: String(item.serviceName || '').trim().slice(0, 160),
      amount: item.amount ? String(item.amount).slice(0, 80) : undefined,
      billingFrequency: item.billingFrequency ? String(item.billingFrequency).slice(0, 40) : undefined,
      renewalOrEndDate: item.renewalOrEndDate ? String(item.renewalOrEndDate).slice(0, 10) : undefined,
      summary: original.summary,
      saveAs: typeof item.saveAs === 'string' ? item.saveAs : undefined,
    };
  });
  if (subscriptions.some((item) => !item.serviceName || !['weekly', 'monthly', 'quarterly', 'annually'].includes(item.billingFrequency || '') || !/^\d{4}-\d{2}-\d{2}$/.test(item.renewalOrEndDate || ''))) {
    res.status(400).json({ error: 'Merchant, billing frequency, and renewal date are required for every subscription.' });
    return;
  }
  try {
    const saved = await subscriptionStore.addExtracted(req.user!, subscriptions);
    void remindAboutSaved(saved.savedIds);
    await prisma.reviewCandidate.updateMany({ where: { id: { in: candidateIds }, userEmail }, data: { status: 'confirmed' } });
    res.json({ success: true, count: subscriptions.length, savedSubscriptions: saved.subscriptions });
  } catch { res.status(500).json({ error: 'Unable to save these subscriptions. Your review is still available.' }); }
});

// The user agreed that a cancellation email means this saved subscription has ended.
router.post('/api/review-candidates/:id/remove-subscription', authenticateJWT, async (req: Request, res: Response) => {
  const userEmail = req.user!.email.toLowerCase();
  try {
    const candidate = await prisma.reviewCandidate.findFirst({ where: { id: req.params.id, userEmail, status: 'pending', tag: 'cancellation' } });
    if (!candidate) { res.status(404).json({ error: 'Review item not found.' }); return; }
    const removed = await subscriptionStore.remove(req.user!, String(req.body?.subscriptionId || ''));
    if (!removed) { res.status(404).json({ error: 'Subscription not found.' }); return; }
    await prisma.reviewCandidate.update({ where: { id: candidate.id }, data: { status: 'confirmed' } });
    res.status(204).end();
  } catch { res.status(500).json({ error: 'Unable to remove the subscription. Please retry.' }); }
});

router.post('/api/review-candidates/:id/dismiss', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const result = await prisma.reviewCandidate.updateMany({ where: { id: req.params.id, userEmail: req.user!.email.toLowerCase(), status: 'pending' }, data: { status: 'dismissed' } });
    if (!result.count) { res.status(404).json({ error: 'Review item not found.' }); return; }
    res.status(204).end();
  } catch { res.status(500).json({ error: 'Unable to dismiss this finding.' }); }
});

export default router;
