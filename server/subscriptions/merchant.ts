/** Shared by the server and the dashboard, so both agree on which saved subscription a finding belongs to. */
export function normalizeServiceName(value: string): string {
  return value
    .toLowerCase()
    .replace(/^(no-reply|billing|support|receipts|updates|notifications)@/i, '')
    .replace(/\.(com|org|net|io|ai|co|app|dev)\b/gi, '')
    .replace(/\b(premium|plus|pro|team|family|individual|student|subscription|billing|receipt|invoice|inc|incorporated|ltd|limited|llc)\b/gi, '')
    .replace(/[^a-z0-9]/g, '') || value.toLowerCase();
}

export function sameMerchant(left: string, right: string): boolean {
  return left !== 'Not found' && Boolean(left.trim()) && normalizeServiceName(left) === normalizeServiceName(right);
}

type Saved = { source: string; sourceId: string; serviceName: string; amount?: string | null };

/** The saved subscription a Gmail finding is about: the one from the same email, or else the same merchant. */
export function findSavedMatch<T extends Saved>(saved: T[], finding: { emailId: string; serviceName: string; amount?: string }): T | undefined {
  const fromSameEmail = saved.find((item) => item.source === 'gmail' && item.sourceId === finding.emailId);
  if (fromSameEmail) return fromSameEmail;
  const matches = saved.filter((item) => sameMerchant(item.serviceName, finding.serviceName));
  return matches.find((item) => item.amount && item.amount === finding.amount) ?? matches[0];
}
