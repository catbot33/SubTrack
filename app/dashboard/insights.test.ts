import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attentionText, lastSeenIfOld, parseSavedAmount } from './insights.ts';

test('costs are read with their thousands separators and the right currency', () => {
  const cases: Array<[string, number, string]> = [
    ['$9.99', 9.99, 'USD'], ['USD 1,200', 1200, 'USD'], ['usd12.99', 12.99, 'USD'], ['1,234,567.50 USD', 1234567.5, 'USD'],
    ['Rs 500', 500, 'PKR'], ['Rs500', 500, 'PKR'], ['Rs. 1,500', 1500, 'PKR'], ['Rs.1,500.00', 1500, 'PKR'], ['PKR1500', 1500, 'PKR'], ['PKR 1,500/month', 1500, 'PKR'],
    ['1,500 rupees', 1500, 'PKR'], ['₹1,23,456', 123456, 'INR'], ['€1.234,56', 1234.56, 'EUR'], ['9,99 €', 9.99, 'EUR'], ['1 500,00 EUR', 1500, 'EUR'], ['€1.500', 1500, 'EUR'],
    ['R$ 20', 20, 'BRL'], ['HK$88', 88, 'HKD'], ['S$5', 5, 'SGD'], ['A$ 12', 12, 'AUD'], ['US$7', 7, 'USD'], ['$10 CAD', 10, 'CAD'], ['CAD $10', 10, 'CAD'],
    ['KWD 1.500', 1.5, 'KWD'], ['$10/month (was $15)', 10, 'USD'], ['12 months at $9.99', 9.99, 'USD'], ['Try it for $5', 5, 'USD'], ['¥1,000', 1000, 'JPY'],
  ];
  for (const [text, amount, currency] of cases) assert.deepEqual(parseSavedAmount(text), { amount, currency }, text);
  for (const text of [undefined, '', '1500', 'free', 'kr 99', '$', 'PKR']) assert.equal(parseSavedAmount(text), null, text);
});

test('a finding is flagged as old after about two billing cycles without an email', () => {
  const now = Date.parse('2026-12-30T12:00:00Z');
  const ago = (days: number) => now - days * 86_400_000;
  assert.equal(lastSeenIfOld({ timestamp: Date.parse('2022-03-15T12:00:00Z'), billingFrequency: 'monthly' }, now), 'March 2022');
  assert.equal(lastSeenIfOld({ timestamp: ago(60), billingFrequency: 'monthly' }, now), null);
  assert.equal(lastSeenIfOld({ timestamp: ago(80), billingFrequency: 'annually' }, now), null);
  assert.ok(lastSeenIfOld({ timestamp: ago(80), billingFrequency: 'monthly' }, now));
  assert.ok(lastSeenIfOld({ timestamp: ago(401) }, now));
});

test('the Overview describes what really needs attention', () => {
  assert.equal(attentionText({ toReview: 0, withoutReminder: 0, uncountedCosts: 0 }), 'Nothing needs your attention right now.');
  assert.equal(attentionText({ toReview: 1, withoutReminder: 0, uncountedCosts: 0 }), 'Needs your attention: 1 finding to review.');
  assert.match(attentionText({ toReview: 2, withoutReminder: 1, uncountedCosts: 3 }), /^Needs your attention: 2 findings to review, 1 subscription without a reminder and 3 costs missing/);
});
