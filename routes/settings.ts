import { Router } from 'express';
import type { Request, Response } from 'express';
import prisma from '../server/db.ts';
import { authenticateJWT } from '../server/auth/session.ts';
import { registerWatch } from '../server/gmail/gmail-watch.ts';
import { runReminderCycle } from '../server/reminders/reminder-scheduler.ts';

/** Profile, account and bulk settings. */
const router = Router();

router.get('/api/settings/account', authenticateJWT, async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  try {
    const user = await prisma.user.upsert({
      where: { email: req.user!.email },
      update: { name: req.user!.name, avatar: req.user!.avatar },
      create: { email: req.user!.email, name: req.user!.name, avatar: req.user!.avatar, provider: req.user!.provider, providerId: req.user!.id },
      include: { _count: { select: { subscriptions: true, gmailConnections: true } } },
    });
    const remindersOn = await prisma.subscription.count({ where: { userEmail: user.email, reminderEnabled: true } });
    res.json({
      profile: { name: user.profileName || user.name, avatar: user.profileAvatar ?? user.avatar, email: user.email },
      monitoringPaused: user.monitoringPaused,
      subscriptions: user._count.subscriptions,
      remindersOn,
      gmailConnections: user._count.gmailConnections,
    });
  } catch { res.status(500).json({ error: 'Unable to load account settings.' }); }
});

router.patch('/api/settings/profile', authenticateJWT, async (req: Request, res: Response) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const avatar = typeof req.body?.avatar === 'string' ? req.body.avatar.trim() : '';
  if (!name || name.length > 80) { res.status(400).json({ error: 'Enter a name up to 80 characters.' }); return; }
  if (avatar.length > 1_500_000) { res.status(400).json({ error: 'The profile picture is too large.' }); return; }
  if (avatar) {
    const uploadedImage = /^data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/=]+$/.test(avatar);
    let secureUrl = false;
    try { secureUrl = new URL(avatar).protocol === 'https:'; } catch { secureUrl = false; }
    if (!uploadedImage && !secureUrl) { res.status(400).json({ error: 'Choose a valid profile picture.' }); return; }
  }
  try {
    const user = await prisma.user.update({ where: { email: req.user!.email }, data: { profileName: name, profileAvatar: avatar || null } });
    res.json({ profile: { name: user.profileName || user.name, avatar: user.profileAvatar ?? user.avatar, email: user.email } });
  } catch { res.status(500).json({ error: 'Unable to update your profile.' }); }
});

router.patch('/api/settings/reminders', authenticateJWT, async (req: Request, res: Response) => {
  if (typeof req.body?.enabled !== 'boolean') { res.status(400).json({ error: 'Choose whether reminders are enabled.' }); return; }
  try {
    const changed = await prisma.subscription.updateMany({ where: { userEmail: req.user!.email }, data: { reminderEnabled: req.body.enabled } });
    if (!req.body.enabled) {
      await prisma.reminderDelivery.updateMany({ where: { userEmail: req.user!.email, kind: 'renewal', status: 'pending' }, data: { status: 'cancelled', lastError: 'All reminders disabled by the user.' } });
    } else void runReminderCycle();
    res.json({ enabled: req.body.enabled, count: changed.count });
  } catch { res.status(500).json({ error: 'Unable to update reminders.' }); }
});

router.patch('/api/settings/monitoring', authenticateJWT, async (req: Request, res: Response) => {
  if (typeof req.body?.paused !== 'boolean') { res.status(400).json({ error: 'Choose whether live monitoring is paused.' }); return; }
  try {
    const connections = await prisma.gmailConnection.findMany({ where: { ownerEmail: req.user!.email, watchStatus: { not: 'reconnect_required' } }, select: { gmailEmail: true } });
    const emails = connections.map((item) => item.gmailEmail);
    await prisma.$transaction([
      prisma.user.update({ where: { email: req.user!.email }, data: { monitoringPaused: req.body.paused } }),
      // A mailbox that needs a new sign-in keeps saying so. Pausing or resuming can't fix that.
      prisma.gmailConnection.updateMany({ where: { ownerEmail: req.user!.email, watchStatus: { not: 'reconnect_required' } }, data: { watchStatus: req.body.paused ? 'paused' : 'pending', lastError: null } }),
    ]);
    if (!req.body.paused) await prisma.gmailWebhookEvent.updateMany({ where: { emailAddress: { in: emails }, status: 'paused' }, data: { status: 'pending', lastError: null } });
    if (!req.body.paused) void Promise.allSettled(emails.map((email) => registerWatch(email)));
    res.json({ paused: req.body.paused });
  } catch { res.status(500).json({ error: 'Unable to update live monitoring.' }); }
});

router.delete('/api/settings/subscriptions', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const deleted = await prisma.subscription.deleteMany({ where: { userEmail: req.user!.email } });
    res.json({ deleted: deleted.count });
  } catch { res.status(500).json({ error: 'Unable to delete subscriptions.' }); }
});

router.delete('/api/settings/account', authenticateJWT, async (req: Request, res: Response) => {
  try {
    // Gmail events have no foreign key to the user, so they don't cascade with the account.
    const mailboxes = await prisma.gmailConnection.findMany({ where: { ownerEmail: req.user!.email }, select: { gmailEmail: true } });
    await prisma.$transaction([
      // Mailbox before events, the same lock order as the Gmail worker, so the two can't deadlock.
      prisma.user.deleteMany({ where: { email: req.user!.email } }),
      prisma.gmailWebhookEvent.deleteMany({ where: { emailAddress: { in: mailboxes.map((item) => item.gmailEmail) } } }),
    ]);
    res.clearCookie('session_token');
    res.clearCookie('gmail_connection');
    res.clearCookie('oauth_intent');
    res.status(204).end();
  } catch { res.status(500).json({ error: 'Unable to delete your account.' }); }
});

export default router;
