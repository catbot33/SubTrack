import { useEffect, useState } from 'react';
import { ClockCircleIcon, LinkRoundIcon } from '@solar-icons/react/linear';
import type { SavedSubscription } from '../../server/subscriptions/subscription-store';
import { getSettings } from './reminder-settings';
import type { ReminderSettings } from './reminder-settings';
import shared from './shared.module.css';
import styles from './reminders.module.css';

function initials(name: string) { return name.trim().slice(0, 1).toUpperCase() || 'S'; }
function renewalLabel(value?: string) {
  if (!value) return 'Renewal date needed';
  return `Renews ${new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`))}`;
}

export default function RemindersScreen({
  subscriptions,
  savingId,
  onToggle,
  onOpenConnections,
}: {
  subscriptions: SavedSubscription[];
  savingId: string | null;
  onToggle: (subscription: SavedSubscription) => Promise<void>;
  onOpenConnections: () => void;
}) {
  const [settings, setSettings] = useState<ReminderSettings | null>(null);
  const [error, setError] = useState('');
  const [savingLead, setSavingLead] = useState(false);

  useEffect(() => { void getSettings().then(setSettings).catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load reminders.')); }, []);
  const enabled = subscriptions.filter((item) => item.reminderEnabled).length;
  const protectedCount = subscriptions.filter((item) => item.reminderEnabled && item.renewalOrEndDate).length;

  const setLeadDays = async (leadDays: 1 | 3 | 7) => {
    if (!settings || savingLead || leadDays === settings.reminderLeadDays) return;
    setSavingLead(true); setError('');
    try {
      const response = await fetch('/api/reminders/settings', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reminderLeadDays: leadDays, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to update reminder timing.');
      setSettings((current) => current ? { ...current, reminderLeadDays: data.reminderLeadDays, timeZone: data.timeZone } : current);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to update reminder timing.'); }
    finally { setSavingLead(false); }
  };

  return <section className={styles.remindersPage} aria-labelledby="reminders-title">
    <div className={shared.remindersHeading}>
      <p className={shared.sectionLabel}>Reminder control</p>
      <h2 id="reminders-title">Stay ahead without the noise.</h2>
      <p>Choose which subscriptions deserve a heads-up<br />and how early you want it.</p>
    </div>
    {error ? <p className={shared.scanWarning} role="alert">{error}</p> : null}
    {!settings?.whatsappNumber ? <button type="button" className={styles.connectionNotice} onClick={onOpenConnections}><LinkRoundIcon aria-hidden="true" /><span>Connect WhatsApp before enabling delivery.</span><strong>Connect number</strong></button> : null}
    <div className={styles.reminderMetrics}>
      <article className={styles.reminderEnabledMetric}><span>Enabled</span><strong>{enabled}</strong></article>
      <article className={styles.reminderDisabledMetric}><span>Disabled</span><strong>{Math.max(0, subscriptions.length - enabled)}</strong></article>
      <article className={styles.reminderProtectedMetric}><span>Upcoming protected</span><strong>{protectedCount}/{subscriptions.length}</strong></article>
      <article className={styles.reminderLeadMetric}><span>Default lead time</span><strong>{settings?.reminderLeadDays ?? 3}d</strong></article>
    </div>
    <div className={styles.reminderGrid}>
      <section className={styles.coverageCard} aria-labelledby="coverage-title">
        <div className={styles.cardHeading}><p>Subscriptions</p><h3 id="coverage-title">Reminder coverage</h3></div>
        {subscriptions.length ? <div className={styles.coverageList}>{subscriptions.map((item) => <div className={styles.coverageRow} key={item.id}>
          <span className={`${shared.serviceMark} ${styles.serviceMark}`} aria-hidden="true">{initials(item.serviceName)}</span>
          <span className={styles.coverageIdentity}><strong>{item.serviceName}</strong><small>{renewalLabel(item.renewalOrEndDate)}</small></span>
          <button
            type="button"
            role="switch"
            aria-checked={item.reminderEnabled}
            aria-label={`${item.reminderEnabled ? 'Disable' : 'Enable'} reminders for ${item.serviceName}`}
            className={item.reminderEnabled ? shared.toggleOn : shared.toggleOff}
            disabled={savingId === item.id || !item.renewalOrEndDate}
            onClick={() => void onToggle(item)}
          ><span /></button>
        </div>)}</div> : <div className={styles.coverageEmpty}><ClockCircleIcon aria-hidden="true" /><p>Add a subscription to set its renewal reminders.</p></div>}
      </section>
      <section className={styles.leadTimeCard} aria-labelledby="lead-title">
        <div className={styles.cardHeading}><p>Default behavior</p><h3 id="lead-title">How early should we remind you?</h3></div>
        <div className={styles.leadChoices}>{([1, 3, 7] as const).map((days) => <button key={days} type="button" aria-pressed={settings?.reminderLeadDays === days} disabled={!settings || savingLead} onClick={() => void setLeadDays(days)}>{days} {days === 1 ? 'day' : 'days'}</button>)}</div>
        <p>We’ll send one WhatsApp reminder each day during the lead time you choose, at about 9 AM your time. If you add a subscription that renews within that time, you’ll get its first reminder right away.</p>
      </section>
    </div>
  </section>;
}
