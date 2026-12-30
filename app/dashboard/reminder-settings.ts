export type ReminderSettings = {
  whatsappNumber: string | null;
  connectedAt: string | null;
  reminderLeadDays: 1 | 3 | 7;
  timeZone: string;
  whatsappConfigured: boolean;
  latestTest: null | { status: string; scheduledFor: string; sentAt: string | null; lastError: string | null };
};

export async function getSettings(): Promise<ReminderSettings> {
  const response = await fetch('/api/reminders/settings', { cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Unable to load reminder settings.');
  return data;
}
