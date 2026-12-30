import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import prisma, { closeSubscriptionDatabaseForTests } from '../db.ts';
import { storeAnalysis } from '../gmail/gmail-watch.ts';
import { remindAboutSaved, runReminderCycle } from './reminder-scheduler.ts';
import type { SubscriptionResult } from '../extraction/types.ts';

// A cycle covers every user in the database, so this only runs against one on this computer. WhatsApp is always faked.
let host = '';
try { host = new URL(process.env.DATABASE_URL ?? '').hostname; } catch { /* Not set. */ }
const options = { skip: ['localhost', '127.0.0.1', '[::1]'].includes(host) ? false : 'needs a local DATABASE_URL' };
after(() => closeSubscriptionDatabaseForTests());

async function withUser(run: (email: string, add: (date: string, changes?: object) => Promise<string>, messages: string[]) => Promise<void>) {
  const suffix = randomUUID();
  const email = `subtrack-delivery-${suffix}@example.invalid`;
  const original = { fetch: globalThis.fetch, token: process.env.WHATSAPP_ACCESS_TOKEN, phone: process.env.WHATSAPP_PHONE_NUMBER_ID, template: process.env.WHATSAPP_REMINDER_TEMPLATE_NAME };
  const messages: string[] = [];
  process.env.WHATSAPP_ACCESS_TOKEN = 'fixture';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '1';
  delete process.env.WHATSAPP_REMINDER_TEMPLATE_NAME;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)).text?.body ?? '';
    if (body.includes(suffix)) messages.push(body.match(/renews (.+?) \(/)[1]);
    return Response.json({ messages: [{ id: 'fixture' }] });
  };
  try {
    await prisma.user.create({ data: { email, name: 'Delivery test', providerId: suffix, whatsappNumber: '10000000000', reminderLeadDays: 3, timeZone: 'Asia/Karachi' } });
    const add = async (date: string, changes: object = {}) => (await prisma.subscription.create({
      data: { userEmail: email, source: 'manual', sourceId: randomUUID(), serviceName: 'Plan ' + suffix, billingFrequency: 'monthly', renewalOrEndDate: new Date(date + 'T00:00:00Z'), ...changes },
    })).id;
    await run(email, add, messages);
  } finally {
    globalThis.fetch = original.fetch;
    for (const [name, value] of [['WHATSAPP_ACCESS_TOKEN', original.token], ['WHATSAPP_PHONE_NUMBER_ID', original.phone], ['WHATSAPP_REMINDER_TEMPLATE_NAME', original.template]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    await prisma.user.deleteMany({ where: { email } });
  }
}
// Karachi is UTC+5.
const karachi = (day: string, time: string) => new Date(`${day}T${time}:00+05:00`);

test('one renewal gets one reminder a day, in the daytime', options, () => withUser(async (_email, add, messages) => {
  await add('2099-06-10');
  for (const [day, time, expected] of [
    ['2099-06-06', '12:00', 0], ['2099-06-07', '00:01', 0], ['2099-06-07', '08:59', 0], ['2099-06-07', '09:00', 1], ['2099-06-07', '15:00', 1],
    ['2099-06-08', '03:00', 1], ['2099-06-08', '17:59', 2], ['2099-06-08', '23:30', 2], ['2099-06-09', '09:00', 3], ['2099-06-10', '09:00', 3],
  ] as const) {
    await runReminderCycle(karachi(day, time));
    assert.equal(messages.length, expected, `${day} ${time}`);
  }
  assert.deepEqual(messages, ['in 3 days', 'in 2 days', 'tomorrow']);
}));

test('a subscription saved inside its reminder window is announced at once, at any hour, and only once', options, () => withUser(async (_email, add, messages) => {
  // remindAboutSaved uses the real clock, so the dates are relative to today in Karachi.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
  const inDays = (days: number) => new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
  await remindAboutSaved([await add(inDays(4))]);
  assert.deepEqual(messages, []);
  const saved = [];
  for (const days of [3, 2, 1, 0]) saved.push(await add(inDays(days)));
  await remindAboutSaved(saved);
  await remindAboutSaved(saved);
  await runReminderCycle();
  assert.deepEqual(messages.sort(), ['in 2 days', 'in 3 days', 'today', 'tomorrow']);
}));

test('a reminder for the next cycle follows the original billing day', options, () => withUser(async (_email, add, messages) => {
  await add('2098-12-31');
  await runReminderCycle(karachi('2099-02-27', '10:00'));
  assert.deepEqual(messages, ['tomorrow']);
  await runReminderCycle(karachi('2099-03-27', '10:00'));
  assert.deepEqual(messages, ['tomorrow']);
  await runReminderCycle(karachi('2099-03-28', '10:00'));
  assert.deepEqual(messages, ['tomorrow', 'in 3 days']);
}));

test('a cancellation email asks about a saved subscription and removes nothing itself', options, () => withUser(async (email, add) => {
  await add('2099-06-10', { serviceName: 'Netflix' });
  const cancellation = (emailId: string, serviceName: string, timestamp = Date.now() + 60_000): SubscriptionResult => ({
    emailId, subject: 'Cancelled', from: '', date: '', timestamp, isQualified: true, tag: 'cancellation', serviceName, summary: '',
  });
  const waiting = () => prisma.reviewCandidate.findMany({ where: { userEmail: email, status: 'pending' }, select: { emailId: true, tag: true } });
  await storeAnalysis(email, cancellation('other', 'Spotify'));
  await storeAnalysis(email, cancellation('before-saving', 'Netflix', Date.now() - 86_400_000));
  assert.deepEqual(await waiting(), []);
  await storeAnalysis(email, cancellation('real', 'Netflix Premium'));
  assert.deepEqual(await waiting(), [{ emailId: 'real', tag: 'cancellation' }]);
  assert.equal(await prisma.subscription.count({ where: { userEmail: email } }), 1);
  // An answered question isn't asked again.
  await prisma.reviewCandidate.updateMany({ where: { userEmail: email }, data: { status: 'dismissed' } });
  await storeAnalysis(email, cancellation('real', 'Netflix Premium'));
  assert.deepEqual(await waiting(), []);
}));
