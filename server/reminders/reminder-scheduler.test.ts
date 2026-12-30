import test from 'node:test';
import assert from 'node:assert/strict';
import { addBillingCycle, buildRenewalMessage, dateKeyInTimeZone, daysBetweenCalendarDates, dueReminder, isReminderTime, isTimeZone, nextReminderTime, rollRenewalForward } from './reminder-utils.ts';
import { normalizeWhatsAppNumber, sendWhatsAppReminder, sendWhatsAppTemplate, WhatsAppDeliveryError, WhatsAppUncertainError } from './whatsapp-service.ts';

test('daily reminder windows use calendar days', () => {
  assert.equal(daysBetweenCalendarDates('2026-09-20', '2026-09-27'), 7);
  assert.equal(daysBetweenCalendarDates('2026-09-24', '2026-09-27'), 3);
  assert.equal(daysBetweenCalendarDates('2026-09-26', '2026-09-27'), 1);
});

test('monthly projection clamps to the last valid day', () => {
  assert.equal(addBillingCycle('2026-01-31', 'monthly'), '2026-02-28');
  assert.equal(addBillingCycle('2028-01-31', 'monthly'), '2028-02-29');
  assert.equal(addBillingCycle('2026-09-05', 'annually'), '2027-09-05');
});

test('past recurring renewals roll to the current or next cycle', () => {
  assert.equal(rollRenewalForward('2026-06-27', 'monthly', '2026-09-05'), '2026-09-27');
  assert.equal(rollRenewalForward('2026-09-05', 'monthly', '2026-09-05'), '2026-09-05');
  assert.equal(rollRenewalForward('2026-09-05', 'monthly', '2026-09-06'), '2026-10-05');
});

test('a plan billed on the 31st goes back to the 31st after a short month', () => {
  assert.equal(rollRenewalForward('2026-01-31', 'monthly', '2026-02-10'), '2026-02-28');
  assert.equal(rollRenewalForward('2026-01-31', 'monthly', '2026-03-01'), '2026-03-31');
  assert.equal(rollRenewalForward('2026-01-31', 'monthly', '2026-04-01'), '2026-04-30');
  assert.equal(rollRenewalForward('2024-02-29', 'annually', '2027-03-01'), '2028-02-29');
  assert.equal(rollRenewalForward('2015-01-05', 'weekly', '2026-09-05'), '2026-09-07');
});

test('messages include merchant, date, countdown and optional amount', () => {
  assert.equal(buildRenewalMessage('Figma', '2026-09-27', 3, '$15'), 'SubTrack reminder: Figma renews in 3 days (2026-09-27) for $15. Review or update it in SubTrack.');
});

test('WhatsApp numbers are normalized and validated', () => {
  assert.equal(normalizeWhatsAppNumber('+92 (300) 123-4567'), '923001234567');
  assert.throws(() => normalizeWhatsAppNumber('123'));
});

test('connection confirmations use a WhatsApp template directly', async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const originalPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  let payload: Record<string, unknown> | undefined;
  process.env.WHATSAPP_ACCESS_TOKEN = 'test-token';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '123456';
  globalThis.fetch = async (_input, init) => {
    payload = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ messages: [{ id: 'accepted-id' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    assert.equal(await sendWhatsAppTemplate('+92 300 1234567'), 'accepted-id');
    assert.equal(payload?.type, 'template');
    assert.deepEqual(payload?.template, { name: 'hello_world', language: { code: 'en_US' } });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN; else process.env.WHATSAPP_ACCESS_TOKEN = originalToken;
    if (originalPhoneId === undefined) delete process.env.WHATSAPP_PHONE_NUMBER_ID; else process.env.WHATSAPP_PHONE_NUMBER_ID = originalPhoneId;
  }
});

test('reminders use the approved template once it is configured', async () => {
  const names = ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_REMINDER_TEMPLATE_NAME', 'WHATSAPP_REMINDER_TEMPLATE_LANGUAGE'];
  const originalFetch = globalThis.fetch;
  const originalValues = names.map((name) => process.env[name]);
  const payloads: any[] = [];
  names.forEach((name) => { delete process.env[name]; });
  process.env.WHATSAPP_ACCESS_TOKEN = 'token';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '1';
  globalThis.fetch = async (_url, init) => { payloads.push(JSON.parse(String(init?.body))); return Response.json({ messages: [{ id: 'wamid' }] }); };
  try {
    const user = { whatsappNumber: '10000000000', reminderLeadDays: 3, timeZone: 'UTC' };
    const subscription = { id: 's1', serviceName: 'Net\n flix', amount: '$10', renewalOrEndDate: new Date('2026-12-12T00:00:00Z'), reminderEnabled: true };
    const due = dueReminder(subscription, user, new Date('2026-12-11T10:00:00Z'))!;
    await sendWhatsAppReminder(user.whatsappNumber, due.message, due.templateParameters);
    process.env.WHATSAPP_REMINDER_TEMPLATE_NAME = 'renewal_reminder';
    await sendWhatsAppReminder(user.whatsappNumber, due.message, due.templateParameters);
  } finally {
    globalThis.fetch = originalFetch;
    names.forEach((name, index) => { if (originalValues[index] === undefined) delete process.env[name]; else process.env[name] = originalValues[index]; });
  }
  assert.equal(payloads[0].type, 'text');
  assert.equal(payloads[1].type, 'template');
  assert.deepEqual(payloads[1].template, {
    name: 'renewal_reminder', language: { code: 'en_US' },
    components: [{ type: 'body', parameters: [{ type: 'text', text: 'Net flix ($10)' }, { type: 'text', text: 'tomorrow' }, { type: 'text', text: '2026-12-12' }] }],
  });
});

test('only a WhatsApp failure with a known outcome counts as not sent', async () => {
  const original = { fetch: globalThis.fetch, token: process.env.WHATSAPP_ACCESS_TOKEN, phone: process.env.WHATSAPP_PHONE_NUMBER_ID };
  process.env.WHATSAPP_ACCESS_TOKEN = 'test-token';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '123456';
  const outcome = async (fetchResult: () => Promise<Response>) => {
    globalThis.fetch = fetchResult;
    return sendWhatsAppTemplate('+92 300 1234567').then(() => 'sent', (error) => error);
  };
  const networkError = (cause: object) => async () => { throw Object.assign(new TypeError('fetch failed'), { cause }); };
  try {
    for (const failure of [
      networkError({ code: 'ECONNREFUSED', syscall: 'connect' }),
      networkError({ code: 'ENOTFOUND', syscall: 'getaddrinfo' }),
      networkError({ code: 'UND_ERR_CONNECT_TIMEOUT' }),
      networkError({ code: 'ETIMEDOUT', errors: [{ code: 'ETIMEDOUT', syscall: 'connect' }] }),
      async () => new Response(JSON.stringify({ error: { code: 131016, message: 'Service unavailable' } }), { status: 503 }),
      async () => new Response('{}', { status: 400 }),
    ]) assert.ok(await outcome(failure) instanceof WhatsAppDeliveryError);
    for (const failure of [
      async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); },
      networkError({ code: 'ECONNRESET', syscall: 'read' }),
      networkError({ code: 'UND_ERR_SOCKET' }),
      async () => new Response('<html>Bad gateway</html>', { status: 502 }),
    ]) assert.ok(await outcome(failure) instanceof WhatsAppUncertainError);
    assert.equal(await outcome(async () => new Response('not json', { status: 200 })), 'sent');
  } finally {
    globalThis.fetch = original.fetch;
    if (original.token === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN; else process.env.WHATSAPP_ACCESS_TOKEN = original.token;
    if (original.phone === undefined) delete process.env.WHATSAPP_PHONE_NUMBER_ID; else process.env.WHATSAPP_PHONE_NUMBER_ID = original.phone;
  }
});

test('a reminder stays the same when only the name or cost is edited, and changes with its date', () => {
  const now = new Date('2026-12-11T10:00:00Z');
  const user = { whatsappNumber: '10000000000', reminderLeadDays: 3, timeZone: 'Asia/Karachi' };
  const subscription = { id: 's1', serviceName: 'Netflix', amount: '$10', renewalOrEndDate: new Date('2026-12-13T00:00:00Z'), reminderEnabled: true };
  const original = dueReminder(subscription, user, now);
  const renamed = dueReminder({ ...subscription, serviceName: 'Netflix HD', amount: '$15' }, user, now);
  assert.equal(original?.deliveryKey, 'renewal:s1:2026-12-13:2');
  assert.equal(original?.isLast, false);
  assert.equal(renamed?.deliveryKey, original?.deliveryKey);
  assert.match(renamed?.message ?? '', /Netflix HD renews in 2 days .* for \$15/);
  assert.equal(dueReminder({ ...subscription, renewalOrEndDate: new Date('2026-12-12T00:00:00Z') }, user, now)?.isLast, true);
  for (const date of ['2026-12-10', '2026-12-15']) assert.equal(dueReminder({ ...subscription, renewalOrEndDate: new Date(date + 'T00:00:00Z') }, user, now), null);
  assert.equal(dueReminder({ ...subscription, reminderEnabled: false }, user, now), null);
  assert.equal(dueReminder(subscription, { ...user, reminderLeadDays: 1 }, now), null);
  assert.equal(dueReminder(subscription, { ...user, whatsappNumber: null }, now), null);
});

test('a renewal due today gets a reminder only as a fallback', () => {
  const user = { whatsappNumber: '10000000000', reminderLeadDays: 1, timeZone: 'Asia/Karachi' };
  const subscription = { id: 's1', serviceName: 'Netflix', amount: null, renewalOrEndDate: new Date('2026-12-11T00:00:00Z'), reminderEnabled: true };
  const today = dueReminder(subscription, user, new Date('2026-12-11T18:59:00Z'));
  assert.equal(today?.deliveryKey, 'renewal:s1:2026-12-11:0');
  assert.match(today?.message ?? '', /Netflix renews today \(2026-12-11\)/);
  assert.equal(today?.onlyIfNoneSent, true);
  assert.equal(today?.isLast, true);
  assert.equal(dueReminder(subscription, user, new Date('2026-12-10T18:59:00Z'))?.onlyIfNoneSent, false);
  assert.equal(dueReminder(subscription, user, new Date('2026-12-11T19:00:00Z')), null);
});

test('daily reminders go out from 9 AM in the user time zone, and never in the evening or at night', () => {
  assert.equal(nextReminderTime(new Date('2026-12-11T01:07:00Z'), 'Asia/Karachi').toISOString(), '2026-12-11T04:00:00.000Z');
  assert.equal(nextReminderTime(new Date('2026-12-11T04:00:00Z'), 'Asia/Karachi').toISOString(), '2026-12-12T04:00:00.000Z');
  // The clocks go forward during this night in New York.
  assert.equal(nextReminderTime(new Date('2026-03-08T05:00:00Z'), 'America/New_York').toISOString(), '2026-03-08T13:00:00.000Z');
  for (const [time, expected] of [['03:59', false], ['04:00', true], ['12:59', true], ['13:00', false], ['19:00', false]] as const)
    assert.equal(isReminderTime(new Date(`2026-12-11T${time}:00Z`), 'Asia/Karachi'), expected, time);
  const now = new Date('2026-12-11T10:07:00Z');
  for (const zone of Intl.supportedValuesOf('timeZone')) {
    const next = nextReminderTime(now, zone);
    assert.ok(next > now && next.getTime() - now.getTime() <= 25 * 3_600_000, zone);
    assert.equal(isReminderTime(next, zone), true, zone);
    assert.equal(isReminderTime(new Date(next.getTime() - 1), zone), false, zone);
  }
  for (const zone of ['Asia/Calcutta', 'Asia/Kolkata', 'UTC']) assert.equal(isTimeZone(zone), true, zone);
  for (const zone of ['', 'Mars/Base', null, 5]) assert.equal(isTimeZone(zone), false);
});
