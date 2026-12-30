import type { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../db.ts';
import type { JWTPayload } from '../auth/session.ts';
import type { SubscriptionResult } from '../extraction/types.ts';
import { findSavedMatch } from './merchant.ts';
import { nextRenewalKey } from '../reminders/reminder-utils.ts';

const frequencies = ['weekly', 'monthly', 'quarterly', 'annually'] as const;
export type SavedSubscription = {
  id: string; serviceName: string; billingFrequency?: string; renewalOrEndDate?: string; amount?: string;
  tag: 'subscription' | 'trial'; source: 'manual' | 'gmail'; sourceId: string; reminderEnabled: boolean; createdAt: string;
};
export class SubscriptionValidationError extends Error {}

function validateSubscriptionDetails(input: unknown) {
  const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const serviceName = typeof value.serviceName === 'string' ? value.serviceName.trim() : '';
  if (!serviceName || serviceName.length > 160) throw new SubscriptionValidationError('Enter a merchant name (up to 160 characters).');
  if (!frequencies.includes(value.billingFrequency as typeof frequencies[number])) throw new SubscriptionValidationError('Choose a billing frequency.');
  const date = typeof value.renewalOrEndDate === 'string' ? value.renewalOrEndDate : '';
  const parsed = new Date(date + 'T00:00:00.000Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new SubscriptionValidationError('Enter a valid renewal date.');
  const amount = typeof value.amount === 'string' ? value.amount.trim() : '';
  if (amount.length > 80) throw new SubscriptionValidationError('Keep the cost under 80 characters.');
  return { serviceName, billingFrequency: value.billingFrequency as string, renewalOrEndDate: parsed, amount: amount || undefined };
}

export function validateManualSubscription(input: unknown) {
  const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const details = validateSubscriptionDetails(input);
  const requestId = typeof value.requestId === 'string' ? value.requestId : '';
  if (!/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) throw new SubscriptionValidationError('Please reopen the form and try again.');
  return { ...details, requestId };
}

type DbClient = Pick<PrismaClient, '$transaction' | 'subscription'>;
const userRecord = (user: JWTPayload) => ({
  where: { email: user.email }, update: { name: user.name, avatar: user.avatar },
  create: { email: user.email, name: user.name, avatar: user.avatar, provider: user.provider, providerId: user.id },
});
type StoredSubscription = { id: string; serviceName: string; billingFrequency: string | null; renewalOrEndDate: Date | null; amount: string | null; tag: string; source: string; sourceId: string; reminderEnabled: boolean; createdAt: Date; user: { timeZone: string } };
const withTimeZone = { user: { select: { timeZone: true } } } as const;
const serialize = (record: StoredSubscription, now = new Date()): SavedSubscription => ({
  id: record.id, serviceName: record.serviceName, billingFrequency: record.billingFrequency || undefined,
  renewalOrEndDate: nextRenewalKey(record, record.user.timeZone, now) ?? undefined, amount: record.amount || undefined,
  tag: record.tag === 'trial' ? 'trial' : 'subscription', source: record.source === 'manual' ? 'manual' : 'gmail',
  sourceId: record.sourceId, reminderEnabled: record.reminderEnabled, createdAt: record.createdAt.toISOString(),
});

/** Saving the upcoming date unchanged keeps the stored one, so a plan billed on the 31st isn't moved to the 28th by an edit in February. */
const keepStoredDate = (record: StoredSubscription, date: Date | undefined, frequency: string | undefined) =>
  date && frequency === record.billingFrequency && nextRenewalKey(record, record.user.timeZone, new Date()) === date.toISOString().slice(0, 10) ? undefined : date;

/** `saveAs` is the id of the saved subscription to update, or 'new' to keep both. Without it, the same merchant is updated. */
export type ConfirmedFinding = SubscriptionResult & { saveAs?: string };

export function createSubscriptionStore(client: DbClient = prisma) {
  return {
    async list(user: JWTPayload, now = new Date()) {
      const records = await client.subscription.findMany({
        where: { userEmail: user.email },
        include: withTimeZone,
        orderBy: [{ renewalOrEndDate: 'asc' }, { createdAt: 'asc' }],
      });
      return records.map((record) => serialize(record, now)).sort((left, right) =>
        (left.renewalOrEndDate || '9999-12-31').localeCompare(right.renewalOrEndDate || '9999-12-31') ||
        left.createdAt.localeCompare(right.createdAt));
    },
    async addManual(user: JWTPayload, input: unknown) {
      const details = validateManualSubscription(input);
      const record = await client.$transaction(async (tx: Prisma.TransactionClient) => {
        await tx.user.upsert(userRecord(user));
        return tx.subscription.upsert({
          where: { userEmail_source_sourceId: { userEmail: user.email, source: 'manual', sourceId: details.requestId } }, update: {}, include: withTimeZone,
          create: { userEmail: user.email, source: 'manual', sourceId: details.requestId, serviceName: details.serviceName,
            billingFrequency: details.billingFrequency, renewalOrEndDate: details.renewalOrEndDate, amount: details.amount },
        });
      });
      return serialize(record);
    },
    async addExtracted(user: JWTPayload, results: ConfirmedFinding[]) {
      const savedIds = new Set<string>();
      await client.$transaction(async (tx: Prisma.TransactionClient) => {
        await tx.user.upsert(userRecord(user));
        const saved = await tx.subscription.findMany({ where: { userEmail: user.email }, include: withTimeZone, orderBy: { createdAt: 'asc' } });
        // Oldest first, so the newest email decides the final details when several are about the same subscription.
        for (const result of [...results].sort((left, right) => left.timestamp - right.timestamp)) {
          const renewal = result.renewalOrEndDate ? new Date(result.renewalOrEndDate + 'T00:00:00.000Z') : undefined;
          const match = findSavedMatch(saved, result);
          const existing = match?.source === 'gmail' && match.sourceId === result.emailId ? match
            : result.saveAs === 'new' ? undefined
              : saved.find((item) => item.id === result.saveAs) ?? match;
          let record: typeof saved[number];
          if (existing) {
            // The name and reminder choice are the user's. Details the email doesn't mention are kept.
            record = await tx.subscription.update({
              where: { id: existing.id },
              data: {
                billingFrequency: result.billingFrequency, amount: result.amount, tag: result.tag,
                renewalOrEndDate: keepStoredDate(existing, renewal, result.billingFrequency),
                ...(existing.source === 'gmail' ? { sourceId: result.emailId } : {}),
              },
              include: withTimeZone,
            });
            saved[saved.indexOf(existing)] = record;
          } else {
            record = await tx.subscription.create({
              data: { userEmail: user.email, source: 'gmail', sourceId: result.emailId, serviceName: result.serviceName,
                billingFrequency: result.billingFrequency, renewalOrEndDate: renewal, amount: result.amount, tag: result.tag },
              include: withTimeZone,
            });
            saved.push(record);
          }
          savedIds.add(record.id);
        }
      });
      return { subscriptions: await this.list(user), savedIds: [...savedIds] };
    },
    async setReminder(user: JWTPayload, id: string, enabled: boolean) {
      const changed = await client.subscription.updateMany({ where: { id, userEmail: user.email }, data: { reminderEnabled: enabled } });
      if (!changed.count) return null;
      const record = await client.subscription.findFirst({ where: { id, userEmail: user.email }, include: withTimeZone });
      return record ? serialize(record) : null;
    },
    async update(user: JWTPayload, id: string, input: unknown) {
      const details = validateSubscriptionDetails(input);
      const current = await client.subscription.findFirst({ where: { id, userEmail: user.email }, include: withTimeZone });
      if (!current) return null;
      const changed = await client.subscription.updateMany({
        where: { id, userEmail: user.email },
        data: {
          serviceName: details.serviceName,
          billingFrequency: details.billingFrequency,
          renewalOrEndDate: keepStoredDate(current, details.renewalOrEndDate, details.billingFrequency),
          amount: details.amount ?? null,
        },
      });
      if (!changed.count) return null;
      const record = await client.subscription.findFirst({ where: { id, userEmail: user.email }, include: withTimeZone });
      return record ? serialize(record) : null;
    },
    async remove(user: JWTPayload, id: string) {
      const deleted = await client.subscription.deleteMany({ where: { id, userEmail: user.email } });
      return deleted.count > 0;
    },
  };
}

export const subscriptionStore = createSubscriptionStore();
