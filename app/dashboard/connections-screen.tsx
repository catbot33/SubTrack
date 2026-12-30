import Image from 'next/image';
import { useCallback, useEffect, useState } from 'react';
import { FaWhatsapp } from 'react-icons/fa';
import { gmailHealth, useGmailConnections } from './gmail-status';
import type { GmailConnection } from './gmail-status';
import { getSettings } from './reminder-settings';
import type { ReminderSettings } from './reminder-settings';
import shared from './shared.module.css';
import styles from './connections.module.css';

function GmailStatus({ connection }: { connection: GmailConnection }) {
  switch (gmailHealth(connection)) {
    case 'ok': return 'Scanning complete · Monitoring new emails';
    case 'connecting': return 'Connecting to Gmail…';
    case 'paused': return 'Live monitoring is on hold';
    case 'retrying': return 'Gmail can’t be checked right now · Retrying';
    case 'reconnect': return <>{connection.error || 'Gmail access expired.'} <a href="/auth/google/connect">Reconnect Gmail</a></>;
  }
}

export default function ConnectionsScreen() {
  const [settings, setSettings] = useState<ReminderSettings | null>(null);
  const { connections, error: gmailError } = useGmailConnections();
  const gmailConnections = connections ?? [];
  const [number, setNumber] = useState('');
  const [editing, setEditing] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      setSettings(await getSettings()); setError('');
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load connections.'); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (settings?.latestTest?.status !== 'pending' && settings?.latestTest?.status !== 'sending') return;
    const poll = setInterval(() => void refresh(), 2_000);
    return () => clearInterval(poll);
  }, [refresh, settings?.latestTest?.status]);

  const connect = async (targetNumber = number) => {
    if (saving) return;
    setSaving(true); setError('');
    try {
      const response = await fetch('/api/connections/whatsapp', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ number: targetNumber }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to connect WhatsApp.');
      setNumber(''); setEditing(false);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to connect WhatsApp.'); }
    finally { setSaving(false); }
  };
  const removeNumber = async () => {
    if (saving) return;
    setSaving(true); setError('');
    try {
      const response = await fetch('/api/connections/whatsapp', { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to remove this WhatsApp number.');
      setNumber(''); setEditing(false); setConfirmingRemoval(false);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to remove this WhatsApp number.'); }
    finally { setSaving(false); }
  };
  const status = settings?.latestTest;

  return <section className={styles.connectionsPage} aria-labelledby="connections-title">
    <div className={shared.remindersHeading}><p className={shared.sectionLabel}>Connections</p><h2 id="connections-title">Where reminders arrive.</h2></div>
    {error || gmailError ? <p className={shared.scanWarning} role="alert">{error || gmailError}</p> : null}
    <div className={styles.connectionCards}>
    <article className={styles.gmailCard}>
      <span className={styles.gmailIcon} aria-hidden="true"><Image src="/gmail-logo.svg" alt="" width={28} height={28} /></span>
      <h3>Gmail</h3>
      {gmailConnections.length ? <>
        <p>These inboxes have been scanned and are monitored for future subscription emails.</p>
        <div className={styles.gmailAccounts}>{gmailConnections.map((connection) => <div className={styles.gmailAccount} key={connection.email}>
          <strong>{connection.email}</strong>
          <span><GmailStatus connection={connection} /></span>
        </div>)}</div>
        <a className={`${shared.connectButton} ${styles.connectButton}`} href="/auth/google/connect">Connect another Gmail</a>
      </> : <>
        <p>Connect an inbox to extract subscriptions and monitor future emails. This does not change your SubTrack login.</p>
        <a className={`${shared.connectButton} ${styles.connectButton}`} href="/auth/google/connect">Connect Gmail</a>
      </>}
    </article>
    <article className={styles.whatsappCard}>
      <span className={styles.whatsappIcon} aria-hidden="true"><FaWhatsapp /></span>
      <h3>WhatsApp</h3>
      {settings?.whatsappNumber && !editing ? <>
        <p className={styles.connectedNumber}>{settings.whatsappNumber}</p>
        <p>Used only for renewal reminders you enable.</p>
        {status ? <p className={styles.connectionStatus} role="status">{status.status === 'sent' ? 'Confirmation accepted by WhatsApp.' : status.status === 'unconfirmed' ? 'WhatsApp didn’t confirm this message. It may still arrive. Resend it if it doesn’t.' : status.status === 'failed' ? `WhatsApp rejected the confirmation${status.lastError ? `: ${status.lastError}` : '.'}` : status.status === 'pending' || status.status === 'sending' ? 'Confirmation scheduled—sending shortly.' : ''}</p> : null}
        {confirmingRemoval ? <div className={styles.removeConnectionPrompt} role="group" aria-label="Confirm removing WhatsApp number">
          <p>Remove this number and cancel its pending WhatsApp reminders?</p>
          <div className={`${shared.connectionActions} ${styles.connectionActions}`}><button className={shared.secondaryButton} type="button" disabled={saving} onClick={() => setConfirmingRemoval(false)}>Keep number</button><button className={shared.disconnectButton} type="button" disabled={saving} onClick={() => void removeNumber()}>{saving ? 'Removing…' : 'Remove number'}</button></div>
        </div> : <div className={`${shared.connectionActions} ${styles.connectionActions}`}>
          <button className={`${shared.connectButton} ${styles.connectButton}`} type="button" disabled={saving} onClick={() => void connect(settings.whatsappNumber || '')}>{saving ? 'Scheduling…' : 'Resend confirmation'}</button>
          <button className={shared.secondaryButton} type="button" disabled={saving} onClick={() => { setNumber(settings.whatsappNumber || ''); setEditing(true); }}>Manage number</button>
          <button className={shared.disconnectButton} type="button" disabled={saving} onClick={() => setConfirmingRemoval(true)}>Remove number</button>
        </div>}
      </> : <>
        <p>Enter a number with its country code. A WhatsApp template confirmation will be sent 10 seconds after you confirm.</p>
        <label className={styles.phoneField}><span>WhatsApp number</span><input inputMode="tel" autoComplete="tel" placeholder="+92 300 1234567" value={number} onChange={(event) => setNumber(event.target.value)} /></label>
        {!settings?.whatsappConfigured ? <p className={styles.connectionStatus}>WhatsApp delivery is not configured on this server.</p> : null}
        <p className={styles.testModeNote}>In Meta test mode, this number must also be added to the app’s allowed recipient list.</p>
        <div className={`${shared.connectionActions} ${styles.connectionActions}`}>{editing ? <button className={shared.secondaryButton} type="button" onClick={() => { setEditing(false); setNumber(''); }}>Cancel</button> : null}<button className={`${shared.connectButton} ${styles.connectButton}`} type="button" disabled={saving || !number.trim() || !settings?.whatsappConfigured} onClick={() => void connect()}>{saving ? 'Confirming…' : 'Confirm number'}</button></div>
      </>}
    </article>
    </div>
  </section>;
}
