import { CheckCircleIcon, DangerCircleIcon, LetterIcon, LinkRoundIcon, RestartIcon, TrashBinMinimalisticIcon } from '@solar-icons/react/linear';
import { findSavedMatch, sameMerchant } from '../../server/subscriptions/merchant';
import type { SavedSubscription } from '../../server/subscriptions/subscription-store';
import { billingCycles, isComplete, lastSeenIfOld } from './insights';
import type { JobResponse, Screen, Subscription } from './types';
import type { Review } from './use-review';
import shared from './shared.module.css';
import styles from './review.module.css';

/** The scan, its findings and what happened after confirming them. Also shown on the Overview while nothing is saved. */
export function ReviewScreen({ review, saved, setScreen }: { review: Review; saved: SavedSubscription[]; setScreen: (screen: Screen) => void }) {
  const { view, setView, job, subscriptions, error, setError, confirming, cancelling, savedCount, startScan, cancelScan, updateSubscription, confirmSubscriptions, removeReviewItem } = review;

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
            <p className={shared.sectionLabel}>{isScanning ? 'Found so far' : webhookReview ? 'New Gmail finding' : job?.stage === 'cancelled' ? 'Scan cancelled' : incomplete ? 'Scan incomplete' : 'Scan complete'}</p>
            <h2 id="review-title">{isScanning ? 'Subscriptions found' : webhookReview ? 'Review new subscriptions' : 'Review your subscriptions'}</h2>
            <p>{isScanning ? 'Results appear as emails are reviewed. You can edit them once the scan stops.' : webhookReview ? 'New Updates emails were checked by AI. Confirm the subscriptions you want saved, or dismiss them.' : 'Review the details found in your emails. Projected dates use the trial length or billing cycle. You can edit any field.'}</p>
          </div>
          <span className={styles.resultCount}>{subscriptions.length} found</span>
        </div>

        {incomplete ? (
          <p className={shared.scanWarning} role="status">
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
                  <span className={shared.serviceMark} aria-hidden="true">{subscription.serviceName.slice(0, 1).toUpperCase()}</span>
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
          <div className={shared.noResults}>
            <LetterIcon aria-hidden="true" />
            <h3>{incomplete ? 'No subscriptions found in the reviewed emails' : 'No active subscriptions found'}</h3>
            <p>You can scan again later or add a subscription manually.</p>
          </div>
        )}

        {!isScanning ? <div className={shared.reviewActions}>
          {!canConfirm && job?.jobId ? <button className={shared.secondaryButton} type="button" onClick={() => { setError(''); setView('scanning'); }}>Resume status updates</button> : null}
          <button disabled={confirming} className={shared.secondaryButton} type="button" onClick={() => void startScan()}><RestartIcon aria-hidden="true" /><span>Scan again</span></button>
          {subscriptions.length && canConfirm ? <button disabled={confirming} className={shared.confirmButton} type="button" onClick={() => void confirmSubscriptions()}><CheckCircleIcon aria-hidden="true" /><span>{confirming ? 'Saving…' : completeCount && completeCount < subscriptions.length ? `Confirm ${completeCount} of ${subscriptions.length}` : 'Confirm subscriptions'}</span></button> : null}
        </div> : null}
      </section>
    );
  }

  if (view === 'confirmed') {
    return (
      <section className={shared.emptyState} aria-labelledby="confirmed-title">
        <div className={styles.successIcon} aria-hidden="true"><CheckCircleIcon /></div>
        <h2 id="confirmed-title">Subscriptions confirmed</h2>
        <p className={shared.emptyDescription}>{savedCount} {savedCount === 1 ? 'subscription is' : 'subscriptions are'} ready in SubTrack.</p>
        <button className={shared.connectButton} type="button" onClick={() => setScreen('Subscriptions')}>View subscriptions</button>
      </section>
    );
  }

  if (view === 'error') {
    return (
      <section className={shared.emptyState} aria-labelledby="error-title">
        <div className={styles.errorIcon} aria-hidden="true"><DangerCircleIcon /></div>
        <h2 id="error-title">{job?.errorCode?.startsWith('AI_') ? 'Email analysis paused' : job?.errorCode === 'GMAIL_RECONNECT' ? 'Reconnect Gmail' : 'Email scan paused'}</h2>
        <p className={shared.emptyDescription}>{error || 'Check your connection and try again.'}</p>
        {job?.reconnectUrl
          ? <a className={shared.connectButton} href={job.reconnectUrl}>Reconnect Gmail</a>
          : <button className={shared.connectButton} type="button" onClick={() => void startScan()}><RestartIcon aria-hidden="true" /><span>Retry scan</span></button>}
      </section>
    );
  }

  return (
    <section className={shared.emptyState} aria-labelledby="empty-state-title">
      <div className={styles.mailIcon} aria-hidden="true"><LetterIcon /></div>
      <h2 id="empty-state-title">No subscriptions yet</h2>
      <p className={shared.emptyDescription}>Connect an inbox from Connections to extract subscriptions, or add one manually.</p>
      <button className={shared.connectButton} type="button" onClick={() => setScreen('Connections')}><LinkRoundIcon aria-hidden="true" /><span>Open connections</span></button>
    </section>
  );
}

/** Asks what to do about saved subscriptions that a cancellation email mentions. */
export function CancellationNotices({ review }: { review: Review }) {
  const { openCancellations, cancellationSaving, answerCancellation } = review;
  return openCancellations.map(({ finding, target }) => <section className={styles.cancellationNotice} key={finding.candidateId} aria-label={`${target.serviceName} may be cancelled`}>
    <div><strong>{target.serviceName} looks cancelled</strong><p>A cancellation email arrived on {new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric' }).format(new Date(finding.timestamp))}: “{finding.subject}”. Remove it from SubTrack?</p></div>
    <div className={shared.connectionActions}>
      <button className={shared.secondaryButton} type="button" disabled={Boolean(cancellationSaving)} onClick={() => void answerCancellation(finding, target, false)}>Keep it</button>
      <button className={shared.disconnectButton} type="button" disabled={Boolean(cancellationSaving)} onClick={() => void answerCancellation(finding, target, true)}>{cancellationSaving === finding.candidateId ? 'Saving…' : 'Remove it'}</button>
    </div>
  </section>);
}
