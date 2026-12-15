import { useCallback, useEffect, useState } from 'react';

export type GmailConnection = { email: string; status: string; connectedAt: string; lastSyncAt: string | null; error: string | null };
export type GmailHealth = 'ok' | 'connecting' | 'paused' | 'retrying' | 'reconnect';

/** The one place that turns a stored Gmail status into what the user is told. */
export function gmailHealth(connection: Pick<GmailConnection, 'status' | 'error'>): GmailHealth {
  if (connection.status === 'reconnect_required') return 'reconnect';
  if (connection.status === 'paused') return 'paused';
  if (connection.status === 'active' || connection.status === 'polling') return connection.error ? 'retrying' : 'ok';
  return connection.status === 'pending' && !connection.error ? 'connecting' : 'retrying';
}

/** Loads the connected mailboxes, again whenever the user returns to the tab, and every few seconds while one is still connecting. */
export function useGmailConnections() {
  const [connections, setConnections] = useState<GmailConnection[] | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/connections/gmail', { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to load Gmail connections.');
      setConnections(data.connections ?? []); setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load Gmail connections.'); }
  }, []);
  const connecting = Boolean(connections?.some((connection) => gmailHealth(connection) === 'connecting'));

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const refreshIfVisible = () => { if (!document.hidden) void refresh(); };
    const poll = connecting ? setInterval(refreshIfVisible, 3_000) : undefined;
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => { clearInterval(poll); document.removeEventListener('visibilitychange', refreshIfVisible); };
  }, [connecting, refresh]);

  return { connections, error, refresh };
}
