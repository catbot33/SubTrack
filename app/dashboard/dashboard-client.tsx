'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AddIcon,
  BellIcon,
  CalendarMarkIcon,
  CardIcon,
  CheckCircleIcon,
  DangerCircleIcon,
  LetterIcon,
  LinkRoundIcon,
  Logout2Icon,
  MagnifierIcon,
  DownloadMinimalisticIcon,
  MenuDotsIcon,
  PenNewSquareIcon,
  RestartIcon,
  SettingsMinimalisticIcon,
  ShieldCheckIcon,
  TrashBinMinimalisticIcon,
  Widget5Icon,
} from '@solar-icons/react/linear';
import { Widget5Icon as ActiveOverviewIcon, CardIcon as ActiveCardIcon, DangerCircleIcon as ActiveReviewIcon, BellIcon as ActiveBellIcon, LinkRoundIcon as ActiveLinkIcon } from '@solar-icons/react/bold';
import styles from './dashboard.module.css';
import type { SubscriptionEvidence, SubscriptionResult } from '../../Workers/extractor/types';
import type { SavedSubscription } from '../../Workers/subscription-store';
import { findSavedMatch, sameMerchant } from '../../Workers/merchant';
import { attentionText, lastSeenIfOld, parseSavedAmount } from './insights';
import ManualSubscriptionDialog from './manual-subscription-dialog';
import DeleteSubscriptionDialog from './delete-subscription-dialog';
import { ConnectionsPanel, RemindersPanel } from './reminder-panels';
import SettingsPanel from './settings-panel';

type DashboardUser = { name: string; email: string; avatar?: string };
type Subscription = {
  candidateId?: string;
  emailId: string;
  subject: string;
  from: string;
  date: string;
  timestamp: number;
  tag: 'subscription' | 'trial' | 'cancellation';
  serviceName: string;
  amount?: string;
  billingFrequency?: string;
  renewalOrEndDate?: string;
  merchantInference?: string;
  renewalEstimate?: SubscriptionResult['renewalEstimate'];
  summary: string;
  evidence?: SubscriptionEvidence;
  /** 'new' keeps this as a separate subscription instead of updating the saved one. */
  saveAs?: string;
};
type JobResponse = {
  jobId: string;
  total: number;
  processed: number;
  percentage: number;
  stage: 'finding' | 'reading' | 'classifying' | 'completed' | 'cancelled' | 'failed' | 'confirmed';
  detail: string;
  results: Subscription[];
  error?: string;
  errorCode?: string;
  reconnectUrl?: string;
  skippedEmails?: number;
};
type View = 'idle' | 'scanning' | 'review' | 'confirmed' | 'error';
type Screen = 'Overview' | 'Subscriptions' | 'Needs review' | 'Reminders' | 'Connections' | 'Settings';

const workspaceNavigation = [
  { label: 'Overview', icon: Widget5Icon, activeIcon: ActiveOverviewIcon },
  { label: 'Subscriptions', icon: CardIcon, activeIcon: ActiveCardIcon },
  { label: 'Needs review', icon: DangerCircleIcon, activeIcon: ActiveReviewIcon },
  { label: 'Reminders', icon: BellIcon, activeIcon: ActiveBellIcon },
] as const;
const accountNavigation = [
  { label: 'Connections', icon: LinkRoundIcon, activeIcon: ActiveLinkIcon },
  { label: 'Settings', icon: SettingsMinimalisticIcon, activeIcon: SettingsMinimalisticIcon },
] as const;

function initialsFor(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'ST';
}

function formatRenewal(date?: string): string {
  if (!date) return 'Needs details';
  return new Intl.DateTimeFormat('en', { month: 'short', day: '2-digit', timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
}

const billingCycles = ['weekly', 'monthly', 'quarterly', 'annually'];
const isComplete = (item: Subscription) => Boolean(item.serviceName.trim()) && item.serviceName !== 'Not found' &&
  billingCycles.includes(item.billingFrequency || '') && /^\d{4}-\d{2}-\d{2}$/.test(item.renewalOrEndDate || '');

function projectedAnnualUsd(item: SavedSubscription, usdRates: Record<string, number>): number | null {
  const parsed = parseSavedAmount(item.amount);
  if (!parsed) return null;
  const multiplier = ({ weekly: 52, monthly: 12, quarterly: 4, annually: 1 } as Record<string, number>)[item.billingFrequency || ''];
  const usdRate = usdRates[parsed.currency];
  return multiplier && Number.isFinite(usdRate) ? parsed.amount * multiplier * usdRate : null;
}

function formatUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function DashboardClient({
  user,
  autoStart,
}: {
  user: DashboardUser;
  autoStart: boolean;
}) {
  const [view, setView] = useState<View>(autoStart ? 'scanning' : 'idle');
  const [profile, setProfile] = useState<DashboardUser>(user);
  const [job, setJob] = useState<JobResponse | null>(null);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [pendingCandidates, setPendingCandidates] = useState<Subscription[]>([]);
  const [cancellations, setCancellations] = useState<Subscription[]>([]);
  const [cancellationSaving, setCancellationSaving] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const [error, setError] = useState('');
  const [screen, setScreen] = useState<Screen>(autoStart ? 'Needs review' : 'Overview');
  const [saved, setSaved] = useState<SavedSubscription[]>([]);
  const [manualOpen, setManualOpen] = useState(false);
  const [editingSubscription, setEditingSubscription] = useState<SavedSubscription | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SavedSubscription | null>(null);
  const [openRowMenu, setOpenRowMenu] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState('');
  const [loadError, setLoadError] = useState('');
  const [ready, setReady] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'monthly' | 'annually' | 'trial'>('all');
  const [libraryQuery, setLibraryQuery] = useState('');
  const [renewalWindow, setRenewalWindow] = useState<3 | 7 | 14>(14);
  const [reminderSaving, setReminderSaving] = useState<string | null>(null);
  const [usdRates, setUsdRates] = useState<Record<string, number>>({ USD: 1 });
  const [ratesLoading, setRatesLoading] = useState(false);
  const [ratesUnavailable, setRatesUnavailable] = useState(false);
  const confirmLock = useRef(false);
  const latestJob = useRef<JobResponse | null>(null);
  const handleProfileChange = useCallback((next: DashboardUser) => setProfile(next), []);
  const handleSettingsNotice = useCallback((message: string, isError = false) => {
    if (isError) { setSaveNotice(''); setLoadError(message); }
    else { setLoadError(''); setSaveNotice(message); }
  }, []);

  useEffect(() => {
    if (!saveNotice && !loadError) return;
    const timeout = window.setTimeout(() => {
      setSaveNotice('');
      setLoadError('');
    }, 3200);
    return () => window.clearTimeout(timeout);
  }, [saveNotice, loadError]);

  useEffect(() => {
    if (!openRowMenu) return;
    const closeMenu = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(`[data-row-menu="${CSS.escape(openRowMenu)}"]`)) return;
      setOpenRowMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpenRowMenu(null); };
    document.addEventListener('pointerdown', closeMenu);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeMenu);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [openRowMenu]);

  const refreshSaved = useCallback(async () => {
    const response = await fetch('/api/subscriptions', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Unable to load subscriptions.');
    setSaved(data.subscriptions as SavedSubscription[]);
    setLoadError('');
  }, []);

  const refreshCandidates = useCallback(async () => {
    const response = await fetch('/api/review-candidates', { cache: 'no-store' });
    const data = await response.json() as { candidates?: Subscription[]; error?: string };
    if (!response.ok) throw new Error(data.error || 'Unable to load new Gmail findings.');
    const all = data.candidates ?? [];
    const candidates = all.filter((item) => item.tag !== 'cancellation');
    setCancellations(all.filter((item) => item.tag === 'cancellation'));
    setPendingCandidates(candidates);
    return candidates;
  }, []);

  const selectScreen = (next: Screen) => {
    setScreen(next);
    if (next === 'Subscriptions' || next === 'Reminders') {
      void refreshSaved().catch(() => setLoadError('Unable to load saved subscriptions. Refresh to retry.'));
    }
    if (next === 'Needs review') {
      void refreshCandidates().then((candidates) => {
        if ((view === 'idle' || view === 'confirmed') && candidates.length) { setSubscriptions(candidates); setJob(null); setView('review'); }
      }).catch(() => setLoadError('Unable to load new Gmail findings. Refresh to retry.'));
    }
  };

  const startScan = useCallback(async () => {
    setScreen('Needs review');
    setView('scanning');
    setError('');
    setSubscriptions([]);
    latestJob.current = null;
    setJob({
      jobId: '', total: 0, processed: 0, percentage: 2, stage: 'finding',
      detail: 'Connecting securely to Gmail', results: [],
    });
    try {
      const response = await fetch('/api/extraction/start', { method: 'POST' });
      const data = (await response.json()) as JobResponse & { error?: string };
      if (response.status === 409 && data.reconnectUrl) {
        window.location.assign(data.reconnectUrl);
        return;
      }
      if (!response.ok) throw new Error(data.error || 'Unable to start the Gmail scan.');
      setJob(data);
      latestJob.current = data;
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : 'Unable to start the Gmail scan.');
      setView('error');
    }
  }, []);

  useEffect(() => {
    let active = true;
    const restore = async () => {
      try {
        // Reminders arrive in the user's own daytime. If this fails, the next visit tries again.
        void fetch('/api/reminders/time-zone', {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        }).catch(() => undefined);
        const latest = autoStart ? null : fetch('/api/extraction/latest', { cache: 'no-store' })
          .then(async (response) => response.ok ? (await response.json()).job as JobResponse | null : null).catch(() => null);
        await Promise.all([refreshSaved(), refreshCandidates()]);
        const unfinished = await latest;
        if (!active) return;
        if (unfinished) {
          setJob(unfinished);
          latestJob.current = unfinished;
          setSubscriptions(unfinished.results);
          setError(unfinished.stage === 'failed' ? unfinished.error || unfinished.detail : '');
          setView(['completed', 'cancelled', 'failed'].includes(unfinished.stage) ? 'review' : 'scanning');
        }
      } catch { if (active) setLoadError('Unable to load saved subscriptions. Refresh to retry.'); }
      if (!active) return;
      setReady(true);
      if (autoStart) { window.history.replaceState(null, '', '/dashboard'); void startScan(); }
    };
    void restore();
    return () => { active = false; };
  }, [autoStart, refreshCandidates, refreshSaved, startScan]);

  useEffect(() => {
    // A background tab doesn't poll. It refreshes as soon as the user comes back to it.
    const refresh = () => {
      if (document.hidden) return;
      void refreshCandidates().then((candidates) => {
        if (screen === 'Needs review' && view === 'idle' && candidates.length) {
          setSubscriptions(candidates); setJob(null); setView('review');
        }
      }).catch(() => undefined);
    };
    const poll = setInterval(refresh, 15_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(poll); document.removeEventListener('visibilitychange', refresh); };
  }, [refreshCandidates, screen, view]);

  const savedCurrencyKey = [...new Set(saved.map((item) => parseSavedAmount(item.amount)?.currency).filter((currency): currency is string => Boolean(currency && currency !== 'USD')))].sort().join(',');
  useEffect(() => {
    if (!savedCurrencyKey) {
      setUsdRates({ USD: 1 });
      setRatesLoading(false);
      setRatesUnavailable(false);
      return;
    }
    const controller = new AbortController();
    setRatesLoading(true);
    setRatesUnavailable(false);
    void fetch(`/api/exchange-rates?currencies=${encodeURIComponent(savedCurrencyKey)}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json() as { rates?: Record<string, number>; error?: string };
        if (!response.ok || !data.rates) throw new Error(data.error || 'Dollar conversion rates are unavailable.');
        setUsdRates({ USD: 1, ...data.rates });
      })
      .catch((cause) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
        setRatesUnavailable(true);
      })
      .finally(() => { if (!controller.signal.aborted) setRatesLoading(false); });
    return () => controller.abort();
  }, [savedCurrencyKey]);

  useEffect(() => {
    if (view !== 'scanning' || !job?.jobId) return;
    let active = true;
    let pollFailures = 0;
    let nextPoll: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const response = await fetch(`/api/extraction/status/${job.jobId}`, { cache: 'no-store' });
        const data = (await response.json()) as JobResponse & { error?: string };
        if (!response.ok) throw new Error(data.error || 'Unable to read scan progress.');
        if (!active) return;
        pollFailures = 0;
        setJob(data);
        latestJob.current = data;
        setSubscriptions(data.results);
        setError('');
        if (data.stage === 'completed' || data.stage === 'cancelled') {
          setView('review');
        } else if (data.stage === 'confirmed') {
          setView('confirmed');
        } else if (data.stage === 'failed') {
          setError(data.error || data.detail);
          setView(data.results.length ? 'review' : 'error');
        } else {
          nextPoll = setTimeout(() => void poll(), 900);
        }
      } catch (pollError) {
        if (!active) return;
        if (++pollFailures < 3) {
          nextPoll = setTimeout(() => void poll(), 1500 * pollFailures);
          return;
        }
        setError(pollError instanceof Error ? pollError.message : 'The scan stopped unexpectedly.');
        setView(latestJob.current?.results.length ? 'review' : 'error');
      }
    };
    void poll();
    return () => {
      active = false;
      if (nextPoll) clearTimeout(nextPoll);
    };
  }, [job?.jobId, view]);

  const cancelScan = async () => {
    if (!job?.jobId || cancelling) return;
    setCancelling(true);
    try {
      const response = await fetch(`/api/extraction/cancel/${encodeURIComponent(job.jobId)}`, { method: 'POST' });
      const data = (await response.json()) as JobResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || 'Unable to cancel the scan.');
      setJob(data);
      latestJob.current = data;
      setSubscriptions(data.results);
      setError('');
      setView('review');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to cancel the scan.');
    } finally {
      setCancelling(false);
    }
  };

  const updateSubscription = (index: number, field: keyof Subscription, value: string) => {
    setSubscriptions((current) => current.map((item, itemIndex) =>
      itemIndex === index ? { ...item, [field]: value } : item,
    ));
  };

  const confirmSubscriptions = async () => {
    const isWebhookReview = subscriptions.length > 0 && subscriptions.every((item) => Boolean(item.candidateId));
    if ((!job?.jobId && !isWebhookReview) || confirmLock.current) return;
    confirmLock.current = true;
    setConfirming(true);
    const complete = subscriptions.filter(isComplete);
    const remaining = subscriptions.filter((item) => !isComplete(item));
    if (!complete.length) {
      setError('Add a merchant, billing cycle and renewal date to at least one subscription.');
      setView('review');
      confirmLock.current = false;
      setConfirming(false);
      return;
    }
    try {
      const response = await fetch(isWebhookReview ? '/api/review-candidates/confirm' : '/api/extraction/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId: job?.jobId, subscriptions: complete }),
      });
      const data = (await response.json()) as JobResponse & { error?: string; savedSubscriptions: SavedSubscription[] };
      if (!response.ok) throw new Error(data.error || 'Unable to confirm subscriptions.');
      if (!isWebhookReview) setJob(data);
      setSaved(data.savedSubscriptions);
      setPendingCandidates((current) => current.filter((item) => !complete.some((savedItem) => savedItem.emailId === item.emailId)));
      setError('');
      setSubscriptions(remaining);
      setSavedCount(complete.length);
      if (remaining.length) setSaveNotice(`${complete.length} saved. Add the missing details to save the rest.`);
      setView(remaining.length ? 'review' : 'confirmed');
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : 'Unable to confirm subscriptions.');
      setView('review');
    } finally {
      confirmLock.current = false;
      setConfirming(false);
    }
  };

  const removeReviewItem = async (subscription: Subscription, index: number) => {
    if (!subscription.candidateId) {
      setSubscriptions((current) => current.filter((_, itemIndex) => itemIndex !== index));
      setPendingCandidates((current) => current.filter((item) => item.emailId !== subscription.emailId));
      // Otherwise it would come back after a refresh.
      void fetch('/api/extraction/dismiss', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jobId: job?.jobId, emailId: subscription.emailId }),
      }).catch(() => undefined);
      return;
    }
    try {
      const response = await fetch(`/api/review-candidates/${encodeURIComponent(subscription.candidateId)}/dismiss`, { method: 'POST' });
      if (!response.ok) throw new Error('Unable to dismiss this finding.');
      setSubscriptions((current) => current.filter((item) => item.candidateId !== subscription.candidateId));
      setPendingCandidates((current) => current.filter((item) => item.candidateId !== subscription.candidateId));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to dismiss this finding.'); }
  };

  const answerCancellation = async (finding: Subscription, target: SavedSubscription, remove: boolean) => {
    if (cancellationSaving || !finding.candidateId) return;
    setCancellationSaving(finding.candidateId);
    try {
      const response = await fetch(`/api/review-candidates/${encodeURIComponent(finding.candidateId)}/${remove ? 'remove-subscription' : 'dismiss'}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscriptionId: target.id }),
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Unable to save your answer. Please retry.');
      setCancellations((current) => current.filter((item) => item.candidateId !== finding.candidateId));
      if (remove) setSaved((current) => current.filter((item) => item.id !== target.id));
      setLoadError('');
      setSaveNotice(remove ? `${target.serviceName} removed.` : `${target.serviceName} kept.`);
    } catch (cause) { setLoadError(cause instanceof Error ? cause.message : 'Unable to save your answer. Please retry.'); }
    finally { setCancellationSaving(null); }
  };

  const scanProgress = (() => {
    if (view === 'scanning') {
      const percentage = job?.percentage ?? 2;
      const scanTitles: Partial<Record<JobResponse['stage'], string>> = {
        finding: 'Connecting to Gmail',
        reading: 'Extracting emails',
        classifying: 'Reviewing emails',
      };
      const scanTitle = scanTitles[job?.stage ?? 'finding'] ?? 'Finding your subscriptions';
      return (
        <section className={styles.scanState} aria-live="polite" aria-labelledby="scan-title">
          <div className={styles.scanIcon} aria-hidden="true"><RestartIcon /></div>
          <p className={styles.progressValue}>{percentage}%</p>
          <h2 id="scan-title">{scanTitle}</h2>
          <p className={styles.scanDetail}>{job?.detail || 'Connecting securely to Gmail'}</p>
          <div className={styles.progressTrack} role="progressbar" aria-label="Gmail scan progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage}>
            <span style={{ width: `${percentage}%` }} />
          </div>
          <p className={styles.currentTask}>
            {job?.total ? `${job.processed} of ${job.total} emails processed` : 'Finding subscription-related emails in your inbox.'}
          </p>
          <button className={styles.cancelScanButton} type="button" disabled={cancelling || !job?.jobId} onClick={() => void cancelScan()}>
            {cancelling ? 'Cancelling…' : 'Cancel scan'}
          </button>
        </section>
      );
    }
    return null;
  })();

  const completeCount = subscriptions.filter(isComplete).length;
  /** Asked only when saving could either update something or add a second copy. */
  const saveChoice = (subscription: Subscription, index: number) => {
    const match = findSavedMatch(saved, subscription);
    if (match?.source === 'gmail' && match.sourceId === subscription.emailId) return <p className={styles.reviewNote}>Already saved. Confirming updates it with these details.</p>;
    const repeated = subscriptions.some((item, itemIndex) => itemIndex !== index && sameMerchant(item.serviceName, subscription.serviceName));
    if (!match && !repeated) return null;
    return <label className={styles.reviewNote}>
      <span>{match ? `You already have ${match.serviceName}.` : `${subscription.serviceName} was found more than once.`}</span>
      <select disabled={view === 'scanning' || confirming} value={subscription.saveAs ?? ''} onChange={(event) => updateSubscription(index, 'saveAs', event.target.value)}>
        <option value="">{match ? 'Update it with these details' : 'Save as one subscription'}</option><option value="new">Keep as a separate subscription</option>
      </select>
    </label>;
  };

  const content = (() => {
    if (view === 'scanning' && !subscriptions.length) return scanProgress;
    if (view === 'review' || view === 'scanning') {
      const isScanning = view === 'scanning';
      const webhookReview = !job && subscriptions.some((item) => Boolean(item.candidateId));
      const canConfirm = webhookReview || job?.stage === 'completed' || job?.stage === 'failed' || job?.stage === 'cancelled';
      const incomplete = Boolean(job?.skippedEmails || job?.stage === 'failed' || job?.stage === 'cancelled' || error);
      return (
        <section className={styles.reviewState} aria-labelledby="review-title">
          {isScanning ? <div className={styles.liveProgress}>{scanProgress}</div> : null}
          <div className={styles.reviewHeader}>
            <div>
              <p className={styles.sectionLabel}>{isScanning ? 'Found so far' : webhookReview ? 'New Gmail finding' : job?.stage === 'cancelled' ? 'Scan cancelled' : incomplete ? 'Scan incomplete' : 'Scan complete'}</p>
              <h2 id="review-title">{isScanning ? 'Subscriptions found' : webhookReview ? 'Review new subscriptions' : 'Review your subscriptions'}</h2>
              <p>{isScanning ? 'Results appear as emails are reviewed. You can edit them once the scan stops.' : webhookReview ? 'New Updates emails were checked by AI. Confirm the subscriptions you want saved, or dismiss them.' : 'Review the details found in your emails. Projected dates use the trial length or billing cycle. You can edit any field.'}</p>
            </div>
            <span className={styles.resultCount}>{subscriptions.length} found</span>
          </div>

          {incomplete ? (
            <p className={styles.scanWarning} role="status">
              {job?.stage === 'cancelled' ? 'The scan was cancelled. ' : error ? error + ' ' : (job?.skippedEmails ?? 0) + ' emails couldn’t be reviewed. '}
              {subscriptions.length ? 'Your findings are still shown below.' : 'No subscriptions were identified in the emails reviewed.'}
              {!isScanning && canConfirm && subscriptions.length ? ' You can edit and confirm these now.' : ''}
            </p>
          ) : null}

          {subscriptions.length ? (
            <div className={styles.subscriptionList}>
              {subscriptions.map((subscription, index) => (
                <article className={styles.subscriptionCard} key={subscription.emailId}>
                  <div className={styles.subscriptionIdentity}>
                    <span className={styles.serviceMark} aria-hidden="true">{subscription.serviceName.slice(0, 1).toUpperCase()}</span>
                    <label>
                      <span>Merchant</span>
                      <input disabled={isScanning || confirming} placeholder="Not found in email" value={subscription.serviceName === 'Not found' ? '' : subscription.serviceName} onChange={(event) => updateSubscription(index, 'serviceName', event.target.value)} />
                    </label>
                  </div>
                  <label>
                    <span>Cost</span>
                    <input disabled={isScanning || confirming} placeholder="Not found in email" value={subscription.amount ?? ''} onChange={(event) => updateSubscription(index, 'amount', event.target.value)} />
                  </label>
                  <label>
                    <span>Billing cycle</span>
                    <select disabled={isScanning || confirming} value={billingCycles.includes(subscription.billingFrequency || '') ? subscription.billingFrequency : 'Not found'} onChange={(event) => updateSubscription(index, 'billingFrequency', event.target.value)}>
                      <option value="Not found">Not found</option><option value="monthly">Monthly</option><option value="annually">Annually</option><option value="weekly">Weekly</option><option value="quarterly">Quarterly</option>
                    </select>
                  </label>
                  <label>
                    <span>{subscription.tag === 'trial' ? 'Trial ends' : 'Next renewal'}{subscription.renewalEstimate && subscription.renewalEstimate.date === subscription.renewalOrEndDate ? ' · Projected' : ''}</span>
                    <input type="date" disabled={isScanning || confirming} value={subscription.renewalOrEndDate ?? ''} onChange={(event) => updateSubscription(index, 'renewalOrEndDate', event.target.value)} />
                  </label>
                  <button disabled={isScanning || confirming} className={styles.removeButton} type="button" aria-label={`Remove ${subscription.serviceName}`} onClick={() => void removeReviewItem(subscription, index)}>
                    <TrashBinMinimalisticIcon aria-hidden="true" />
                  </button>
                  {!isScanning && !isComplete(subscription) ? <p className={styles.reviewNote}>Add the missing merchant, billing cycle or date to save this one.</p> : null}
                  {lastSeenIfOld(subscription) ? <p className={styles.reviewNote}>May be old: the last email was from {lastSeenIfOld(subscription)}. Remove it if you no longer pay for this.</p> : null}
                  {saveChoice(subscription, index)}
                  <details className={styles.emailEvidence}>
                    <summary>What AI found in this email</summary>
                    <p className={styles.sourceEmail}>{subscription.subject} · {subscription.from}</p>
                    {subscription.merchantInference ? <p>{subscription.merchantInference}</p> : null}
                    {subscription.renewalEstimate ? <p>{subscription.renewalEstimate.explanation}{subscription.renewalEstimate.date !== subscription.renewalOrEndDate ? ' You edited the calculated date.' : ''}</p> : null}
                    <dl>
                      {([
                        ['status', 'Active-status evidence'],
                        ['serviceName', 'Merchant'],
                        ['amount', 'Cost'],
                        ['billingFrequency', 'Billing cycle'],
                        ['renewalOrEndDate', subscription.tag === 'trial' ? 'Trial ends' : 'Next renewal'],
                      ] as const).map(([field, label]) => (
                        <div key={field}>
                          <dt>{label}</dt>
                          <dd>{subscription.evidence?.[field] || (field === 'renewalOrEndDate' && subscription.renewalEstimate ? 'Calculated from the email details, as explained above.' : 'Not stated clearly in this email.')}</dd>
                        </div>
                      ))}
                    </dl>
                    <p>Original email excerpts stay unchanged when you edit the fields above.</p>
                  </details>
                </article>
              ))}
            </div>
          ) : (
            <div className={styles.noResults}>
              <LetterIcon aria-hidden="true" />
              <h3>{incomplete ? 'No subscriptions found in the reviewed emails' : 'No active subscriptions found'}</h3>
              <p>You can scan again later or add a subscription manually.</p>
            </div>
          )}

          {!isScanning ? <div className={styles.reviewActions}>
            {!canConfirm && job?.jobId ? <button className={styles.secondaryButton} type="button" onClick={() => { setError(''); setView('scanning'); }}>Resume status updates</button> : null}
            <button disabled={confirming} className={styles.secondaryButton} type="button" onClick={() => void startScan()}><RestartIcon aria-hidden="true" /><span>Scan again</span></button>
            {subscriptions.length && canConfirm ? <button disabled={confirming} className={styles.confirmButton} type="button" onClick={() => void confirmSubscriptions()}><CheckCircleIcon aria-hidden="true" /><span>{confirming ? 'Saving…' : completeCount && completeCount < subscriptions.length ? `Confirm ${completeCount} of ${subscriptions.length}` : 'Confirm subscriptions'}</span></button> : null}
          </div> : null}
        </section>
      );
    }

    if (view === 'confirmed') {
      return (
        <section className={styles.emptyState} aria-labelledby="confirmed-title">
          <div className={styles.successIcon} aria-hidden="true"><CheckCircleIcon /></div>
          <h2 id="confirmed-title">Subscriptions confirmed</h2>
          <p className={styles.emptyDescription}>{savedCount} {savedCount === 1 ? 'subscription is' : 'subscriptions are'} ready in SubTrack.</p>
          <button className={styles.connectButton} type="button" onClick={() => setScreen('Subscriptions')}>View subscriptions</button>
        </section>
      );
    }

    if (view === 'error') {
      return (
        <section className={styles.emptyState} aria-labelledby="error-title">
          <div className={styles.errorIcon} aria-hidden="true"><DangerCircleIcon /></div>
          <h2 id="error-title">{job?.errorCode?.startsWith('AI_') ? 'Email analysis paused' : job?.errorCode === 'GMAIL_RECONNECT' ? 'Reconnect Gmail' : 'Email scan paused'}</h2>
          <p className={styles.emptyDescription}>{error || 'Check your connection and try again.'}</p>
          {job?.reconnectUrl
            ? <a className={styles.connectButton} href={job.reconnectUrl}>Reconnect Gmail</a>
            : <button className={styles.connectButton} type="button" onClick={() => void startScan()}><RestartIcon aria-hidden="true" /><span>Retry scan</span></button>}
        </section>
      );
    }

    return (
      <section className={styles.emptyState} aria-labelledby="empty-state-title">
        <div className={styles.mailIcon} aria-hidden="true"><LetterIcon /></div>
        <h2 id="empty-state-title">No subscriptions yet</h2>
        <p className={styles.emptyDescription}>Connect an inbox from Connections to extract subscriptions, or add one manually.</p>
        <button className={styles.connectButton} type="button" onClick={() => setScreen('Connections')}><LinkRoundIcon aria-hidden="true" /><span>Open connections</span></button>
      </section>
    );
  })();

  const openCancellations = cancellations.flatMap((finding) => {
    const target = findSavedMatch(saved, { ...finding, emailId: '' });
    return target ? [{ finding, target }] : [];
  });
  // Live monitoring and a scan can find the same email. It is one thing to review.
  const otherCandidates = job ? pendingCandidates.filter((item) => !subscriptions.some((shown) => shown.emailId === item.emailId)) : pendingCandidates;
  const reviewCount = openCancellations.length + otherCandidates.length + (job ? (view === 'scanning' ? Math.max(1, subscriptions.length) : view === 'review' ? subscriptions.length : 0) : 0);
  const openManual = () => {
    setSaveNotice('');
    setEditingSubscription(null);
    setManualOpen(true);
  };
  const openEdit = (subscription: SavedSubscription) => {
    setSaveNotice('');
    setOpenRowMenu(null);
    setEditingSubscription(subscription);
    setManualOpen(true);
  };
  const filteredSaved = saved.filter((item) => {
    const matchesFilter = libraryFilter === 'all' || (libraryFilter === 'trial' ? item.tag === 'trial' : item.billingFrequency === libraryFilter);
    return matchesFilter && item.serviceName.toLowerCase().includes(libraryQuery.trim().toLowerCase());
  });
  const toggleReminder = async (item: SavedSubscription) => {
    if (reminderSaving) return;
    setReminderSaving(item.id);
    setLoadError('');
    try {
      const response = await fetch(`/api/subscriptions/${encodeURIComponent(item.id)}/reminder`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: !item.reminderEnabled }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to update the reminder.');
      setSaved((current) => current.map((savedItem) => savedItem.id === item.id ? data.subscription : savedItem));
    } catch (cause) { setLoadError(cause instanceof Error ? cause.message : 'Unable to update the reminder.'); }
    finally { setReminderSaving(null); }
  };
  const exportSubscriptions = () => {
    const quote = (value?: string) => `"${String(value || '').replaceAll('"', '""')}"`;
    const csv = ['Merchant,Frequency,Amount,Next renewal,Source', ...filteredSaved.map((item) =>
      [item.serviceName, item.billingFrequency, item.amount, item.renewalOrEndDate, item.source].map(quote).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'subtrack-subscriptions.csv'; link.click(); URL.revokeObjectURL(url);
  };
  const pricedSubscriptions = saved.filter((item) => Boolean(parseSavedAmount(item.amount)));
  const annualAmounts = saved.map((item) => projectedAnnualUsd(item, usdRates)).filter((value): value is number => value !== null);
  const annualTotal = annualAmounts.reduce((total, value) => total + value, 0);
  const totalsPending = ratesLoading && Boolean(savedCurrencyKey);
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
  const overviewContent = (
    <section className={styles.overview} aria-label="Subscription overview">
      <div className={styles.spendingCard}>
        <div className={styles.spendingCopy}>
          <div className={styles.spendingHeadlines} aria-label={`${monthlyTotalText} monthly spent; ${annualTotalText} yearly projected`}>
            <p><strong>{monthlyTotalText}</strong><span> monthly spent</span></p>
            <p><strong>{annualTotalText}</strong><span> yearly projected</span></p>
          </div>
          <p>{attentionText({ toReview: reviewCount, withoutReminder: missingReminders, uncountedCosts: saved.length - pricedSubscriptions.length })}</p>
          {!saved.length ? <button className={styles.connectButton} type="button" onClick={() => setScreen('Connections')}><LinkRoundIcon aria-hidden="true" />Open connections</button> : null}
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
              <button disabled={reminderSaving === item.id || !item.renewalOrEndDate} className={item.reminderEnabled ? styles.reminderOn : styles.reminderOff} type="button" onClick={() => void toggleReminder(item)}>{reminderSaving === item.id ? 'Saving…' : item.reminderEnabled ? 'Reminder on' : 'Set reminder'}</button>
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
  const savedContent = (
    <section className={styles.library} aria-labelledby="saved-title">
      <div className={styles.libraryHeading}>
        <div><p className={styles.sectionLabel}>Library</p><h2 id="saved-title">{screen === 'Reminders' ? 'Renewal dates' : 'All subscriptions'}</h2>{screen !== 'Reminders' ? <p>Everything SubTrack has confidently identified as recurring.</p> : null}</div>
        <div className={styles.libraryActions}><button className={styles.secondaryButton} type="button" disabled={!filteredSaved.length} onClick={exportSubscriptions}><DownloadMinimalisticIcon aria-hidden="true" />Export</button><button className={styles.confirmButton} type="button" onClick={openManual}><AddIcon aria-hidden="true" />Add manually</button></div>
      </div>
      {screen === 'Reminders' ? <p className={styles.scanWarning}>Renewal dates are saved here. Email and push reminders aren’t enabled yet.</p> : null}
      {reviewCount ? <button className={styles.reviewNotice} type="button" onClick={() => setScreen('Needs review')}><span className={styles.reviewBadge}>{view === 'scanning' ? '1' : reviewCount}</span><span>{view === 'scanning' ? 'Gmail scan in progress' : 'Gmail scan ready for review'}</span><span>View review →</span></button> : null}
      <div className={styles.libraryTableShell}>
        <div className={styles.libraryToolbar}>
          <div className={styles.filterTabs} aria-label="Filter subscriptions">{([
            ['all', 'All'], ['monthly', 'Monthly'], ['annually', 'Yearly'], ['trial', 'Trials'],
          ] as const).map(([value, label]) => <button type="button" aria-pressed={libraryFilter === value} className={libraryFilter === value ? styles.activeFilter : styles.filterButton} onClick={() => setLibraryFilter(value)} key={value}>{label}</button>)}</div>
          <label className={styles.librarySearch}><MagnifierIcon aria-hidden="true" /><span className={styles.srOnly}>Search saved subscriptions</span><input value={libraryQuery} onChange={(event) => setLibraryQuery(event.target.value)} placeholder="Search subscriptions" /></label>
        </div>
        {filteredSaved.length ? <div className={styles.libraryTable} role="table" aria-label="Saved subscriptions">
          <div className={styles.tableHeader} role="row"><span role="columnheader">Subscription</span><span role="columnheader">Billing</span><span role="columnheader">Amount</span><span role="columnheader">Next renewal</span><span role="columnheader">Reminder</span><span /></div>
          {filteredSaved.map((item) => <div className={styles.tableRow} role="row" key={item.id}>
            <div className={styles.tableSubscription} role="cell"><span className={styles.serviceMark} aria-hidden="true">{initialsFor(item.serviceName).slice(0, 1)}</span><span><strong>{item.serviceName}</strong><small>{item.source === 'manual' ? 'Added manually' : item.tag === 'trial' ? 'Trial' : 'From Gmail'}</small></span></div>
            <span role="cell">{({ weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', annually: 'Yearly' } as Record<string, string>)[item.billingFrequency || ''] || 'Needs details'}</span>
            <strong role="cell">{item.amount || '—'}</strong><span role="cell">{formatRenewal(item.renewalOrEndDate)}</span>
            <span role="cell"><button disabled={reminderSaving === item.id || !item.renewalOrEndDate} className={item.reminderEnabled ? styles.reminderOn : styles.reminderOff} type="button" onClick={() => void toggleReminder(item)}>{reminderSaving === item.id ? 'Saving…' : item.reminderEnabled ? 'Reminder on' : 'Set reminder'}</button></span>
            <div className={styles.rowMenuWrap} data-row-menu={item.id}>
              <button className={styles.rowMenu} type="button" aria-haspopup="menu" aria-expanded={openRowMenu === item.id} aria-label={`More options for ${item.serviceName}`} onClick={() => setOpenRowMenu((current) => current === item.id ? null : item.id)}><MenuDotsIcon aria-hidden="true" /></button>
              {openRowMenu === item.id ? <div className={styles.rowMenuPopover} role="menu">
                <button type="button" role="menuitem" onClick={() => openEdit(item)}><PenNewSquareIcon aria-hidden="true" /><span>Edit</span></button>
                <button className={styles.deleteMenuItem} type="button" role="menuitem" onClick={() => { setOpenRowMenu(null); setDeleteTarget(item); }}><TrashBinMinimalisticIcon aria-hidden="true" /><span>Delete</span></button>
              </div> : null}
            </div>
          </div>)}
        </div> : <div className={styles.noResults}><CardIcon aria-hidden="true" /><h3>{saved.length ? 'No matching subscriptions' : 'No saved subscriptions yet'}</h3>{!saved.length ? <button className={styles.connectButton} type="button" onClick={openManual}>Add manually</button> : null}</div>}
      </div>
      {view === 'idle' ? <button className={styles.connectButton} type="button" onClick={() => setScreen('Connections')}><LinkRoundIcon aria-hidden="true" />Open connections</button> : view === 'confirmed' ? <button className={styles.secondaryButton} type="button" onClick={() => void startScan()}><RestartIcon aria-hidden="true" />Scan Gmail again</button> : null}
    </section>
  );

  const cancellationNotices = openCancellations.map(({ finding, target }) => <section className={styles.cancellationNotice} key={finding.candidateId} aria-label={`${target.serviceName} may be cancelled`}>
    <div><strong>{target.serviceName} looks cancelled</strong><p>A cancellation email arrived on {new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric' }).format(new Date(finding.timestamp))}: “{finding.subject}”. Remove it from SubTrack?</p></div>
    <div className={styles.connectionActions}>
      <button className={styles.secondaryButton} type="button" disabled={Boolean(cancellationSaving)} onClick={() => void answerCancellation(finding, target, false)}>Keep it</button>
      <button className={styles.disconnectButton} type="button" disabled={Boolean(cancellationSaving)} onClick={() => void answerCancellation(finding, target, true)}>{cancellationSaving === finding.candidateId ? 'Saving…' : 'Remove it'}</button>
    </div>
  </section>);

  const mainContent = !ready ? <p role="status">Loading your workspace…</p> : screen === 'Needs review'
    ? view === 'idle' ? openCancellations.length ? null : <section className={styles.emptyState}><h2>Nothing to review yet</h2><p className={styles.emptyDescription}>New findings from connected inboxes will appear here.</p></section> : content
    : screen === 'Overview' ? saved.length ? overviewContent : content
      : screen === 'Subscriptions' ? savedContent
        : screen === 'Reminders' ? <RemindersPanel subscriptions={saved} savingId={reminderSaving} onToggle={toggleReminder} onOpenConnections={() => setScreen('Connections')} />
          : screen === 'Connections' ? <ConnectionsPanel />
            : <SettingsPanel user={profile} onProfileChange={handleProfileChange} onSubscriptionsCleared={() => setSaved([])} onNotify={handleSettingsNotice} />;

  return (
    <div className={styles.dashboardShell}>
      {loadError || saveNotice ? <div className={`${styles.toastNotice} ${loadError ? styles.toastError : styles.toastSuccess}`} role={loadError ? 'alert' : 'status'} aria-live={loadError ? 'assertive' : 'polite'}>{loadError || saveNotice}</div> : null}
      <aside className={styles.sidebar} aria-label="Primary navigation">
        <div className={styles.sidebarTop}>
          <div className={styles.brandRow}>
            <Image
              className={styles.brandLogo}
              src="/subtrack-logo-dark.png"
              alt="SubTrack"
              width={1616}
              height={367}
              priority
            />
          </div>
          <nav className={styles.navigation}>
            <p>Workspace</p>
            {workspaceNavigation.map((item) => {
              const active = screen === item.label;
              const Icon = active ? item.activeIcon : item.icon;
              return <button type="button" className={active ? styles.activeNavItem : styles.navItem} aria-current={active ? 'page' : undefined} aria-label={item.label + (item.label === 'Needs review' && reviewCount ? ` (${reviewCount} pending)` : '')} onClick={() => selectScreen(item.label)} key={item.label}><Icon aria-hidden="true" /><span>{item.label}</span>{item.label === 'Needs review' && reviewCount ? <span className={styles.reviewBadge} aria-hidden="true">{reviewCount > 99 ? '99+' : reviewCount}</span> : null}</button>;
            })}
            <p className={styles.accountLabel}>Account</p>
            {accountNavigation.map((item) => {
              const active = screen === item.label;
              const Icon = active ? item.activeIcon : item.icon;
              return <button type="button" className={active ? styles.activeNavItem : styles.navItem} aria-current={active ? 'page' : undefined} onClick={() => selectScreen(item.label)} key={item.label}><Icon aria-hidden="true" /><span>{item.label}</span></button>;
            })}
          </nav>
        </div>
        <div className={styles.userCard}>
          <div className={styles.avatar}>{profile.avatar ? <img src={profile.avatar} alt="" /> : <span>{initialsFor(profile.name)}</span>}</div>
          <span className={styles.userDetails}><strong>{profile.name}</strong><small>{profile.email}</small></span>
          <a className={styles.logoutButton} href="/auth/logout" aria-label="Sign out"><Logout2Icon aria-hidden="true" /></a>
        </div>
      </aside>
      <section className={styles.dashboardArea}>
        <header className={styles.topbar}>
          <div className={styles.topbarTitle}><h1>{screen}</h1>{screen === 'Subscriptions' ? <p>Manage every detected recurring service.</p> : null}</div>
          <div className={styles.topbarActions}>
            <button className={styles.topbarSearch} type="button" aria-label="Search subscriptions"><MagnifierIcon aria-hidden="true" /><span>Search subscriptions</span></button>
            <button className={styles.notificationButton} type="button" aria-label={reviewCount ? `Open review, ${reviewCount} pending` : 'Open review'} onClick={() => setScreen('Needs review')}><BellIcon aria-hidden="true" />{reviewCount ? <span className={styles.notificationDot} /> : null}</button>
            <button disabled={!ready} className={styles.addButton} type="button" aria-label="Add manually" onClick={openManual}><AddIcon aria-hidden="true" /><span>Add manually</span></button>
          </div>
        </header>
        <main className={styles.workspace}>
          {ready && screen === 'Needs review' ? cancellationNotices : null}
          {mainContent}
        </main>
      </section>
      {manualOpen ? <ManualSubscriptionDialog saved={saved} subscription={editingSubscription || undefined} onClose={() => { setManualOpen(false); setEditingSubscription(null); }} onSaved={(subscription) => {
        const wasEditing = Boolean(editingSubscription);
        setSaved((current) => current.some((item) => item.id === subscription.id) ? current.map((item) => item.id === subscription.id ? subscription : item) : [...current, subscription]);
        setManualOpen(false);
        setEditingSubscription(null);
        setScreen('Subscriptions');
        setLoadError('');
        setSaveNotice(subscription.serviceName + (wasEditing ? ' updated.' : ' added.'));
      }} /> : null}
      {deleteTarget ? <DeleteSubscriptionDialog subscription={deleteTarget} onClose={() => setDeleteTarget(null)} onDeleted={(id) => {
        const name = deleteTarget.serviceName;
        setSaved((current) => current.filter((item) => item.id !== id));
        setDeleteTarget(null);
        setLoadError('');
        setSaveNotice(name + ' deleted.');
      }} /> : null}
    </div>
  );
}
