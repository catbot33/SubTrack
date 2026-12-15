import test from 'node:test';
import assert from 'node:assert/strict';
import { addBillingCycle, buildRenewalMessage, dateKeyInTimeZone, daysBetweenCalendarDates, dueReminder, nextDateChange, rollRenewalForward } from './reminder-utils.ts';
import { normalizeWhatsAppNumber, sendWhatsAppTemplate, WhatsAppDeliveryError, WhatsAppUncertainError } from './whatsapp-service.ts';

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
  for (const date of ['2026-12-11', '2026-12-15']) assert.equal(dueReminder({ ...subscription, renewalOrEndDate: new Date(date + 'T00:00:00Z') }, user, now), null);
  assert.equal(dueReminder({ ...subscription, reminderEnabled: false }, user, now), null);
  assert.equal(dueReminder(subscription, { ...user, reminderLeadDays: 1 }, now), null);
  assert.equal(dueReminder(subscription, { ...user, whatsappNumber: null }, now), null);
});

test('the scheduler wakes exactly when the local date changes', () => {
  assert.equal(nextDateChange(new Date('2026-12-11T10:07:00Z'), 'Asia/Karachi').toISOString(), '2026-12-11T19:00:00.000Z');
  assert.equal(nextDateChange(new Date('2026-12-11T19:00:00Z'), 'Asia/Karachi').toISOString(), '2026-12-12T19:00:00.000Z');
  assert.equal(nextDateChange(new Date('2026-12-11T10:07:00Z'), 'Australia/Eucla').toISOString(), '2026-12-11T15:15:00.000Z');
  // The clocks go forward during this night in New York, so the day is only 23 hours long.
  assert.equal(nextDateChange(new Date('2026-03-08T05:00:00Z'), 'America/New_York').toISOString(), '2026-03-09T04:00:00.000Z');
  const now = new Date('2026-12-11T10:07:00Z');
  for (const zone of Intl.supportedValuesOf('timeZone')) {
    const change = nextDateChange(now, zone);
    assert.notEqual(dateKeyInTimeZone(change, zone), dateKeyInTimeZone(now, zone));
    assert.equal(dateKeyInTimeZone(new Date(change.getTime() - 1), zone), dateKeyInTimeZone(now, zone));
  }
});
