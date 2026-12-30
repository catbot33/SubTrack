import type { Prisma } from '@prisma/client';
import prisma from '../db.ts';
import { sendWhatsAppReminder, sendWhatsAppTemplate, UNCONFIRMED_MESSAGE, WhatsAppUncertainError } from './whatsapp-service.ts';
import { dueReminder, isReminderTime, nextReminderTime } from './reminder-utils.ts';

// The scheduler sleeps until something is due. Routes that change reminders call runReminderCycle()
// themselves, and the hourly check is a safety net for anything changed outside this process.
const MAX_SLEEP_MS = 60 * 60 * 1000;
const ERROR_RETRY_MS = 60_000;
const MAX_ATTEMPTS = 3;
// Sending takes 90 seconds at most, so after 2 minutes the process that was sending has stopped.
const SENDING_TIMEOUT_MS = 2 * 60_000;

let timer: ReturnType<typeof setTimeout> | undefined;
let started = false;
let running = false;
let runAgain = false;
// Subscriptions the user has just saved. Lost in a restart, but then the reminder still goes out at the usual time.
const justSaved = new Set<string>();

/** Returns when it is next 9:00 AM for any user, which is when that day's reminders are sent. */
async function reconcileRenewals(now: Date): Promise<number> {
  const saved = new Set(justSaved);
  const subscriptions = await prisma.subscription.findMany({
    where: { renewalOrEndDate: { not: null } },
    include: { user: true },
  });
  for (const subscription of subscriptions) {
    const due = dueReminder(subscription, subscription.user, now);
    // Someone who has just saved a subscription is awake, so their reminder doesn't wait for the morning.
    if (!due || !(saved.has(subscription.id) || isReminderTime(now, subscription.user.timeZone))) continue;
    // 'unconfirmed' and 'sending' count too, because the message may have arrived.
    if (due.onlyIfNoneSent && await prisma.reminderDelivery.count({
      where: { deliveryKey: { startsWith: `renewal:${subscription.id}:${due.renewalKey}:`, not: due.deliveryKey }, status: { in: ['sent', 'unconfirmed', 'sending'] } },
    })) continue;
    const { count } = await prisma.reminderDelivery.createMany({
      data: {
        userEmail: subscription.userEmail,
        subscriptionId: subscription.id,
        kind: 'renewal',
        deliveryKey: due.deliveryKey,
        message: due.message,
        scheduledFor: now,
      },
      skipDuplicates: true,
    });
    // An edit cancels reminders that haven't been sent. If the same one is still due, bring it back.
    // scheduledFor is left alone, so a reminder waiting to retry keeps waiting.
    if (!count) await prisma.reminderDelivery.updateMany({ where: { deliveryKey: due.deliveryKey, status: 'cancelled' }, data: { status: 'pending', message: due.message, lastError: null } });
  }
  for (const id of saved) justSaved.delete(id);
  const timeZones = new Set(subscriptions.map((subscription) => subscription.user.timeZone));
  return Math.min(...[...timeZones].map((timeZone) => nextReminderTime(now, timeZone).getTime()));
}

type Delivery = Prisma.ReminderDeliveryGetPayload<{ include: { user: true; subscription: true } }>;

/** The reminder to send, if this delivery is still today's reminder for its subscription. */
function currentReminder(delivery: Delivery, now: Date) {
  const due = delivery.subscription && dueReminder(delivery.subscription, delivery.user, now);
  return due?.deliveryKey === delivery.deliveryKey ? due : null;
}

/**
 * WhatsApp may already have delivered this message, and there is no way to ask. Another reminder goes out
 * tomorrow, so it isn't repeated. Only the last reminder before a renewal is sent once more, because a repeat
 * is better than missing the renewal.
 */
function afterUncertainSend(delivery: Delivery, attempts: number, now: Date): Prisma.ReminderDeliveryUpdateManyMutationInput {
  const resend = currentReminder(delivery, now)?.isLast && attempts < MAX_ATTEMPTS && delivery.lastError !== UNCONFIRMED_MESSAGE;
  return resend ? { status: 'pending', scheduledFor: now, lastError: UNCONFIRMED_MESSAGE } : { status: 'unconfirmed', lastError: UNCONFIRMED_MESSAGE };
}

/** A crash while sending leaves a delivery in 'sending'. */
async function recoverInterrupted(now: Date) {
  const interrupted = await prisma.reminderDelivery.findMany({
    where: { status: 'sending', updatedAt: { lt: new Date(now.getTime() - SENDING_TIMEOUT_MS) } },
    include: { user: true, subscription: true },
  });
  for (const delivery of interrupted) {
    // Matching on updatedAt lets only one process recover it.
    await prisma.reminderDelivery.updateMany({
      where: { id: delivery.id, status: 'sending', updatedAt: delivery.updatedAt },
      data: afterUncertainSend(delivery, delivery.attempts, now),
    });
  }
}

// Results the database hasn't accepted yet. Without this, a message WhatsApp accepted would look unsent.
const unsavedResults = new Map<string, Prisma.ReminderDeliveryUpdateManyArgs>();

async function saveResult(id: string, attempts: number, data: Prisma.ReminderDeliveryUpdateManyMutationInput) {
  // 'sent' is always true. Anything else only applies if this attempt is still the latest one.
  unsavedResults.set(id, { where: data.status === 'sent' ? { id } : { id, attempts, status: 'sending' }, data });
  await saveResults();
}

async function saveResults() {
  for (const [id, update] of unsavedResults) {
    await prisma.reminderDelivery.updateMany(update);
    unsavedResults.delete(id);
  }
}

async function dispatchPending(now: Date) {
  const deliveries = await prisma.reminderDelivery.findMany({
    where: { status: 'pending', scheduledFor: { lte: now } },
    include: { user: true, subscription: true },
    orderBy: { scheduledFor: 'asc' },
    take: 10,
  });
  for (const delivery of deliveries) {
    const renewal = delivery.kind === 'renewal' ? currentReminder(delivery, now) : null;
    if (!delivery.user.whatsappNumber || (delivery.kind === 'renewal' && !renewal)) {
      await prisma.reminderDelivery.updateMany({ where: { id: delivery.id, status: 'pending' }, data: { status: 'cancelled', lastError: 'This reminder is no longer due.' } });
      continue;
    }
    const claimed = await prisma.reminderDelivery.updateMany({ where: { id: delivery.id, status: 'pending' }, data: { status: 'sending', attempts: { increment: 1 } } });
    if (!claimed.count) continue;
    const attempts = delivery.attempts + 1;
    let result: Prisma.ReminderDeliveryUpdateManyMutationInput;
    try {
      const providerMessageId = renewal
        ? await sendWhatsAppReminder(delivery.user.whatsappNumber, renewal.message, renewal.templateParameters)
        : await sendWhatsAppTemplate(delivery.user.whatsappNumber);
      result = { status: 'sent', sentAt: new Date(), providerMessageId, lastError: null };
      if (renewal) result.message = renewal.message;
      console.log('[reminders] WhatsApp accepted delivery', { deliveryId: delivery.id, kind: delivery.kind, providerMessageId: Boolean(providerMessageId) });
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 500) : 'WhatsApp delivery failed.';
      const uncertain = error instanceof WhatsAppUncertainError;
      console.error(`[reminders] WhatsApp delivery ${uncertain ? 'unconfirmed' : 'rejected'}`, { deliveryId: delivery.id, kind: delivery.kind, attempt: attempts, error: message });
      if (uncertain) result = afterUncertainSend(delivery, attempts, now);
      else if (attempts < MAX_ATTEMPTS) result = { status: 'pending', scheduledFor: new Date(Date.now() + Math.min(10, 2 ** delivery.attempts) * 60_000), lastError: message };
      else result = { status: 'failed', lastError: message };
    }
    // Outside the try block, so a database error is never mistaken for a rejected message.
    await saveResult(delivery.id, attempts, result);
  }
}

/** Sends the reminder for a subscription straight away if it was saved inside its reminder window. */
export function remindAboutSaved(ids: string[]): Promise<void> {
  for (const id of ids) justSaved.add(id);
  return runReminderCycle();
}

export async function runReminderCycle(now = new Date()): Promise<void> {
  if (running) { runAgain = true; return; }
  running = true;
  let wakeAt = Date.now() + ERROR_RETRY_MS;
  try {
    await saveResults();
    const nextMorning = await reconcileRenewals(now);
    await recoverInterrupted(now);
    await dispatchPending(now);
    const sending = await prisma.reminderDelivery.findFirst({ where: { status: 'sending' }, orderBy: { updatedAt: 'asc' }, select: { updatedAt: true } });
    const nextRecovery = sending ? sending.updatedAt.getTime() + SENDING_TIMEOUT_MS : Infinity;
    const nextDelivery = await prisma.reminderDelivery.findFirst({ where: { status: 'pending' }, orderBy: { scheduledFor: 'asc' }, select: { scheduledFor: true } });
    wakeAt = Math.min(nextMorning, nextRecovery, nextDelivery?.scheduledFor.getTime() ?? Infinity);
  } catch (error) { console.error('Reminder cycle failed:', error instanceof Error ? error.message : error); }
  finally { running = false; }
  if (runAgain) { runAgain = false; wakeAt = 0; }
  scheduleNextCycle(wakeAt);
}

function scheduleNextCycle(wakeAt: number): void {
  if (!started) return;
  clearTimeout(timer);
  timer = setTimeout(() => void runReminderCycle(), Math.min(MAX_SLEEP_MS, Math.max(1_000, wakeAt - Date.now())));
  timer.unref?.();
}

export function startReminderScheduler(): void {
  if (started) return;
  started = true;
  void runReminderCycle();
}
