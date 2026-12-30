import type { SavedSubscription } from '../../server/subscriptions/subscription-store';
import type { Subscription } from './types';

const currencyCodes = [
  'AED', 'ARS', 'AUD', 'BDT', 'BGN', 'BHD', 'BRL', 'CAD', 'CHF', 'CLP', 'CNY', 'COP', 'CZK', 'DKK', 'DZD', 'EGP',
  'EUR', 'GBP', 'GHS', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JOD', 'JPY', 'KES', 'KRW', 'KWD', 'LKR', 'MAD',
  'MXN', 'MYR', 'NGN', 'NOK', 'NPR', 'NZD', 'OMR', 'PEN', 'PHP', 'PKR', 'PLN', 'QAR', 'RON', 'RSD', 'RUB', 'SAR',
  'SEK', 'SGD', 'THB', 'TRY', 'TWD', 'UAH', 'USD', 'VND', 'ZAR',
].join('|');
// Longer symbols come first, so R$ and HK$ aren't read as US dollars.
const currencySymbols: Array<[string, string]> = [
  ['(?:CA|C)\\$', 'CAD'], ['(?:AU|A)\\$', 'AUD'], ['NZ\\$', 'NZD'], ['(?:SG|S)\\$', 'SGD'], ['HK\\$', 'HKD'], ['NT\\$', 'TWD'],
  ['R\\$', 'BRL'], ['MX\\$', 'MXN'], ['US\\$', 'USD'], ['€|euros?(?![a-z])', 'EUR'], ['£', 'GBP'], ['₹', 'INR'], ['¥', 'JPY'],
  ['rs(?![a-z])|rupees?(?![a-z])', 'PKR'], ['\\$|dollars?(?![a-z])', 'USD'],
];
const NUMBER = '\\d{1,3}(?:[ \\u00a0]\\d{3})+(?:[.,]\\d{1,2})?(?!\\d)|\\d(?:[\\d.,]*\\d)?';
const THREE_DECIMALS = new Set(['BHD', 'JOD', 'KWD', 'OMR']);

function toNumber(text: string, currency: string): number {
  const compact = text.replace(/[ \u00a0]/g, '');
  const decimalAt = Math.max(compact.lastIndexOf(','), compact.lastIndexOf('.'));
  if (decimalAt < 0) return Number(compact);
  const separator = compact[decimalAt];
  const digitsAfter = compact.length - decimalAt - 1;
  const mixed = compact.includes(',') && compact.includes('.');
  // Prices have at most 2 decimals, so "1,500" and "1.500" are one and a half thousand.
  const isDecimal = mixed ? true
    : compact.split(separator).length === 2 && (digitsAfter !== 3 || (separator === '.' && THREE_DECIMALS.has(currency)));
  const digits = (value: string) => value.replace(/[.,]/g, '');
  return Number(isDecimal ? `${digits(compact.slice(0, decimalAt))}.${compact.slice(decimalAt + 1)}` : digits(compact));
}

/** Reads the price from text such as "Rs. 1,500" or "$10/month (was $15)". Null if there is no clear amount and currency. */
export function parseSavedAmount(value?: string): { amount: number; currency: string } | null {
  if (!value) return null;
  const read = (text: string | undefined, currency: string) => {
    const amount = text ? toNumber(text, currency) : NaN;
    return Number.isFinite(amount) ? { amount, currency } : null;
  };
  const before = value.match(new RegExp(`(?<![a-z])(${currencyCodes})[.:]?\\s*(${NUMBER})`, 'i'));
  if (before) return read(before[2], before[1].toUpperCase());
  const after = value.match(new RegExp(`(${NUMBER})\\s*(${currencyCodes})(?![a-z])`, 'i'));
  if (after) return read(after[1], after[2].toUpperCase());
  const code = value.match(new RegExp(`(?<![A-Za-z])(${currencyCodes})(?![A-Za-z])`));
  if (code) return read(value.match(new RegExp(NUMBER))?.[0], code[1]);
  for (const pattern of [(symbol: string) => `(?<![a-z])(?:${symbol})\\.?\\s*(${NUMBER})`, (symbol: string) => `(${NUMBER})\\s*(?:${symbol})`]) {
    for (const [symbol, currency] of currencySymbols) {
      const match = value.match(new RegExp(pattern(symbol), 'i'));
      if (match) return read(match[1], currency);
    }
  }
  return null;
}

const DAY_MS = 86_400_000;
// A little over two billing cycles without an email.
const quietDays: Record<string, number> = { weekly: 30, monthly: 75, quarterly: 200, annually: 400 };

/** The month of the last email, if it is so old that the subscription may have ended without a cancellation email. */
export function lastSeenIfOld(finding: { timestamp: number; billingFrequency?: string }, now = Date.now()): string | null {
  const limit = quietDays[finding.billingFrequency ?? ''] ?? 400;
  if (!Number.isFinite(finding.timestamp) || now - finding.timestamp <= limit * DAY_MS) return null;
  return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(new Date(finding.timestamp));
}

/** What the Overview says needs attention. */
export function attentionText(counts: { toReview: number; withoutReminder: number; uncountedCosts: number }): string {
  const count = (value: number, one: string, many: string) => value ? [`${value} ${value === 1 ? one : many}`] : [];
  const parts = [
    ...count(counts.toReview, 'finding to review', 'findings to review'),
    ...count(counts.withoutReminder, 'subscription without a reminder', 'subscriptions without a reminder'),
    ...count(counts.uncountedCosts, 'cost missing from these totals because it has no clear amount and currency', 'costs missing from these totals because they have no clear amount and currency'),
  ];
  if (!parts.length) return 'Nothing needs your attention right now.';
  return `Needs your attention: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`;
}

export function initialsFor(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'ST';
}

export function formatRenewal(date?: string): string {
  if (!date) return 'Needs details';
  return new Intl.DateTimeFormat('en', { month: 'short', day: '2-digit', timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
}

export const billingCycles = ['weekly', 'monthly', 'quarterly', 'annually'];
export const isComplete = (item: Subscription) => Boolean(item.serviceName.trim()) && item.serviceName !== 'Not found' &&
  billingCycles.includes(item.billingFrequency || '') && /^\d{4}-\d{2}-\d{2}$/.test(item.renewalOrEndDate || '');

export function projectedAnnualUsd(item: SavedSubscription, usdRates: Record<string, number>): number | null {
  const parsed = parseSavedAmount(item.amount);
  if (!parsed) return null;
  const multiplier = ({ weekly: 52, monthly: 12, quarterly: 4, annually: 1 } as Record<string, number>)[item.billingFrequency || ''];
  const usdRate = usdRates[parsed.currency];
  return multiplier && Number.isFinite(usdRate) ? parsed.amount * multiplier * usdRate : null;
}

export function formatUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
