export const adminCallLogFeatures = ['assistant', 'image', 'video', 'ota', 'generation'] as const;
export const adminCallLogRanges = ['1', '7', '30', 'all'] as const;
export const adminCallLogStatusGroups = {
  processing: [
    'PENDING',
    'QUEUED',
    'FOLLOWUP',
    'RUNNING',
    'WAITING',
    'WAITING_INPUT',
    'WAITING_TOOL',
    'WAITING_APPROVAL',
  ],
  succeeded: ['SUCCEEDED'],
  failed: ['FAILED'],
  attention: ['UNKNOWN', 'RECONCILIATION', 'PARTIAL'],
  stopped: ['STOPPED', 'CANCELLED'],
} as const;

export type AdminCallLogFeature = (typeof adminCallLogFeatures)[number];
export type AdminCallLogRange = (typeof adminCallLogRanges)[number];
export type AdminCallLogStatusGroup = keyof typeof adminCallLogStatusGroups;
export type AdminCallLogSource = 'assistant' | 'generation';

export const adminCallLogPageSize = 20;

export interface AdminCallLogItem {
  id: string;
  taskId: string | null;
  source: AdminCallLogSource;
  feature: AdminCallLogFeature;
  otaScene: string | null;
  username: string;
  displayName: string | null;
  createdAt: string;
  status: string;
  charged: string;
}

export interface AdminCallLogPage {
  items: AdminCallLogItem[];
  page: number;
  total: number;
  uniqueUsers: number;
  failed: number;
}

export interface AdminCallLogAttempt {
  sequence: number;
  channel: string;
  model: string;
  status: string;
  latencyMs: number | null;
  errorCode: string | null;
  inputTokens: string | null;
  outputTokens: string | null;
  imageCount: number | null;
}

export interface AdminCallLogRequest {
  id: string;
  model: string;
  otaScene: string | null;
  status: string;
  createdAt: string;
  completedAt: string | null;
  charged: string;
  errorCode: string | null;
  attempts: AdminCallLogAttempt[];
}

export interface AdminCallLogAssistantRun {
  turnCount: number;
  toolCount: number;
  imageCount: number;
  skills: { name: string }[];
}

export interface AdminCallLogDetail {
  errorCode: string | null;
  assistantRun: AdminCallLogAssistantRun | null;
  requests: AdminCallLogRequest[];
  searches: {
    id: string;
    status: string;
    createdAt: string;
    charged: string;
    errorCode: string | null;
  }[];
}
