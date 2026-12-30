import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import prisma, { closeSubscriptionDatabaseForTests } from '../db.ts';
import { createSubscriptionStore, validateManualSubscription } from './subscription-store.ts';
import type { ConfirmedFinding } from './subscription-store.ts';
import type { JWTPayload } from '../auth/session.ts';

// Writes to the database, so that part only runs against one on this computer.
let host = '';
try { host = new URL(process.env.DATABASE_URL ?? '').hostname; } catch { /* Not set. */ }
const options = { skip: ['localhost', '127.0.0.1', '[::1]'].includes(host) ? false : 'needs a local DATABASE_URL' };

const input = { serviceName: '  Fixture merchant  ', billingFrequency: 'monthly', renewalOrEndDate: '2026-10-03', requestId: 'unit-test-request-001' };

test('manual form requires merchant, supported frequency and a real date, but not cost', () => {
  assert.equal(validateManualSubscription(input).serviceName, 'Fixture merchant');
  assert.equal(validateManualSubscription(input).amount, undefined);
  for (const invalid of [null, { ...input, serviceName: ' ' }, { ...input, billingFrequency: '' }, { ...input, billingFrequency: 'other' },
    { ...input, renewalOrEndDate: '' }, { ...input, renewalOrEndDate: '2026-02-30' }, { ...input, requestId: '../../escape' }]) assert.throws(() => validateManualSubscription(invalid));
});

test('database subscriptions persist, isolate users, deduplicate, and cascade with their user', options, async () => {
  const suffix = randomUUID();
  const user = { id: 'provider-' + suffix, email: `subtrack-test-${suffix}@example.invalid`, name: 'Test user', provider: 'google' } as JWTPayload;
  const other = { ...user, id: 'provider-other-' + suffix, email: `subtrack-other-${suffix}@example.invalid` };
  const store = createSubscriptionStore();
  try {
    const first = await store.addManual(user, { ...input, requestId: 'request-' + suffix });
    const duplicate = await store.addManual(user, { ...input, requestId: 'request-' + suffix });
    assert.equal(first.id, duplicate.id);
    assert.equal(first.reminderEnabled, true);
    assert.equal((await store.list(user)).length, 1);
    assert.equal((await store.list(other)).length, 0);
    assert.equal(await store.setReminder(other, first.id, true), null);
    assert.equal((await store.setReminder(user, first.id, true))?.reminderEnabled, true);
    const editInput = { serviceName: 'Updated merchant', billingFrequency: 'annually', renewalOrEndDate: '2027-01-15', amount: '' };
    assert.equal(await store.update(other, first.id, editInput), null);
    const updated = await store.update(user, first.id, editInput);
    assert.equal(updated?.serviceName, 'Updated merchant');
    assert.equal(updated?.billingFrequency, 'annually');
    assert.equal(updated?.renewalOrEndDate, '2027-01-15');
    assert.equal(updated?.amount, undefined);
    const rolling = await store.addManual(user, {
      ...input,
      renewalOrEndDate: '2026-06-27',
      requestId: 'rolling-' + suffix,
    });
    const rolled = await store.list(user, new Date('2026-09-05T12:00:00.000Z'));
    assert.equal(rolled.find((item) => item.id === rolling.id)?.renewalOrEndDate, '2026-09-27');
    // The date the user entered stays stored. The upcoming one is worked out from it.
    assert.equal((await prisma.subscription.findUnique({ where: { id: rolling.id } }))?.renewalOrEndDate?.toISOString().slice(0, 10), '2026-06-27');
    const relation = await prisma.subscription.findUnique({ where: { id: first.id }, include: { user: true } });
    assert.equal(relation?.user.email, user.email);
    assert.equal(await store.remove(other, first.id), false);
    assert.equal(await store.remove(user, first.id), true);
    assert.equal(await prisma.subscription.count({ where: { id: first.id } }), 0);
    await prisma.user.delete({ where: { email: user.email } });
    assert.equal(await prisma.subscription.count({ where: { id: first.id } }), 0);
  } finally {
    await prisma.user.deleteMany({ where: { email: { in: [user.email, other.email] } } });
  }
});

after(() => closeSubscriptionDatabaseForTests());

const finding = (emailId: string, changes: Partial<ConfirmedFinding> = {}): ConfirmedFinding => ({
  emailId, subject: '', from: '', date: '', timestamp: Date.parse('2026-11-01'), isQualified: true, tag: 'subscription',
  serviceName: 'Netflix', amount: '$10', billingFrequency: 'monthly', renewalOrEndDate: '2099-01-05', summary: '', ...changes,
});

async function withUser(run: (user: JWTPayload) => Promise<void>) {
  const suffix = randomUUID();
  const user = { id: suffix, email: `subtrack-test-${suffix}@example.invalid`, name: 'Test user', provider: 'google' } as JWTPayload;
  try { await run(user); } finally { await prisma.user.deleteMany({ where: { email: user.email } }); }
}

test('a new receipt updates the saved subscription instead of adding a second one', options, () => withUser(async (user) => {
  const store = createSubscriptionStore();
  const manual = await store.addManual(user, { ...input, serviceName: 'Netflix', amount: '$8', requestId: randomUUID() });
  await store.setReminder(user, manual.id, false);
  let result = await store.addExtracted(user, [finding('dec', { serviceName: 'Netflix Premium', amount: '$12', timestamp: 2 }), finding('nov', { timestamp: 1 })]);
  assert.equal(result.subscriptions.length, 1);
  assert.deepEqual(result.savedIds, [manual.id]);
  assert.deepEqual({ ...result.subscriptions[0], createdAt: '' }, {
    id: manual.id, serviceName: 'Netflix', amount: '$12', billingFrequency: 'monthly', renewalOrEndDate: '2099-01-05', tag: 'subscription',
    source: 'manual', sourceId: manual.sourceId, reminderEnabled: false, createdAt: '',
  });
  // A cost the email doesn't mention is kept, and other merchants aren't affected.
  result = await store.addExtracted(user, [finding('jan', { amount: undefined }), finding('spotify', { serviceName: 'Spotify' })]);
  assert.deepEqual(result.subscriptions.map((item) => [item.serviceName, item.amount]).sort(), [['Netflix', '$12'], ['Spotify', '$10']]);
}));

test('the user can keep a second subscription from the same merchant, and repeating a confirmation adds nothing', options, () => withUser(async (user) => {
  const store = createSubscriptionStore();
  const first = await store.addExtracted(user, [finding('one')]);
  await store.addExtracted(user, [finding('two', { saveAs: 'new', amount: '$20' })]);
  const repeated = await store.addExtracted(user, [finding('two', { saveAs: 'new', amount: '$20' })]);
  assert.deepEqual(repeated.subscriptions.map((item) => item.amount).sort(), ['$10', '$20']);
  // Someone else's subscription can't be chosen as the one to update.
  await withUser(async (stranger) => {
    const theirs = await store.addExtracted(stranger, [finding('three', { saveAs: first.savedIds[0] })]);
    assert.equal(theirs.subscriptions.length, 1);
    assert.notEqual(theirs.savedIds[0], first.savedIds[0]);
  });
}));

test('editing the name of a plan billed on the 31st keeps its billing day', options, () => withUser(async (user) => {
  const store = createSubscriptionStore();
  const added = await store.addManual(user, { ...input, renewalOrEndDate: '2026-01-31', requestId: randomUUID() });
  const [shown] = await store.list(user);
  const stored = async () => (await prisma.subscription.findUnique({ where: { id: added.id } }))?.renewalOrEndDate?.toISOString().slice(0, 10);
  await store.update(user, added.id, { serviceName: 'Renamed', billingFrequency: 'monthly', renewalOrEndDate: shown.renewalOrEndDate, amount: '' });
  assert.equal(await stored(), '2026-01-31');
  await store.update(user, added.id, { serviceName: 'Renamed', billingFrequency: 'monthly', renewalOrEndDate: '2099-03-15', amount: '' });
  assert.equal(await stored(), '2099-03-15');
}));
