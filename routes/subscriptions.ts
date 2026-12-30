import { Router } from 'express';
import type { Request, Response } from 'express';
import prisma from '../server/db.ts';
import { authenticateJWT } from '../server/auth/session.ts';
import { remindAboutSaved } from '../server/reminders/reminder-scheduler.ts';
import { subscriptionStore, SubscriptionValidationError } from '../server/subscriptions/subscription-store.ts';

/** Saved subscriptions. */
const router = Router();

router.get('/api/subscriptions', authenticateJWT, async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  try { res.json({ subscriptions: await subscriptionStore.list(req.user!) }); }
  catch { res.status(500).json({ error: 'Unable to load saved subscriptions. Please retry.' }); }
});

router.post('/api/subscriptions', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const subscription = await subscriptionStore.addManual(req.user!, req.body);
    void remindAboutSaved([subscription.id]);
    res.status(201).json({ subscription });
  } catch (error) {
    res.status(error instanceof SubscriptionValidationError ? 400 : 500).json({
      error: error instanceof SubscriptionValidationError ? error.message : 'Unable to save the subscription. Your form is still available; please retry.',
    });
  }
});

router.patch('/api/subscriptions/:id', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const subscription = await subscriptionStore.update(req.user!, req.params.id, req.body);
    if (!subscription) { res.status(404).json({ error: 'Subscription not found.' }); return; }
    await prisma.reminderDelivery.updateMany({
      where: { subscriptionId: req.params.id, status: 'pending' },
      data: { status: 'cancelled', lastError: 'Subscription details changed by the user.' },
    });
    if (subscription.reminderEnabled) void remindAboutSaved([subscription.id]);
    res.json({ subscription });
  } catch (error) {
    res.status(error instanceof SubscriptionValidationError ? 400 : 500).json({
      error: error instanceof SubscriptionValidationError ? error.message : 'Unable to update the subscription. Please retry.',
    });
  }
});

router.delete('/api/subscriptions/:id', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const deleted = await subscriptionStore.remove(req.user!, req.params.id);
    if (!deleted) { res.status(404).json({ error: 'Subscription not found.' }); return; }
    res.status(204).end();
  } catch { res.status(500).json({ error: 'Unable to delete the subscription. Please retry.' }); }
});

router.patch('/api/subscriptions/:id/reminder', authenticateJWT, async (req: Request, res: Response) => {
  if (typeof req.body?.enabled !== 'boolean') { res.status(400).json({ error: 'Choose whether the reminder is enabled.' }); return; }
  try {
    const subscription = await subscriptionStore.setReminder(req.user!, req.params.id, req.body.enabled);
    if (!subscription) { res.status(404).json({ error: 'Subscription not found.' }); return; }
    if (!req.body.enabled) {
      await prisma.reminderDelivery.updateMany({
        where: { subscriptionId: req.params.id, status: 'pending' },
        data: { status: 'cancelled', lastError: 'Reminder disabled by the user.' },
      });
    } else void remindAboutSaved([subscription.id]);
    res.json({ subscription });
  } catch { res.status(500).json({ error: 'Unable to update the reminder. Please retry.' }); }
});

export default router;
