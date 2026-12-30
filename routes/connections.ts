import { Router } from 'express';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import prisma from '../server/db.ts';
import { authenticateJWT } from '../server/auth/session.ts';
import { connectionStatus, enqueueGmailPush, webhookTokenIsValid } from '../server/gmail/gmail-watch.ts';
import { runReminderCycle } from '../server/reminders/reminder-scheduler.ts';
import { normalizeWhatsAppNumber, whatsappConfigured } from '../server/reminders/whatsapp-service.ts';

/** WhatsApp and Gmail connections, and the notifications Google sends about new mail. */
const router = Router();

router.post('/api/connections/whatsapp', authenticateJWT, async (req: Request, res: Response) => {
  let number: string;
  try { number = normalizeWhatsAppNumber(req.body?.number); }
  catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Enter a valid WhatsApp number.' }); return; }
  if (!whatsappConfigured()) { res.status(503).json({ error: 'WhatsApp delivery is not configured yet.' }); return; }
  const scheduledFor = new Date(Date.now() + 10_000);
  try {
    await prisma.$transaction(async (tx) => {
      await tx.user.upsert({
        where: { email: req.user!.email },
        update: { name: req.user!.name, avatar: req.user!.avatar, whatsappNumber: number, whatsappConnectedAt: new Date() },
        create: { email: req.user!.email, name: req.user!.name, avatar: req.user!.avatar, provider: req.user!.provider, providerId: req.user!.id, whatsappNumber: number, whatsappConnectedAt: new Date() },
      });
      await tx.reminderDelivery.updateMany({
        where: { userEmail: req.user!.email, status: 'pending' },
        data: { status: 'cancelled', lastError: 'WhatsApp number changed by the user.' },
      });
      await tx.reminderDelivery.create({
        data: {
          userEmail: req.user!.email,
          kind: 'connection_test',
          deliveryKey: `connection:${req.user!.email}:${randomUUID()}`,
          message: 'SubTrack is connected. Renewal reminders you enable will arrive on this WhatsApp number.',
          scheduledFor,
        },
      });
    });
    const deliveryWake = setTimeout(() => void runReminderCycle(), Math.max(0, scheduledFor.getTime() - Date.now()));
    deliveryWake.unref?.();
    res.status(202).json({ whatsappNumber: `+${number}`, status: 'pending', scheduledFor: scheduledFor.toISOString() });
  } catch { res.status(500).json({ error: 'Unable to save this WhatsApp number.' }); }
});

router.delete('/api/connections/whatsapp', authenticateJWT, async (req: Request, res: Response) => {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { email: req.user!.email },
        data: { whatsappNumber: null, whatsappConnectedAt: null },
      });
      await tx.reminderDelivery.updateMany({
        where: { userEmail: req.user!.email, status: 'pending' },
        data: { status: 'cancelled', lastError: 'WhatsApp disconnected by the user.' },
      });
    });
    res.json({ whatsappNumber: null });
  } catch {
    res.status(500).json({ error: 'Unable to remove this WhatsApp number.' });
  }
});

router.get('/api/connections/gmail', authenticateJWT, async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  try {
    const connections = await prisma.gmailConnection.findMany({
      where: { ownerEmail: req.user!.email.toLowerCase() },
      orderBy: { createdAt: 'asc' },
      select: { gmailEmail: true, watchStatus: true, lastSyncAt: true, createdAt: true, lastError: true, owner: { select: { monitoringPaused: true } } },
    });
    res.json({ connections: connections.map((connection) => ({
      email: connection.gmailEmail,
      status: connectionStatus(connection.watchStatus, connection.owner.monitoringPaused),
      connectedAt: connection.createdAt.toISOString(),
      lastSyncAt: connection.lastSyncAt?.toISOString() || null,
      error: connection.lastError,
    })) });
  } catch { res.status(500).json({ error: 'Unable to load Gmail connections.' }); }
});

// Public endpoint called by the Google Cloud Pub/Sub push subscription.
router.post('/api/webhooks/gmail', async (req: Request, res: Response) => {
  if (!webhookTokenIsValid(req.query.token)) {
    res.status(401).json({ error: 'Invalid webhook token.' });
    return;
  }
  try {
    await enqueueGmailPush(req.body);
    res.status(204).end();
  } catch (error) {
    console.warn('[Gmail webhook] Rejected notification:', error instanceof Error ? error.message : error);
    res.status(400).json({ error: 'Invalid Gmail notification.' });
  }
});

export default router;
