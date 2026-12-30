import Image from 'next/image';
import { BellIcon, CalendarMarkIcon, DangerCircleIcon, LinkRoundIcon, ShieldCheckIcon } from '@solar-icons/react/linear';
import type { SavedSubscription } from '../../server/subscriptions/subscription-store';
import { attentionText, formatUsd, initialsFor, parseSavedAmount, projectedAnnualUsd } from './insights';
import type { Screen } from './types';
import type { useUsdRates } from './use-usd-rates';
import shared from './shared.module.css';
import styles from './overview.module.css';

/** Spending totals, upcoming renewals and reminder coverage. */
export default function OverviewScreen({ saved, rates, reviewCount, renewalWindow, setRenewalWindow, reminderSaving, toggleReminder, setScreen, selectScreen }: {
  saved: SavedSubscription[];
  rates: ReturnType<typeof useUsdRates>;
  reviewCount: number;
  renewalWindow: 3 | 7 | 14;
  setRenewalWindow: (days: 3 | 7 | 14) => void;
  reminderSaving: string | null;
  toggleReminder: (subscription: SavedSubscription) => Promise<void>;
  setScreen: (screen: Screen) => void;
  selectScreen: (screen: Screen) => void;
}) {
  const { usdRates, ratesUnavailable, totalsPending } = rates;
  const pricedSubscriptions = saved.filter((item) => Boolean(parseSavedAmount(item.amount)));
  const annualAmounts = saved.map((item) => projectedAnnualUsd(item, usdRates)).filter((value): value is number => value !== null);
  const annualTotal = annualAmounts.reduce((total, value) => total + value, 0);
  const totalsIncomplete = ratesUnavailable || annualAmounts.length < pricedSubscriptions.length;
  const monthlyTotalText = totalsPending || totalsIncomplete ? '$—' : formatUsd(annualTotal / 12);
  const annualTotalText = totalsPending || totalsIncomplete ? '$—' : formatUsd(annualTotal);
  const today = new Date();
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const upcomingWithin14Days = saved.filter((item) => {
    if (!item.renewalOrEndDate) return false;
    const renewal = Date.parse(item.renewalOrEndDate + 'T00:00:00Z');
    return renewal >= todayUtc && renewal <= todayUtc + 14 * 24 * 60 * 60 * 1000;
  }).sort((left, right) => Date.parse(left.renewalOrEndDate + 'T00:00:00Z') - Date.parse(right.renewalOrEndDate + 'T00:00:00Z'));
  const upcomingSubscriptions = upcomingWithin14Days.filter((item) => Date.parse(item.renewalOrEndDate + 'T00:00:00Z') <= todayUtc + renewalWindow * 24 * 60 * 60 * 1000);
  const upcomingCount = upcomingWithin14Days.length;
  const reminderCount = saved.filter((item) => item.reminderEnabled).length;
  const missingReminders = Math.max(0, saved.length - reminderCount);
  const reminderCoverage = saved.length ? Math.round((reminderCount / saved.length) * 100) : 0;
  const reminderCoverageTitle = reminderCount === saved.length
    ? 'All renewals are protected'
    : reminderCount === 0
      ? 'Your renewals need protection'
      : reminderCount * 2 >= saved.length
        ? 'Most renewals are protected'
        : 'Some renewals are protected';

  return (
    <section className={styles.overview} aria-label="Subscription overview">
      <div className={styles.spendingCard}>
        <div className={styles.spendingCopy}>
          <div className={styles.spendingHeadlines} aria-label={`${monthlyTotalText} monthly spent; ${annualTotalText} yearly projected`}>
            <p><strong>{monthlyTotalText}</strong><span> monthly spent</span></p>
            <p><strong>{annualTotalText}</strong><span> yearly projected</span></p>
          </div>
          <p>{attentionText({ toReview: reviewCount, withoutReminder: missingReminders, uncountedCosts: saved.length - pricedSubscriptions.length })}</p>
          {!saved.length ? <button className={`${shared.connectButton} ${styles.connectButton}`} type="button" onClick={() => setScreen('Connections')}><LinkRoundIcon aria-hidden="true" />Open connections</button> : null}
        </div>
        <Image className={styles.spendingGraphic} src="/overview-curve.png" alt="" width={231} height={83} />
      </div>
      <div className={styles.overviewMetrics}>
        <article className={`${styles.metricCard} ${styles.upcomingMetric}`}><span><CalendarMarkIcon aria-hidden="true" />Upcoming</span><strong>{upcomingCount}</strong></article>
        <article className={`${styles.metricCard} ${styles.reviewMetric}`}><span><DangerCircleIcon aria-hidden="true" />Needs review</span><strong>{reviewCount}</strong></article>
        <article className={`${styles.metricCard} ${styles.reminderMetric}`}><span><BellIcon aria-hidden="true" />Reminders on</span><strong>{reminderCount}/{saved.length}</strong></article>
        <article className={`${styles.metricCard} ${styles.activeMetric}`}><span><ShieldCheckIcon aria-hidden="true" />Active plans</span><strong>{saved.length}</strong></article>
      </div>
      <section className={styles.upcomingRenewals} aria-labelledby="upcoming-renewals-title">
        <header className={styles.upcomingHeader}>
          <div><p>Next {renewalWindow} days</p><h2 id="upcoming-renewals-title">Upcoming renewals</h2></div>
          <div className={styles.upcomingHeaderActions}>
            <div className={styles.renewalWindowTabs} role="group" aria-label="Upcoming renewal window">
              {([14, 7, 3] as const).map((days) => <button type="button" aria-pressed={renewalWindow === days} className={renewalWindow === days ? styles.activeRenewalWindowTab : styles.renewalWindowTab} onClick={() => setRenewalWindow(days)} key={days}>{days} days</button>)}
            </div>
            <button className={styles.upcomingViewAll} type="button" onClick={() => selectScreen('Subscriptions')}>View all</button>
          </div>
        </header>
        {upcomingSubscriptions.length ? <div className={styles.upcomingList}>
          {upcomingSubscriptions.map((item) => {
            const renewal = new Date(item.renewalOrEndDate + 'T00:00:00Z');
            const daysUntilRenewal = Math.round((renewal.getTime() - todayUtc) / (24 * 60 * 60 * 1000));
            const frequency = ({ weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', annually: 'Yearly' } as Record<string, string>)[item.billingFrequency || ''] || 'Recurring plan';
            const countdown = daysUntilRenewal === 0 ? 'today' : daysUntilRenewal === 1 ? 'tomorrow' : `in ${daysUntilRenewal} days`;
            return <article className={styles.upcomingRow} key={item.id}>
              <time className={styles.upcomingDate} dateTime={item.renewalOrEndDate}><span>{new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' }).format(renewal).toUpperCase()}</span><strong>{renewal.getUTCDate()}</strong></time>
              <div className={styles.upcomingSubscription}><span className={styles.upcomingMark} aria-hidden="true">{initialsFor(item.serviceName).slice(0, 1)}</span><span><strong>{item.serviceName}</strong><small>{item.tag === 'trial' ? `Trial → ${frequency.toLowerCase()}` : frequency}</small></span></div>
              <div className={styles.upcomingAmount}><strong>{item.amount || '—'}</strong><small>{countdown}</small></div>
              <button disabled={reminderSaving === item.id || !item.renewalOrEndDate} className={item.reminderEnabled ? `${shared.reminderOn} ${styles.reminderOn}` : `${shared.reminderOff} ${styles.reminderOff}`} type="button" onClick={() => void toggleReminder(item)}>{reminderSaving === item.id ? 'Saving…' : item.reminderEnabled ? 'Reminder on' : 'Set reminder'}</button>
            </article>;
          })}
        </div> : <p className={styles.upcomingEmpty}>No renewals in the next {renewalWindow} days.</p>}
      </section>
      <section className={styles.reminderCoverageCard} aria-labelledby="reminder-coverage-title">
        <header>
          <div><span>Reminder coverage</span><h2 id="reminder-coverage-title">{reminderCoverageTitle}</h2></div>
          <strong>{reminderCoverage}%</strong>
        </header>
        <progress aria-label={`${reminderCoverage}% of subscriptions have reminders enabled`} max="100" value={reminderCoverage}>{reminderCoverage}%</progress>
        <div className={styles.coverageLabels}>
          <span>{reminderCount} {reminderCount === 1 ? 'reminder' : 'reminders'} set</span>
          <span>{missingReminders} missing</span>
        </div>
      </section>
    </section>
  );
}
