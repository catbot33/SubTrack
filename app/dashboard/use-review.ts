import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { findSavedMatch } from '../../server/subscriptions/merchant';
import type { SavedSubscription } from '../../server/subscriptions/subscription-store';
import { isComplete } from './insights';
import type { JobResponse, Screen, Subscription, View } from './types';

/** Everything that waits for the user's review: Gmail scans, new findings and cancellations. */
export function useReview({ autoStart, screen, setScreen, saved, setSaved, refreshSaved, setSaveNotice, setLoadError }: {
  autoStart: boolean;
  screen: Screen;
  setScreen: (screen: Screen) => void;
  saved: SavedSubscription[];
  setSaved: Dispatch<SetStateAction<SavedSubscription[]>>;
  refreshSaved: () => Promise<void>;
  setSaveNotice: (message: string) => void;
  setLoadError: (message: string) => void;
}) {
  const [view, setView] = useState<View>(autoStart ? 'scanning' : 'idle');
  const [job, setJob] = useState<JobResponse | null>(null);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [pendingCandidates, setPendingCandidates] = useState<Subscription[]>([]);
  const [cancellations, setCancellations] = useState<Subscription[]>([]);
  const [cancellationSaving, setCancellationSaving] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const confirmLock = useRef(false);
  const latestJob = useRef<JobResponse | null>(null);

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

  /** Shows new findings, unless a scan is on screen. */
  const openReview = () => {
    void refreshCandidates().then((candidates) => {
      if ((view === 'idle' || view === 'confirmed') && candidates.length) { setSubscriptions(candidates); setJob(null); setView('review'); }
    }).catch(() => setLoadError('Unable to load new Gmail findings. Refresh to retry.'));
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

  const openCancellations = cancellations.flatMap((finding) => {
    const target = findSavedMatch(saved, { ...finding, emailId: '' });
    return target ? [{ finding, target }] : [];
  });
  // Live monitoring and a scan can find the same email. It is one thing to review.
  const otherCandidates = job ? pendingCandidates.filter((item) => !subscriptions.some((shown) => shown.emailId === item.emailId)) : pendingCandidates;
  const reviewCount = openCancellations.length + otherCandidates.length + (job ? (view === 'scanning' ? Math.max(1, subscriptions.length) : view === 'review' ? subscriptions.length : 0) : 0);

  return {
    view, setView, job, subscriptions, error, setError, ready, confirming, cancelling, savedCount, cancellationSaving, openCancellations, reviewCount,
    openReview, startScan, cancelScan, updateSubscription, confirmSubscriptions, removeReviewItem, answerCancellation,
  };
}

export type Review = ReturnType<typeof useReview>;
