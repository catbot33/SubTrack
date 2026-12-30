'use client';

import Image from 'next/image';
import { useCallback, useEffect, useState } from 'react';
import { AddIcon, BellIcon, CardIcon, DangerCircleIcon, LinkRoundIcon, Logout2Icon, MagnifierIcon, SettingsMinimalisticIcon, Widget5Icon } from '@solar-icons/react/linear';
import { Widget5Icon as ActiveOverviewIcon, CardIcon as ActiveCardIcon, DangerCircleIcon as ActiveReviewIcon, BellIcon as ActiveBellIcon, LinkRoundIcon as ActiveLinkIcon } from '@solar-icons/react/bold';
import type { SavedSubscription } from '../../server/subscriptions/subscription-store';
import ConnectionsScreen from './connections-screen';
import DeleteSubscriptionDialog from './delete-subscription-dialog';
import { initialsFor } from './insights';
import ManualSubscriptionDialog from './manual-subscription-dialog';
import OverviewScreen from './overview-screen';
import RemindersScreen from './reminders-screen';
import { CancellationNotices, ReviewScreen } from './review-screen';
import SettingsScreen from './settings-screen';
import SubscriptionsScreen from './subscriptions-screen';
import type { LibraryFilter } from './subscriptions-screen';
import type { DashboardUser, Screen } from './types';
import { useReview } from './use-review';
import { useUsdRates } from './use-usd-rates';
import shared from './shared.module.css';
import styles from './dashboard.module.css';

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

export default function DashboardClient({
  user,
  autoStart,
}: {
  user: DashboardUser;
  autoStart: boolean;
}) {
  const [profile, setProfile] = useState<DashboardUser>(user);
  const [screen, setScreen] = useState<Screen>(autoStart ? 'Needs review' : 'Overview');
  const [saved, setSaved] = useState<SavedSubscription[]>([]);
  const [manualOpen, setManualOpen] = useState(false);
  const [editingSubscription, setEditingSubscription] = useState<SavedSubscription | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SavedSubscription | null>(null);
  const [saveNotice, setSaveNotice] = useState('');
  const [loadError, setLoadError] = useState('');
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');
  const [libraryQuery, setLibraryQuery] = useState('');
  const [renewalWindow, setRenewalWindow] = useState<3 | 7 | 14>(14);
  const [reminderSaving, setReminderSaving] = useState<string | null>(null);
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

  const refreshSaved = useCallback(async () => {
    const response = await fetch('/api/subscriptions', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Unable to load subscriptions.');
    setSaved(data.subscriptions as SavedSubscription[]);
    setLoadError('');
  }, []);

  const rates = useUsdRates(saved);
  const review = useReview({ autoStart, screen, setScreen, saved, setSaved, refreshSaved, setSaveNotice, setLoadError });
  const { view, ready, reviewCount, openReview, startScan } = review;

  const selectScreen = (next: Screen) => {
    setScreen(next);
    if (next === 'Subscriptions' || next === 'Reminders') {
      void refreshSaved().catch(() => setLoadError('Unable to load saved subscriptions. Refresh to retry.'));
    }
    if (next === 'Needs review') openReview();
  };

  const openManual = () => {
    setSaveNotice('');
    setEditingSubscription(null);
    setManualOpen(true);
  };
  const openEdit = (subscription: SavedSubscription) => {
    setSaveNotice('');
    setEditingSubscription(subscription);
    setManualOpen(true);
  };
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

  const reviewContent = <ReviewScreen review={review} saved={saved} setScreen={setScreen} />;
  const currentScreen = () => {
    if (!ready) return <p role="status">Loading your workspace…</p>;
    switch (screen) {
      case 'Overview':
        return saved.length ? <OverviewScreen
          saved={saved} rates={rates} reviewCount={reviewCount} renewalWindow={renewalWindow} setRenewalWindow={setRenewalWindow}
          reminderSaving={reminderSaving} toggleReminder={toggleReminder} setScreen={setScreen} selectScreen={selectScreen}
        /> : reviewContent;
      case 'Subscriptions':
        return <SubscriptionsScreen
          saved={saved} view={view} reviewCount={reviewCount} libraryFilter={libraryFilter} setLibraryFilter={setLibraryFilter}
          libraryQuery={libraryQuery} setLibraryQuery={setLibraryQuery} reminderSaving={reminderSaving} toggleReminder={toggleReminder}
          onAdd={openManual} onEdit={openEdit} onDelete={setDeleteTarget} startScan={startScan} setScreen={setScreen}
        />;
      case 'Needs review':
        if (view !== 'idle') return reviewContent;
        return review.openCancellations.length ? null : <section className={shared.emptyState}><h2>Nothing to review yet</h2><p className={shared.emptyDescription}>New findings from connected inboxes will appear here.</p></section>;
      case 'Reminders':
        return <RemindersScreen subscriptions={saved} savingId={reminderSaving} onToggle={toggleReminder} onOpenConnections={() => setScreen('Connections')} />;
      case 'Connections':
        return <ConnectionsScreen />;
      case 'Settings':
        return <SettingsScreen user={profile} onProfileChange={handleProfileChange} onSubscriptionsCleared={() => setSaved([])} onNotify={handleSettingsNotice} />;
    }
  };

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
              return <button type="button" className={active ? styles.activeNavItem : styles.navItem} aria-current={active ? 'page' : undefined} aria-label={item.label + (item.label === 'Needs review' && reviewCount ? ` (${reviewCount} pending)` : '')} onClick={() => selectScreen(item.label)} key={item.label}><Icon aria-hidden="true" /><span>{item.label}</span>{item.label === 'Needs review' && reviewCount ? <span className={`${shared.reviewBadge} ${styles.reviewBadge}`} aria-hidden="true">{reviewCount > 99 ? '99+' : reviewCount}</span> : null}</button>;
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
          {ready && screen === 'Needs review' ? <CancellationNotices review={review} /> : null}
          {currentScreen()}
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
