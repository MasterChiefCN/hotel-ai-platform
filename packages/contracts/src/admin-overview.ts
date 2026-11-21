export type AdminServiceState = 'READY' | 'PENDING_TEST' | 'INACTIVE';

export interface AdminServiceReadiness {
  key: 'models' | 'payments' | 'storage' | 'smtp' | 'socialLogin' | 'agent';
  label: string;
  state: AdminServiceState;
  detail: string;
  route: string;
}

export interface AdminOverviewMetrics {
  totalUsers: number;
  activeUsers: number;
  recentUsers7d: number;
  activeSubscriptions: number;
  pendingReconciliations: number;
  pendingOfflineOrders: number;
  pendingOfflineAmountMinor: string;
  fullStorageUsers: number;
  publishedAnnouncements: number;
  enabledChannels: number;
  enabledSkills: number;
}

export interface AdminOverviewTodoItem {
  id: string;
  kind: 'reconciliation' | 'offline_order' | 'storage_full';
  title: string;
  subtitle: string;
  severity: 'error' | 'warning';
  route: string;
  actionLabel: string;
}

export interface AdminOverviewFeedbackSummary {
  total: number;
  helpful: number;
  notHelpful: number;
  topReasons: { reason: string; count: number }[];
  topSkills: { skillId: string; name: string; count: number }[];
}

export interface AdminOverview {
  generatedAt: string;
  services: AdminServiceReadiness[];
  metrics: AdminOverviewMetrics;
  todos: AdminOverviewTodoItem[];
  feedback: AdminOverviewFeedbackSummary;
}
