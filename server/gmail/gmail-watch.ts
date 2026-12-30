import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { GmailConnection, GmailWebhookEvent, Prisma } from '@prisma/client';
import prisma from '../db.ts';
import { openGmailTokens, sealGmailTokens } from './gmail-token.ts';
import { analyzeEmails } from '../extraction/ai-service.ts';
import { GMAIL_ACCESS_PROBLEMS, gmailAccessProblem, GmailService } from './gmail-service.ts';
import type { GmailTokens, SubscriptionResult } from '../extraction/types.ts';
import { findSavedMatch, sameMerchant } from '../subscriptions/merchant.ts';

type PushEnvelope = {
  message?: { data?: string; messageId?: string; message_id?: string };
};

export function decodeGmailPush(body: unknown): { eventId: string; emailAddress: string; historyId: string } {
  const envelope = body && typeof body === 'object' ? body as PushEnvelope : {};
  const eventId = envelope.message?.messageId || envelope.message?.message_id || '';
  if (!eventId || !envelope.message?.data) throw new Error('Invalid Pub/Sub message.');
  let payload: unknown;
  try { payload = JSON.parse(Buffer.from(envelope.message.data, 'base64').toString('utf8')); }
  catch { throw new Error('Invalid Gmail notification payload.'); }
  const value = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
  const emailAddress = typeof value.emailAddress === 'string' ? value.emailAddress.toLowerCase() : '';
  // Google documents historyId as a string. A number is accepted too, as long as JavaScript can hold it exactly.
  const historyId = typeof value.historyId === 'string' || Number.isSafeInteger(value.historyId) ? String(value.historyId) : '';
  if (!emailAddress || !/^\d+$/.test(historyId)) throw new Error('Incomplete Gmail notification payload.');
  return { eventId, emailAddress, historyId };
}

export function webhookTokenIsValid(received: unknown): boolean {
  const expected = process.env.GMAIL_WEBHOOK_TOKEN;
  if (!expected || typeof received !== 'string') return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(received);
  return left.length === right.length && timingSafeEqual(left, right);
}

function dateOrNull(value?: string): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Queues a finding for review. A cancellation only asks about a saved subscription, and never removes one by itself. */
export async function storeAnalysis(userEmail: string, result: SubscriptionResult): Promise<void> {
  if (result.tag === 'cancellation') {
    const pending = await prisma.reviewCandidate.findMany({ where: { userEmail, status: 'pending', tag: { not: 'cancellation' }, receivedAt: { lte: new Date(result.timestamp) } } });
    const matches = pending.filter((item) => sameMerchant(item.serviceName, result.serviceName)).map((item) => item.id);
    if (matches.length) {
      await prisma.reviewCandidate.updateMany({ where: { id: { in: matches } }, data: { status: 'superseded' } });
    }
    // A subscription saved after the cancellation email isn't the one that was cancelled.
    const saved = await prisma.subscription.findMany({ where: { userEmail, createdAt: { lt: new Date(result.timestamp) } } });
    if (!findSavedMatch(saved, { emailId: '', serviceName: result.serviceName })) return;
  }
  const alreadySaved = result.tag === 'cancellation' ? null : await prisma.subscription.findUnique({
    where: { userEmail_source_sourceId: { userEmail, source: 'gmail', sourceId: result.emailId } },
    select: { id: true },
  });
  if (alreadySaved) return;
  await prisma.reviewCandidate.upsert({
    where: { userEmail_emailId: { userEmail, emailId: result.emailId } },
    update: {
      subject: result.subject, sender: result.from, receivedAt: new Date(result.timestamp), tag: result.tag,
      serviceName: result.serviceName, amount: result.amount, billingFrequency: result.billingFrequency,
      renewalOrEndDate: dateOrNull(result.renewalOrEndDate), summary: result.summary,
      evidence: result.evidence as Prisma.InputJsonValue | undefined,
      merchantInference: result.merchantInference,
      renewalEstimate: result.renewalEstimate as Prisma.InputJsonValue | undefined,
      // The status is left alone, so a finding the user dismissed doesn't come back.
    },
    create: {
      userEmail, emailId: result.emailId, subject: result.subject, sender: result.from,
      receivedAt: new Date(result.timestamp), tag: result.tag, serviceName: result.serviceName,
      amount: result.amount, billingFrequency: result.billingFrequency,
      renewalOrEndDate: dateOrNull(result.renewalOrEndDate), summary: result.summary,
      evidence: result.evidence as Prisma.InputJsonValue | undefined,
      merchantInference: result.merchantInference,
      renewalEstimate: result.renewalEstimate as Prisma.InputJsonValue | undefined,
    },
  });
}

// Emails this process has already analysed, so a retry doesn't send them to the AI again.
const analyzedEmails = new Set<string>();

async function analyzeMessageIds(connection: GmailConnection, gmail: GmailService, messageIds: string[], lease: Lease, lastAttempt: boolean): Promise<void> {
  const userEmail = connection.ownerEmail;
  const key = (id: string) => `${connection.id}:${userEmail}:${id}`;
  const newIds = [...new Set(messageIds)].filter((id) => !analyzedEmails.has(key(id)));
  let eligibleCount = 0;
  let findingCount = 0;
  let failure: unknown;
  for (let offset = 0; offset < newIds.length; offset += 8) {
    const fetched = await Promise.allSettled(newIds.slice(offset, offset + 8).map((id) => gmail.getMessageDetails(id)));
    // A 404 means the message was deleted, so it's skipped.
    const unreadable = fetched.flatMap((item) => item.status === 'rejected' && errorStatus(item.reason) !== 404 ? [item.reason] : []);
    if (unreadable.length) failure ??= unreadable[0];
    if (unreadable.length === fetched.length) throw failure;
    const emails = fetched.flatMap((item) => item.status === 'fulfilled' && item.value.labels.includes('INBOX') && !item.value.labels.includes('CATEGORY_PROMOTIONS') ? [item.value] : []);
    eligibleCount += emails.length;
    lease.check();
    const analyses = await analyzeEmails(emails);
    lease.check();
    for (const analysis of analyses) {
      if (analysis.result) { await storeAnalysis(userEmail, analysis.result); findingCount++; }
      if (!analysis.error) analyzedEmails.add(key(analysis.emailId));
      // An email the AI never answers properly is given up on, so it can't hold up the mailbox forever.
      else if (lastAttempt) console.warn('[Gmail monitor] Email skipped', { emailId: analysis.emailId, error: analysis.error });
      else failure ??= new Error(analysis.error);
    }
  }
  // Fails the sync before the cursor moves, so an email that couldn't be read or analysed is tried again.
  if (failure) throw failure;
  while (analyzedEmails.size > 5000) analyzedEmails.delete(analyzedEmails.values().next().value!);
  console.info('[Gmail monitor]', { userEmail, changedMessages: newIds.length, eligibleMessages: eligibleCount, findings: findingCount });
}

const RECONNECT_REQUIRED = 'reconnect_required';
const EVENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CATCH_UP_DAYS = 30;

/** What every screen shows for a mailbox. Pausing doesn't hide that Google has stopped accepting the sign-in. */
export function connectionStatus(watchStatus: string, monitoringPaused: boolean): string {
  return monitoringPaused && watchStatus !== RECONNECT_REQUIRED ? 'paused' : watchStatus;
}

function errorStatus(error: unknown): number | undefined {
  const value = error as { code?: number; response?: { status?: number } } | null;
  return value?.response?.status ?? value?.code;
}

function fallbackIntervalMs(): number {
  const configured = Number(process.env.GMAIL_FALLBACK_INTERVAL_MS);
  return Number.isFinite(configured)
    ? Math.max(30_000, Math.min(configured, 60 * 60 * 1000))
    : process.env.GMAIL_PUBSUB_TOPIC ? 15 * 60 * 1000 : 60_000;
}

const isRegistration = (event: GmailWebhookEvent) => event.id.startsWith('register:');

async function processEvent(event: GmailWebhookEvent, lease: Lease): Promise<void> {
  const connection = await prisma.gmailConnection.findUnique({ where: { gmailEmail: event.emailAddress }, include: { owner: { select: { monitoringPaused: true } } } });
  if (!connection) {
    return lease.finish({ status: 'ignored', lastError: 'No Gmail connection for this mailbox.' });
  }
  if (connection.owner.monitoringPaused) {
    return lease.finish({ status: 'paused', lastError: 'Live monitoring is paused by the user.' });
  }
  if (connection.watchStatus === RECONNECT_REQUIRED) {
    // Nothing to retry until the user reconnects. The history cursor on the connection is left alone.
    return lease.finish({ status: 'ignored', lastError: connection.lastError });
  }
  const tokens = openGmailTokens(connection.sealedTokens);
  let problem: keyof typeof GMAIL_ACCESS_PROBLEMS | null = 'expired';
  try {
    if (tokens) return await syncMailbox(event, connection, new GmailService(tokens), lease);
  } catch (error) {
    problem = gmailAccessProblem(error);
    if (!problem) throw error;
  }
  const lastError = GMAIL_ACCESS_PROBLEMS[problem];
  await prisma.gmailConnection.updateMany({
    // Matches on the sealed tokens so a late failure can't undo a reconnect that just saved new ones.
    where: { gmailEmail: connection.gmailEmail, sealedTokens: connection.sealedTokens },
    data: { watchStatus: RECONNECT_REQUIRED, lastError },
  });
  await lease.finish({ status: 'ignored', lastError });
}

/** Mail added since the saved cursor. Google drops old cursors after a week or more, and then recent mail is listed instead. */
async function listChanges(gmail: GmailService, connection: GmailConnection, savedCursor: string): Promise<{ messageIds: string[]; historyId: string }> {
  try { return await gmail.listHistory(savedCursor); }
  catch (error) {
    if (errorStatus(error) !== 404) throw error;
    // The new cursor is read before the list, so mail arriving in between isn't skipped.
    const { historyId } = await gmail.getProfile();
    return { historyId, messageIds: await gmail.listMessageIds(recentMail(connection, 7), undefined, ['INBOX']) };
  }
}

/** Searches back to the last sync, or to when the mailbox was connected, but at least `minDays`. */
function recentMail(connection: GmailConnection, minDays: number): string {
  const daysSince = Math.ceil((Date.now() - (connection.lastSyncAt ?? connection.createdAt).getTime()) / (24 * 60 * 60 * 1000));
  return `newer_than:${Math.min(MAX_CATCH_UP_DAYS, Math.max(minDays, daysSince + 1))}d in:inbox -category:promotions`;
}

async function syncMailbox(event: GmailWebhookEvent, connection: GmailConnection, gmail: GmailService, lease: Lease): Promise<void> {
  const { gmailEmail, historyId: savedCursor } = connection;
  const topic = process.env.GMAIL_PUBSUB_TOPIC;
  const watchStatus = topic ? 'active' : 'polling';
  const watch = isRegistration(event) && topic ? await gmail.watch(topic) : undefined;
  // The saved cursor always wins over the one Google returns for a new watch. Replacing it would skip
  // everything that arrived while the mailbox was disconnected.
  const { messageIds, historyId } = savedCursor
    ? await listChanges(gmail, connection, savedCursor)
    : { messageIds: [], historyId: watch?.historyId || (await gmail.getProfile()).historyId };
  // A new mailbox starts with its recent mail. Its cursor is only saved once that is done, so a crash starts it again.
  if (!savedCursor) messageIds.push(...await gmail.listMessageIds(recentMail(connection, 2), 50, ['INBOX']));
  if (isRegistration(event) || !savedCursor) {
    // Google has accepted the sign-in, so show that now. The analysis below can take minutes.
    await prisma.gmailConnection.updateMany({
      where: { gmailEmail, sealedTokens: connection.sealedTokens },
      data: { watchStatus, lastError: null, ...(isRegistration(event) ? { watchExpiration: watch?.expiration ?? null } : {}) },
    });
  }
  await analyzeMessageIds(connection, gmail, messageIds, lease, event.attempts + 1 >= MAX_ATTEMPTS);
  await lease.finish({ status: 'completed', lastError: null }, { gmailEmail, data: { historyId, lastSyncAt: new Date(), lastError: null, watchStatus } });
}

const RETRY_MS = 5_000;
const ERROR_RETRY_MS = 60_000;
const IDLE_CHECK_MS = 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;
// A worker renews its event every 30 seconds. After 2 minutes of silence it is treated as crashed.
const LEASE_MS = 2 * 60_000;
const LEASE_RENEWAL_MS = 30_000;
const REGISTRATION_GAP_MS = 10 * 60_000;

let workerStarted = false;
let workerBusy = false;
let runAgain = false;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
let fallbackIdle = false;
let mailboxChanged = false;

const leaseCutoff = () => new Date(Date.now() - LEASE_MS);

/** Events that are waiting, plus events whose worker crashed. */
const claimable = () => ({
  attempts: { lt: MAX_ATTEMPTS },
  OR: [{ status: { in: ['pending', 'failed'] } }, { status: 'processing', updatedAt: { lt: leaseCutoff() } }],
});

/** Lets only one worker sync a mailbox at a time, including workers in other processes. */
async function claimEvent(event: GmailWebhookEvent): Promise<Lease | 'mailbox_busy' | 'gone'> {
  return prisma.$transaction(async (tx) => {
    // Locks the mailbox row until this short transaction ends, so two workers can't both pass the check below.
    await tx.gmailConnection.updateMany({ where: { gmailEmail: event.emailAddress }, data: { updatedAt: new Date() } });
    const active = await tx.gmailWebhookEvent.count({ where: { emailAddress: event.emailAddress, status: 'processing', updatedAt: { gte: leaseCutoff() } } });
    if (active) return 'mailbox_busy';
    const claimedAt = new Date();
    const claimed = await tx.gmailWebhookEvent.updateMany({ where: { id: event.id, ...claimable() }, data: { status: 'processing', attempts: { increment: 1 }, updatedAt: claimedAt } });
    return claimed.count ? new Lease(event.id, claimedAt) : 'gone';
  });
}

class LeaseLostError extends Error {
  constructor() { super('Another worker has taken over this mailbox.'); }
}

/**
 * Proves that this worker still owns its event. The event's updatedAt must be exactly what this worker last
 * wrote, so a worker that was paused or cut off can't save anything after another one has taken over.
 */
class Lease {
  private readonly eventId: string;
  private renewedAt: Date;
  private lost = false;
  private renewal: Promise<void> = Promise.resolve();
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(eventId: string, claimedAt: Date) {
    this.eventId = eventId;
    this.renewedAt = claimedAt;
    this.timer = setInterval(() => { this.renewal = this.renew(); }, LEASE_RENEWAL_MS);
    this.timer.unref?.();
  }

  private get owned() { return { id: this.eventId, status: 'processing', updatedAt: this.renewedAt }; }

  private async renew(): Promise<void> {
    const now = new Date();
    try {
      const { count } = await prisma.gmailWebhookEvent.updateMany({ where: this.owned, data: { updatedAt: now } });
      if (count) this.renewedAt = now; else this.lost = true;
    } catch { /* The database is unreachable. The next renewal tries again, and check() stops the work once the lease runs out. */ }
  }

  check(): void {
    if (this.lost || this.renewedAt <= leaseCutoff()) throw new LeaseLostError();
  }

  release(): void { clearInterval(this.timer); }

  /** Saves the result and the mailbox's progress together, or nothing if the lease was lost. */
  async finish(event: Prisma.GmailWebhookEventUpdateManyMutationInput, mailbox?: { gmailEmail: string; data: Prisma.GmailConnectionUpdateManyMutationInput }): Promise<void> {
    this.release();
    await this.renewal;
    await prisma.$transaction(async (tx) => {
      // Mailbox before event, the same order as claimEvent.
      if (mailbox) await tx.gmailConnection.updateMany({ where: { gmailEmail: mailbox.gmailEmail }, data: mailbox.data });
      const { count } = await tx.gmailWebhookEvent.updateMany({ where: this.owned, data: event });
      if (!count) throw new LeaseLostError();
    });
  }
}

/** Runs whenever events are added. It only wakes itself up again while some are still waiting. */
async function runGmailWatchCycle(): Promise<void> {
  if (workerBusy) { runAgain = true; return; }
  workerBusy = true;
  let retryIn = 0;
  try {
    const events = await prisma.gmailWebhookEvent.findMany({ where: claimable(), orderBy: { createdAt: 'asc' }, take: 10 });
    if (events.length === 10) retryIn = RETRY_MS;
    for (const event of events) {
      const lease = await claimEvent(event);
      if (lease === 'mailbox_busy') retryIn = RETRY_MS;
      if (!(lease instanceof Lease)) continue;
      try { await processEvent(event, lease); }
      catch (error) {
        retryIn = RETRY_MS;
        const message = (error instanceof Error && error.message) || 'Unable to process Gmail history.';
        console.warn('[Gmail monitor] Sync failed', { eventId: event.id, error: message });
        if (error instanceof LeaseLostError) continue;
        await lease.finish({ status: 'failed', lastError: message }, { gmailEmail: event.emailAddress, data: { lastError: message } });
        await prisma.gmailConnection.updateMany({ where: { gmailEmail: event.emailAddress, watchStatus: 'pending' }, data: { watchStatus: 'failed' } });
      } finally { lease.release(); }
    }
  } catch (error) {
    retryIn = ERROR_RETRY_MS;
    console.warn('[Gmail monitor] Event processing failed', error instanceof Error ? error.message : error);
  } finally { workerBusy = false; }
  if (runAgain) { runAgain = false; retryIn = RETRY_MS; }
  clearTimeout(retryTimer);
  if (!workerStarted || !retryIn) return;
  retryTimer = setTimeout(() => void runGmailWatchCycle(), retryIn);
  retryTimer.unref?.();
}

function scheduleFallbackSync(delay: number): void {
  if (!workerStarted) return;
  clearTimeout(fallbackTimer);
  fallbackTimer = setTimeout(() => void runFallbackSync(), delay);
  fallbackTimer.unref?.();
}

export function startGmailWatchWorker(): void {
  if (workerStarted) return;
  workerStarted = true;
  const renewalTimer = setInterval(() => { void renewExpiringWatches(); void removeOldEvents(); }, 6 * 60 * 60 * 1000);
  renewalTimer.unref?.();
  void renewExpiringWatches();
  void runFallbackSync();
  void removeOldEvents();
}

/** Keeps finished push events for 7 days, so a redelivered Pub/Sub message is still recognised as a duplicate. */
export async function removeOldEvents(now = new Date()): Promise<void> {
  try {
    const { count } = await prisma.gmailWebhookEvent.deleteMany({
      where: {
        // Only finished events. Pending, processing, paused and retryable ones are never deleted, however old.
        OR: [{ status: { in: ['completed', 'ignored'] } }, { status: 'failed', attempts: { gte: MAX_ATTEMPTS } }],
        // Finished fallback rows have no use afterwards. This also clears the old one-row-per-minute backlog.
        AND: { OR: [{ id: { startsWith: 'fallback:' } }, { updatedAt: { lt: new Date(now.getTime() - EVENT_RETENTION_MS) } }] },
      },
    });
    if (count) console.info('[Gmail monitor] Removed old events', { count });
  } catch (error) { console.warn('[Gmail monitor] Event cleanup failed', error instanceof Error ? error.message : error); }
}

export async function enqueueGmailPush(body: unknown): Promise<void> {
  const push = decodeGmailPush(body);
  const connection = await prisma.gmailConnection.findUnique({ where: { gmailEmail: push.emailAddress }, select: { id: true } });
  if (!connection) return;
  await prisma.$transaction([
    prisma.gmailWebhookEvent.upsert({ where: { id: push.eventId }, update: {}, create: { id: push.eventId, emailAddress: push.emailAddress, historyId: push.historyId } }),
    prisma.gmailConnection.update({ where: { gmailEmail: push.emailAddress }, data: { lastWebhookAt: new Date() } }),
  ]);
  void runGmailWatchCycle();
}

export async function saveGmailConnection(ownerEmail: string, tokens: GmailTokens, knownGmailEmail?: string): Promise<void> {
  const gmailEmail = (knownGmailEmail || (await new GmailService(tokens).getProfile()).emailAddress).toLowerCase();
  if (!gmailEmail) throw new Error('Gmail did not provide an email address.');
  const existing = await prisma.gmailConnection.findUnique({ where: { gmailEmail } });
  const oldTokens = openGmailTokens(existing?.sealedTokens);
  const merged: GmailTokens = { ...tokens, refreshToken: tokens.refreshToken || oldTokens?.refreshToken };
  await prisma.gmailConnection.upsert({
    where: { gmailEmail },
    update: { ownerEmail, sealedTokens: sealGmailTokens(merged), watchStatus: 'pending', lastError: null },
    create: { ownerEmail, gmailEmail, sealedTokens: sealGmailTokens(merged) },
  });
  await registerWatch(gmailEmail);
}

/** Starts monitoring a mailbox the user just connected or resumed. The work runs as an event, so it gets the same mailbox lock and retries as every other sync. */
export async function registerWatch(gmailEmail: string): Promise<void> {
  // Leave the hourly idle check and sync at the normal interval.
  mailboxChanged = true;
  if (fallbackIdle) { fallbackIdle = false; scheduleFallbackSync(fallbackIntervalMs()); }
  // Always a new row, because one that is already running may be using the old sign-in.
  await prisma.gmailWebhookEvent.create({ data: { id: `register:${gmailEmail}:${randomUUID()}`, emailAddress: gmailEmail, historyId: '0' } });
  void runGmailWatchCycle();
}

/** Renews a watch or finishes setting up a mailbox, unless another process did it in the last few minutes. */
async function queueRegistration(gmailEmail: string): Promise<void> {
  const id = `register:${gmailEmail}`;
  const reset = await prisma.gmailWebhookEvent.updateMany({
    where: { id, OR: [
      { status: { notIn: ['processing', 'completed'] } },
      { status: 'processing', updatedAt: { lt: leaseCutoff() } },
      { status: 'completed', updatedAt: { lt: new Date(Date.now() - REGISTRATION_GAP_MS) } },
    ] },
    data: { status: 'pending', attempts: 0, lastError: null },
  });
  if (!reset.count) await prisma.gmailWebhookEvent.createMany({ data: { id, emailAddress: gmailEmail, historyId: '0' }, skipDuplicates: true });
}

async function queueRenewals(): Promise<void> {
  // Without Pub/Sub there is nothing to renew. The fallback sync does all the work.
  if (!process.env.GMAIL_PUBSUB_TOPIC) return;
  const renewBefore = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const connections = await prisma.gmailConnection.findMany({
    where: {
      owner: { monitoringPaused: false },
      watchStatus: { not: RECONNECT_REQUIRED },
      OR: [{ watchExpiration: null }, { watchExpiration: { lt: renewBefore } }],
    },
  });
  for (const connection of connections) await queueRegistration(connection.gmailEmail);
  if (connections.length) void runGmailWatchCycle();
}

async function renewExpiringWatches(): Promise<void> {
  try { await queueRenewals(); }
  catch (error) { console.warn('[Gmail watch] Renewal failed', error instanceof Error ? error.message : error); }
}

async function runFallbackSync(): Promise<void> {
  mailboxChanged = false;
  let idle = false;
  let delay = fallbackIntervalMs();
  try {
    const { mailboxes, syncing } = await queueStaleMailboxes();
    idle = !mailboxes;
    // Look again once the lease could have run out, in case the worker holding it crashed.
    if (syncing) delay = Math.min(delay, LEASE_MS);
  }
  catch (error) { console.warn('[Gmail monitor] Fallback sync failed', error instanceof Error ? error.message : error); }
  fallbackIdle = idle && !mailboxChanged;
  scheduleFallbackSync(fallbackIdle ? IDLE_CHECK_MS : delay);
  // Also picks up events left behind by a restart.
  void runGmailWatchCycle();
}

/** Returns how many mailboxes can be synced at all, and how many are being synced right now. */
async function queueStaleMailboxes(): Promise<{ mailboxes: number; syncing: number }> {
  let syncing = 0;
  const staleBefore = new Date(Date.now() - Math.max(30_000, Math.floor(fallbackIntervalMs() * 0.8)));
  const connections = await prisma.gmailConnection.findMany({
    where: { owner: { monitoringPaused: false }, watchStatus: { not: RECONNECT_REQUIRED } },
    select: { gmailEmail: true, historyId: true, lastSyncAt: true },
  });
  for (const connection of connections) {
    if (connection.lastSyncAt && connection.lastSyncAt >= staleBefore) continue;
    // Without a cursor, setup never finished.
    if (!connection.historyId) { await queueRegistration(connection.gmailEmail); continue; }
    // One reusable row per mailbox. The cursor on the connection is what tracks progress.
    const id = `fallback:${connection.gmailEmail}`;
    // A row that another worker is syncing is left alone. Resetting it would let a second worker take it.
    const reset = await prisma.gmailWebhookEvent.updateMany({
      where: { id, OR: [{ status: { not: 'processing' } }, { updatedAt: { lt: leaseCutoff() } }] },
      data: { status: 'pending', attempts: 0, historyId: connection.historyId, lastError: null },
    });
    if (reset.count) continue;
    const created = await prisma.gmailWebhookEvent.createMany({ data: { id, emailAddress: connection.gmailEmail, historyId: connection.historyId }, skipDuplicates: true });
    if (!created.count) syncing += 1;
  }
  return { mailboxes: connections.length, syncing };
}

export function serializeCandidate(record: {
  id: string; emailId: string; subject: string; sender: string; receivedAt: Date; tag: string;
  serviceName: string; amount: string | null; billingFrequency: string | null; renewalOrEndDate: Date | null;
  summary: string; evidence: unknown; merchantInference: string | null; renewalEstimate: unknown;
}) {
  return {
    candidateId: record.id, emailId: record.emailId, subject: record.subject, from: record.sender,
    date: record.receivedAt.toUTCString(), timestamp: record.receivedAt.getTime(),
    tag: record.tag === 'trial' || record.tag === 'cancellation' ? record.tag : 'subscription', serviceName: record.serviceName,
    amount: record.amount || undefined, billingFrequency: record.billingFrequency || undefined,
    renewalOrEndDate: record.renewalOrEndDate?.toISOString().slice(0, 10), summary: record.summary,
    evidence: record.evidence || undefined, merchantInference: record.merchantInference || undefined,
    renewalEstimate: record.renewalEstimate || undefined,
  };
}
