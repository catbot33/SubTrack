import type { SubscriptionEvidence, SubscriptionResult } from '../../server/extraction/types';

export type DashboardUser = { name: string; email: string; avatar?: string };
export type Subscription = {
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
export type JobResponse = {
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
export type View = 'idle' | 'scanning' | 'review' | 'confirmed' | 'error';
export type Screen = 'Overview' | 'Subscriptions' | 'Needs review' | 'Reminders' | 'Connections' | 'Settings';
