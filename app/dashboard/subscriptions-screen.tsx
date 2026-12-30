import { useEffect, useState } from 'react';
import { AddIcon, CardIcon, DownloadMinimalisticIcon, LinkRoundIcon, MagnifierIcon, MenuDotsIcon, PenNewSquareIcon, RestartIcon, TrashBinMinimalisticIcon } from '@solar-icons/react/linear';
import type { SavedSubscription } from '../../server/subscriptions/subscription-store';
import { formatRenewal, initialsFor } from './insights';
import type { Screen, View } from './types';
import shared from './shared.module.css';
import styles from './subscriptions.module.css';

export type LibraryFilter = 'all' | 'monthly' | 'annually' | 'trial';

/** The table of saved subscriptions, with search, filters and export. */
export default function SubscriptionsScreen({ saved, view, reviewCount, libraryFilter, setLibraryFilter, libraryQuery, setLibraryQuery, reminderSaving, toggleReminder, onAdd, onEdit, onDelete, startScan, setScreen }: {
  saved: SavedSubscription[];
  view: View;
  reviewCount: number;
  libraryFilter: LibraryFilter;
  setLibraryFilter: (filter: LibraryFilter) => void;
  libraryQuery: string;
  setLibraryQuery: (query: string) => void;
  reminderSaving: string | null;
  toggleReminder: (subscription: SavedSubscription) => Promise<void>;
  onAdd: () => void;
  onEdit: (subscription: SavedSubscription) => void;
  onDelete: (subscription: SavedSubscription) => void;
  startScan: () => Promise<void>;
  setScreen: (screen: Screen) => void;
}) {
  const [openRowMenu, setOpenRowMenu] = useState<string | null>(null);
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

  const filteredSaved = saved.filter((item) => {
    const matchesFilter = libraryFilter === 'all' || (libraryFilter === 'trial' ? item.tag === 'trial' : item.billingFrequency === libraryFilter);
    return matchesFilter && item.serviceName.toLowerCase().includes(libraryQuery.trim().toLowerCase());
  });
  const exportSubscriptions = () => {
    const quote = (value?: string) => `"${String(value || '').replaceAll('"', '""')}"`;
    const csv = ['Merchant,Frequency,Amount,Next renewal,Source', ...filteredSaved.map((item) =>
      [item.serviceName, item.billingFrequency, item.amount, item.renewalOrEndDate, item.source].map(quote).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'subtrack-subscriptions.csv'; link.click(); URL.revokeObjectURL(url);
  };

  return (
    <section className={styles.library} aria-labelledby="saved-title">
      <div className={styles.libraryHeading}>
        <div><p className={shared.sectionLabel}>Library</p><h2 id="saved-title">All subscriptions</h2><p>Everything SubTrack has confidently identified as recurring.</p></div>
        <div className={styles.libraryActions}><button className={shared.secondaryButton} type="button" disabled={!filteredSaved.length} onClick={exportSubscriptions}><DownloadMinimalisticIcon aria-hidden="true" />Export</button><button className={shared.confirmButton} type="button" onClick={onAdd}><AddIcon aria-hidden="true" />Add manually</button></div>
      </div>
      {reviewCount ? <button className={styles.reviewNotice} type="button" onClick={() => setScreen('Needs review')}><span className={`${shared.reviewBadge} ${styles.reviewBadge}`}>{view === 'scanning' ? '1' : reviewCount}</span><span>{view === 'scanning' ? 'Gmail scan in progress' : 'Gmail scan ready for review'}</span><span>View review →</span></button> : null}
      <div className={styles.libraryTableShell}>
        <div className={styles.libraryToolbar}>
          <div className={styles.filterTabs} aria-label="Filter subscriptions">{([
            ['all', 'All'], ['monthly', 'Monthly'], ['annually', 'Yearly'], ['trial', 'Trials'],
          ] as const).map(([value, label]) => <button type="button" aria-pressed={libraryFilter === value} className={libraryFilter === value ? styles.activeFilter : styles.filterButton} onClick={() => setLibraryFilter(value)} key={value}>{label}</button>)}</div>
          <label className={styles.librarySearch}><MagnifierIcon aria-hidden="true" /><span className={shared.srOnly}>Search saved subscriptions</span><input value={libraryQuery} onChange={(event) => setLibraryQuery(event.target.value)} placeholder="Search subscriptions" /></label>
        </div>
        {filteredSaved.length ? <div className={styles.libraryTable} role="table" aria-label="Saved subscriptions">
          <div className={styles.tableHeader} role="row"><span role="columnheader">Subscription</span><span role="columnheader">Billing</span><span role="columnheader">Amount</span><span role="columnheader">Next renewal</span><span role="columnheader">Reminder</span><span /></div>
          {filteredSaved.map((item) => <div className={styles.tableRow} role="row" key={item.id}>
            <div className={styles.tableSubscription} role="cell"><span className={`${shared.serviceMark} ${styles.serviceMark}`} aria-hidden="true">{initialsFor(item.serviceName).slice(0, 1)}</span><span><strong>{item.serviceName}</strong><small>{item.source === 'manual' ? 'Added manually' : item.tag === 'trial' ? 'Trial' : 'From Gmail'}</small></span></div>
            <span role="cell">{({ weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', annually: 'Yearly' } as Record<string, string>)[item.billingFrequency || ''] || 'Needs details'}</span>
            <strong role="cell">{item.amount || '—'}</strong><span role="cell">{formatRenewal(item.renewalOrEndDate)}</span>
            <span role="cell"><button disabled={reminderSaving === item.id || !item.renewalOrEndDate} className={item.reminderEnabled ? shared.reminderOn : shared.reminderOff} type="button" onClick={() => void toggleReminder(item)}>{reminderSaving === item.id ? 'Saving…' : item.reminderEnabled ? 'Reminder on' : 'Set reminder'}</button></span>
            <div className={styles.rowMenuWrap} data-row-menu={item.id}>
              <button className={styles.rowMenu} type="button" aria-haspopup="menu" aria-expanded={openRowMenu === item.id} aria-label={`More options for ${item.serviceName}`} onClick={() => setOpenRowMenu((current) => current === item.id ? null : item.id)}><MenuDotsIcon aria-hidden="true" /></button>
              {openRowMenu === item.id ? <div className={styles.rowMenuPopover} role="menu">
                <button type="button" role="menuitem" onClick={() => { setOpenRowMenu(null); onEdit(item); }}><PenNewSquareIcon aria-hidden="true" /><span>Edit</span></button>
                <button className={styles.deleteMenuItem} type="button" role="menuitem" onClick={() => { setOpenRowMenu(null); onDelete(item); }}><TrashBinMinimalisticIcon aria-hidden="true" /><span>Delete</span></button>
              </div> : null}
            </div>
          </div>)}
        </div> : <div className={shared.noResults}><CardIcon aria-hidden="true" /><h3>{saved.length ? 'No matching subscriptions' : 'No saved subscriptions yet'}</h3>{!saved.length ? <button className={shared.connectButton} type="button" onClick={onAdd}>Add manually</button> : null}</div>}
      </div>
      {view === 'idle' ? <button className={shared.connectButton} type="button" onClick={() => setScreen('Connections')}><LinkRoundIcon aria-hidden="true" />Open connections</button> : view === 'confirmed' ? <button className={shared.secondaryButton} type="button" onClick={() => void startScan()}><RestartIcon aria-hidden="true" />Scan Gmail again</button> : null}
    </section>
  );
}
