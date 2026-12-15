import assert from 'node:assert/strict';
import test from 'node:test';
import { gmailHealth } from '../app/dashboard/gmail-status.ts';
import { safeScanError } from './extractor/gemini-client.ts';
import { gmailAccessProblem } from './extractor/gmail-service.ts';
import { connectionStatus, decodeGmailPush } from './gmail-watch.ts';

test('decodes a wrapped Gmail Pub/Sub notification', () => {
  const data = Buffer.from(JSON.stringify({ emailAddress: 'User@Example.com', historyId: '12345' })).toString('base64');
  assert.deepEqual(decodeGmailPush({ message: { messageId: 'event-1', data } }), {
    eventId: 'event-1',
    emailAddress: 'user@example.com',
    historyId: '12345',
  });
});

test('rejects notifications without a usable history cursor', () => {
  const data = Buffer.from(JSON.stringify({ emailAddress: 'user@example.com' })).toString('base64');
  assert.throws(() => decodeGmailPush({ message: { messageId: 'event-2', data } }), /Incomplete/);
});

test('accepts historyId as a string or an exact number, and nothing else', () => {
  const decode = (historyId: string) => decodeGmailPush({ message: { messageId: 'event-3', data: Buffer.from(`{"emailAddress":"user@example.com","historyId":${historyId}}`).toString('base64') } }).historyId;
  assert.equal(decode('"9876543210"'), '9876543210');
  assert.equal(decode('9876543210'), '9876543210');
  assert.equal(decode('"18446744073709551615"'), '18446744073709551615');
  for (const invalid of ['18446744073709551615', '1.5', '-1', '"abc"', '""', 'null', 'true']) assert.throws(() => decode(invalid), /Incomplete/);
});

const gmailError = (status: number, error?: unknown) => Object.assign(new Error('Request failed'), { response: { status, data: error === undefined ? undefined : { error } } });
const forbidden = (reason: string, message = 'Forbidden') => gmailError(403, { code: 403, message, errors: [{ reason }] });

test('only errors that a new sign-in can fix ask the user to reconnect Gmail', () => {
  const expired = [
    gmailError(400, 'invalid_grant'), new Error('invalid_grant'),
    gmailError(401, { code: 401, errors: [{ reason: 'authError' }] }), gmailError(401),
    new Error('No refresh token is set.'), new Error('No access, refresh token, API key or refresh handler callback is set.'),
  ];
  for (const error of expired) assert.equal(gmailAccessProblem(error), 'expired', error.message);
  assert.equal(gmailAccessProblem(forbidden('insufficientPermissions')), 'permission');
  assert.equal(gmailAccessProblem(gmailError(403, { details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] })), 'permission');
  assert.equal(gmailAccessProblem(gmailError(403, { message: 'Request had insufficient authentication scopes.' })), 'permission');
  assert.equal(gmailAccessProblem(forbidden('domainPolicy')), 'blocked');

  const temporary = [
    forbidden('rateLimitExceeded'), forbidden('userRateLimitExceeded'), forbidden('dailyLimitExceeded'), forbidden('accessNotConfigured'), forbidden('forbidden', 'User not authorized to perform this action.'),
    gmailError(401, 'invalid_client'), gmailError(429, {}), gmailError(500, {}), gmailError(503, {}), new Error('socket hang up'), undefined,
  ];
  for (const error of temporary) assert.equal(gmailAccessProblem(error), null, JSON.stringify(error));
  assert.equal(safeScanError(forbidden('userRateLimitExceeded'), 'gmail').code, 'GMAIL_READ_FAILED');
  assert.equal(safeScanError(forbidden('insufficientPermissions'), 'gmail').code, 'GMAIL_RECONNECT');
});

test('every stored Gmail status has one meaning on screen', () => {
  const health = (watchStatus: string, paused = false, error: string | null = null) => gmailHealth({ status: connectionStatus(watchStatus, paused), error });
  assert.equal(health('polling'), 'ok');
  assert.equal(health('active'), 'ok');
  assert.equal(health('polling', false, 'Backend Error'), 'retrying');
  assert.equal(health('pending'), 'connecting');
  assert.equal(health('failed'), 'retrying');
  assert.equal(health('polling', true), 'paused');
  assert.equal(health('reconnect_required'), 'reconnect');
  assert.equal(health('reconnect_required', true), 'reconnect');
});
