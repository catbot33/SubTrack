import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { test } from 'node:test';
import prisma, { closeSubscriptionDatabaseForTests } from '../db.ts';
import { generateSessionToken } from '../auth/session.ts';
import { sealGmailTokens } from '../gmail/gmail-token.ts';

// Starts the real server, so it only runs against a database on this computer and after `npm run build`.
function skipReason(): string | false {
  let host = '';
  try { host = new URL(process.env.DATABASE_URL ?? '').hostname; } catch { /* Not set. */ }
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return 'needs a local DATABASE_URL';
  return existsSync('.next/BUILD_ID') ? false : 'needs npm run build first';
}

/** Runs inside the server process. Answers every outside request with test data, so nothing leaves this computer. */
function fakeProviders(renewalDate: string) {
  const body = 'Your Fixture Music subscription is active. $10 monthly. Renews ' + renewalDate;
  const evidence = { status: 'subscription is active', serviceName: 'Fixture Music', amount: '$10', billingFrequency: 'monthly', renewalOrEndDate: renewalDate };
  const answer = (url: URL, payload: string) => {
    if (url.hostname === 'graph.facebook.com') {
      console.log('WHATSAPP ' + JSON.parse(payload).text?.body);
      return { messages: [{ id: 'fixture' }] };
    }
    if (url.hostname === 'generativelanguage.googleapis.com') {
      const { emails } = JSON.parse(JSON.parse(payload).contents[0].parts[0].text);
      const results = emails.map((email: { emailId: string }) => ({ emailId: email.emailId, isQualified: true, tag: 'subscription', ...evidence, evidence }));
      return { candidates: [{ content: { parts: [{ text: JSON.stringify({ results }) }] } }] };
    }
    if (url.hostname !== 'gmail.googleapis.com') throw new Error('Unexpected request to ' + url.hostname);
    if (url.pathname.endsWith('/profile')) return { emailAddress: 'mailbox-' + process.env.TEST_SUFFIX + '@example.invalid', historyId: '100' };
    if (url.pathname.endsWith('/history')) return { historyId: '100' };
    if (url.pathname.endsWith('/messages')) return { messages: [{ id: 'email-1' }, { id: 'email-2' }] };
    return {
      id: url.pathname.split('/').pop(), labelIds: ['INBOX', 'CATEGORY_UPDATES'], internalDate: String(Date.now()),
      payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'Fixture Music <billing@example.invalid>' }], body: { data: Buffer.from(body).toString('base64url') } },
    };
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return url.hostname === '127.0.0.1' ? realFetch(input, init) : Response.json(answer(url, String(init?.body ?? '')));
  };
  return answer;
}

// Google's client uses node:https, so that is answered by a tiny local server.
const preload = (renewalDate: string) => `
import http from 'node:http'; import https from 'node:https';
const answer = (${fakeProviders.toString()})(${JSON.stringify(renewalDate)});
const local = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(answer(new URL(req.url, 'https://' + req.headers['x-real-host']), ''))); });
await new Promise((done) => local.listen(0, '127.0.0.1', done)); local.unref();
https.request = (target, done) => { const url = target instanceof URL || typeof target === 'string' ? new URL(target) : null;
  return http.request({ method: target.method, path: url ? url.pathname + url.search : target.path, hostname: '127.0.0.1', port: local.address().port, headers: { ...target.headers, 'x-real-host': url ? url.hostname : target.hostname || target.host } }, done); };`;

async function until<T>(read: () => T | Promise<T>, what: string, seconds = 30): Promise<NonNullable<T>> {
  for (let i = 0; i < seconds * 10; i++) {
    const value = await read();
    if (value) return value;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('Timed out waiting for ' + what);
}

test('confirming a scan saves the reviewed subscriptions and sends their reminder', { skip: skipReason(), timeout: 120_000 }, async () => {
  const suffix = randomUUID();
  const email = `subtrack-confirm-${suffix}@example.invalid`;
  const renewalDate = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const socket = createServer();
  const port = await new Promise<number>((done) => socket.listen(0, '127.0.0.1', () => { const { port } = socket.address() as { port: number }; socket.close(() => done(port)); }));
  await prisma.user.create({ data: { email, name: 'Confirm test', providerId: suffix, whatsappNumber: '10000000000', reminderLeadDays: 3, timeZone: 'UTC' } });
  const server = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(preload(renewalDate)), 'server.ts', '--production'], {
    env: {
      ...process.env, NODE_ENV: 'production', PORT: String(port), TEST_SUFFIX: suffix, GMAIL_PUBSUB_TOPIC: '',
      GOOGLE_CLIENT_ID: 'fixture', GOOGLE_CLIENT_SECRET: 'fixture', GEMINI_API_KEY: 'fixture', GEMINI_REQUEST_INTERVAL_MS: '0',
      WHATSAPP_ACCESS_TOKEN: 'fixture', WHATSAPP_PHONE_NUMBER_ID: '1',
    },
  });
  let log = '';
  server.stdout.on('data', (data) => { log += data; });
  server.stderr.on('data', (data) => { log += data; });
  const session = (address: string) => 'session_token=' + generateSessionToken({ id: address, email: address, name: 'Confirm test', provider: 'google' });
  const call = async (path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', Cookie: init.cookie ?? session(email) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  const confirm = (body: unknown, cookie?: string) => call('/api/extraction/confirm', { body, cookie });
  const saved = () => prisma.subscription.findMany({ where: { userEmail: email }, orderBy: { sourceId: 'asc' } });

  try {
    await until(() => log.includes('running on') || (server.exitCode !== null && Promise.reject(new Error(log))), 'the server to start', 60);
    const connected = `${session(email)}; gmail_connection=${sealGmailTokens({ accessToken: 'fixture', refreshToken: 'fixture', connectedAt: Date.now() })}`;
    const started = await call('/api/extraction/start', { method: 'POST', cookie: connected });
    assert.equal(started.status, 202);
    const jobId = started.body.jobId;
    const job = await until(async () => {
      const { body } = await call('/api/extraction/status/' + jobId);
      return body.stage === 'completed' || body.stage === 'failed' ? body : null;
    }, 'the scan to finish');
    assert.equal(job.stage, 'completed', job.error);
    const found = { ...job.results[0], serviceName: 'Reviewed name' };
    assert.equal(found.renewalOrEndDate, renewalDate);

    // A page refresh finds the scan again, and only for its owner.
    assert.equal((await call('/api/extraction/latest')).body.job.jobId, jobId);
    assert.equal((await call('/api/extraction/latest', { cookie: session('other-' + email) })).body.job, null);

    assert.equal((await confirm({ jobId: 'unknown', subscriptions: [found] })).status, 409);
    assert.equal((await confirm({ jobId, subscriptions: [{ ...found, emailId: 'someone-elses' }] })).status, 409);
    assert.equal((await confirm({ jobId, subscriptions: [found] }, session('other-' + email))).status, 409);
    assert.equal((await confirm({ jobId, subscriptions: [{ ...found, renewalOrEndDate: '' }] })).status, 400);
    assert.equal((await confirm({ jobId, subscriptions: [{ ...found, billingFrequency: 'other' }] })).status, 400);
    assert.equal((await confirm({ jobId, subscriptions: [found] }, 'none=1')).status, 401);
    assert.equal((await saved()).length, 0);

    const confirmed = await confirm({ jobId, subscriptions: [found] });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.stage, 'confirmed');
    assert.equal(confirmed.body.count, 1);
    const [subscription] = await saved();
    assert.equal(subscription.serviceName, 'Reviewed name');
    assert.equal(subscription.sourceId, found.emailId);
    assert.equal(subscription.renewalOrEndDate?.toISOString().slice(0, 10), renewalDate);

    const repeated = await confirm({ jobId, subscriptions: [found] });
    assert.equal(repeated.status, 200);
    assert.equal((await saved()).length, 1);
    const sent = await until(() => prisma.reminderDelivery.findFirst({ where: { userEmail: email, status: 'sent' } }), 'the reminder');
    assert.match(sent.message, /Reviewed name renews/);
    assert.equal(log.split('WHATSAPP SubTrack reminder: Reviewed name').length - 1, 1);
    assert.equal((await call('/api/extraction/latest')).body.job, null);

    // The browser's time zone is saved, and nonsense is refused.
    const setZone = (timeZone: string) => call('/api/reminders/time-zone', { method: 'PATCH', body: { timeZone } });
    assert.equal((await setZone('Mars/Base')).status, 400);
    assert.equal((await setZone('America/New_York')).status, 200);
    assert.equal((await prisma.user.findUnique({ where: { email } }))?.timeZone, 'America/New_York');

    // A cancellation removes the subscription only when the user says so, and only their own.
    const cancellation = await prisma.reviewCandidate.create({ data: { userEmail: email, emailId: 'cancel', subject: 'Cancelled', sender: '', receivedAt: new Date(), tag: 'cancellation', serviceName: 'Reviewed name', summary: '' } });
    assert.equal((await call('/api/review-candidates')).body.candidates[0].tag, 'cancellation');
    const remove = (cookie?: string) => fetch(`http://127.0.0.1:${port}/api/review-candidates/${cancellation.id}/remove-subscription`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie ?? session(email) }, body: JSON.stringify({ subscriptionId: subscription.id }),
    });
    assert.equal((await call('/api/review-candidates/confirm', { body: { subscriptions: [{ ...found, candidateId: cancellation.id }] } })).status, 409);
    assert.equal((await remove(session('other-' + email))).status, 404);
    assert.equal((await saved()).length, 1);
    assert.equal((await remove()).status, 204);
    assert.equal((await saved()).length, 0);
  } finally {
    const closed = new Promise((done) => server.once('close', done));
    if (server.exitCode === null) { server.kill(); await closed; }
    await prisma.gmailWebhookEvent.deleteMany({ where: { emailAddress: `mailbox-${suffix}@example.invalid` } });
    await prisma.user.deleteMany({ where: { email } });
    await closeSubscriptionDatabaseForTests();
  }
});
