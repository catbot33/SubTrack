import { Router } from 'express';
import type { Request, Response } from 'express';
import prisma from '../server/db.ts';
import { authenticateJWT } from '../server/auth/session.ts';
import { runReminderCycle } from '../server/reminders/reminder-scheduler.ts';
import { isTimeZone, safeTimeZone } from '../server/reminders/reminder-utils.ts';
import { whatsappConfigured } from '../server/reminders/whatsapp-service.ts';

/** When reminders are sent. */
const router = Router();

router.get('/api/reminders/settings', authenticateJWT, async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  try {
    const user = await prisma.user.upsert({
      where: { email: req.user!.email },
      update: { name: req.user!.name, avatar: req.user!.avatar },
      create: { email: req.user!.email, name: req.user!.name, avatar: req.user!.avatar, provider: req.user!.provider, providerId: req.user!.id },
    });
    const latestTest = await prisma.reminderDelivery.findFirst({
      where: { userEmail: req.user!.email, kind: 'connection_test' },
      orderBy: { createdAt: 'desc' },
      select: { status: true, scheduledFor: true, sentAt: true, lastError: true },
    });
    res.json({
      whatsappNumber: user.whatsappNumber ? `+${user.whatsappNumber}` : null,
      connectedAt: user.whatsappConnectedAt?.toISOString() || null,
      reminderLeadDays: user.reminderLeadDays,
      timeZone: user.timeZone,
      whatsappConfigured: whatsappConfigured(),
      latestTest: latestTest ? { ...latestTest, scheduledFor: latestTest.scheduledFor.toISOString(), sentAt: latestTest.sentAt?.toISOString() || null } : null,
    });
  } catch { res.status(500).json({ error: 'Unable to load reminder settings.' }); }
});

router.patch('/api/reminders/settings', authenticateJWT, async (req: Request, res: Response) => {
  const leadDays = Number(req.body?.reminderLeadDays);
  if (![1, 3, 7].includes(leadDays)) { res.status(400).json({ error: 'Choose a reminder lead time of 1, 3, or 7 days.' }); return; }
  const timeZone = safeTimeZone(typeof req.body?.timeZone === 'string' ? req.body.timeZone : undefined);
  try {
    const user = await prisma.user.upsert({
      where: { email: req.user!.email },
      update: { name: req.user!.name, avatar: req.user!.avatar, reminderLeadDays: leadDays, timeZone },
      create: { email: req.user!.email, name: req.user!.name, avatar: req.user!.avatar, provider: req.user!.provider, providerId: req.user!.id, reminderLeadDays: leadDays, timeZone },
    });
    await prisma.reminderDelivery.updateMany({
      where: { userEmail: req.user!.email, kind: 'renewal', status: 'pending' },
      data: { status: 'cancelled', lastError: 'Reminder timing changed by the user.' },
    });
    void runReminderCycle();
    res.json({ reminderLeadDays: user.reminderLeadDays, timeZone: user.timeZone });
  } catch { res.status(500).json({ error: 'Unable to update reminder timing.' }); }
});

// The dashboard reports the browser's time zone, so reminders arrive in the user's own daytime.
router.patch('/api/reminders/time-zone', authenticateJWT, async (req: Request, res: Response) => {
  const timeZone = req.body?.timeZone;
  if (!isTimeZone(timeZone)) { res.status(400).json({ error: 'Unknown time zone.' }); return; }
  const user = req.user!;
  try {
    const current = await prisma.user.findUnique({ where: { email: user.email }, select: { timeZone: true } });
    if (current?.timeZone !== timeZone) {
      await prisma.user.upsert({
        where: { email: user.email },
        update: { timeZone },
        create: { email: user.email, name: user.name, avatar: user.avatar, provider: user.provider, providerId: user.id, timeZone },
      });
      void runReminderCycle();
    }
    res.json({ timeZone });
  } catch { res.status(500).json({ error: 'Unable to update your time zone.' }); }
});

export default router;
