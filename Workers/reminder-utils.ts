const DAY_MS = 86_400_000;
// Reminders arrive in the morning or afternoon in the user's time zone, never while people are asleep.
const FIRST_REMINDER_HOUR = 9;
const LAST_REMINDER_HOUR = 18;
const checkedTimeZones = new Map<string, boolean>();

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 60) return false;
  let valid = checkedTimeZones.get(value);
  if (valid === undefined) {
    // Browsers may use an older name for a zone, such as Asia/Calcutta, which a list of names would miss.
    try { new Intl.DateTimeFormat('en', { timeZone: value }); valid = true; } catch { valid = false; }
    if (checkedTimeZones.size < 1000) checkedTimeZones.set(value, valid);
  }
  return valid;
}

export function safeTimeZone(value: string | null | undefined): string {
  return isTimeZone(value) ? value : 'Asia/Karachi';
}

export function dateKeyInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: safeTimeZone(timeZone), year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function hourInTimeZone(date: Date, timeZone: string): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: safeTimeZone(timeZone), hour: '2-digit', hourCycle: 'h23' }).format(date));
}

export function isReminderTime(now: Date, timeZone: string): boolean {
  const hour = hourInTimeZone(now, timeZone);
  return hour >= FIRST_REMINDER_HOUR && hour < LAST_REMINDER_HOUR;
}

/** The next time after `now` that it turns 9:00 AM in the time zone. Every zone's offset is a multiple of 15 minutes. */
export function nextReminderTime(now: Date, timeZone: string): Date {
  const step = 15 * 60_000;
  let next = (Math.floor(now.getTime() / step) + 1) * step;
  while (hourInTimeZone(new Date(next), timeZone) !== FIRST_REMINDER_HOUR || hourInTimeZone(new Date(next - step), timeZone) === FIRST_REMINDER_HOUR) next += step;
  return new Date(next);
}

export function daysBetweenCalendarDates(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function addBillingCycle(dateKey: string, frequency: string, cycles = 1): string | null {
  const [year, month, day] = dateKey.split('-').map(Number);
  if (![year, month, day].every(Number.isFinite)) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (frequency === 'weekly') date.setUTCDate(date.getUTCDate() + 7 * cycles);
  else if (frequency === 'monthly' || frequency === 'quarterly' || frequency === 'annually') {
    const months = cycles * (frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : 12);
    const targetMonth = month - 1 + months;
    const lastDay = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
    date.setUTCFullYear(year, targetMonth, Math.min(day, lastDay));
  } else return null;
  return date.toISOString().slice(0, 10);
}

/** Always counts from the original date, so a plan billed on the 31st goes back to the 31st after a short month. */
export function rollRenewalForward(dateKey: string, frequency: string, todayKey: string): string {
  let current = dateKey;
  for (let cycles = 1; cycles < 10_000 && current < todayKey; cycles += 1) {
    const next = addBillingCycle(dateKey, frequency, cycles);
    if (!next || next <= current) break;
    current = next;
  }
  return current;
}

type Renewal = { renewalOrEndDate: Date | null; billingFrequency?: string | null; tag?: string };

/** The stored date is the one the user confirmed. The upcoming renewal is worked out from it and never stored. */
export function nextRenewalKey(subscription: Renewal, timeZone: string, now: Date): string | null {
  if (!subscription.renewalOrEndDate) return null;
  const stored = subscription.renewalOrEndDate.toISOString().slice(0, 10);
  if (subscription.tag === 'trial' || !subscription.billingFrequency) return stored;
  return rollRenewalForward(stored, subscription.billingFrequency, dateKeyInTimeZone(now, timeZone));
}

type ReminderSubscription = Renewal & { id: string; serviceName: string; amount: string | null; reminderEnabled: boolean };
type ReminderUser = { whatsappNumber: string | null; reminderLeadDays: number; timeZone: string };

/** The reminder a subscription should send today, or null. Both creating and sending use this, so an edit can't leave them disagreeing. */
export function dueReminder(subscription: ReminderSubscription, user: ReminderUser, now: Date): { renewalKey: string; deliveryKey: string; message: string; templateParameters: string[]; isLast: boolean; onlyIfNoneSent: boolean } | null {
  if (!subscription.reminderEnabled || !user.whatsappNumber) return null;
  const renewalKey = nextRenewalKey(subscription, user.timeZone, now);
  if (!renewalKey) return null;
  const daysRemaining = daysBetweenCalendarDates(dateKeyInTimeZone(now, user.timeZone), renewalKey);
  if (daysRemaining < 0 || daysRemaining > user.reminderLeadDays) return null;
  return {
    renewalKey,
    deliveryKey: `renewal:${subscription.id}:${renewalKey}:${daysRemaining}`,
    message: buildRenewalMessage(subscription.serviceName, renewalKey, daysRemaining, subscription.amount),
    // Matches the approved template: {{1}} renews {{2}} ({{3}}).
    templateParameters: [subscription.amount ? `${subscription.serviceName} (${subscription.amount})` : subscription.serviceName, countdown(daysRemaining), renewalKey],
    isLast: daysRemaining <= 1,
    // On the renewal day itself, a reminder is only for renewals that haven't had one, such as a subscription added today.
    onlyIfNoneSent: daysRemaining === 0,
  };
}

function countdown(daysRemaining: number): string {
  return daysRemaining === 0 ? 'today' : daysRemaining === 1 ? 'tomorrow' : `in ${daysRemaining} days`;
}

export function buildRenewalMessage(serviceName: string, renewalDate: string, daysRemaining: number, amount?: string | null): string {
  return `SubTrack reminder: ${serviceName} renews ${countdown(daysRemaining)} (${renewalDate})${amount ? ` for ${amount}` : ''}. Review or update it in SubTrack.`;
}
