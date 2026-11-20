import type { AgentMemoryReadiness, MemoryRequiredField } from './agent-memory';
import type { LedgerView, OrderView } from './billing';
import type { MaterialSummary } from './materials';
import type { OtaScene } from './ota';
import type { VisualScene } from './visual-factory';

export type DashboardRecentModule = 'agent' | 'visual' | 'ota';

export interface DashboardHotelProfileSummary {
  readiness: AgentMemoryReadiness;
  name: string;
  types: string[];
  hasLogo: boolean;
  missingFields: MemoryRequiredField[];
  updatedAt: string | null;
}

export interface DashboardPendingOrderSummary {
  id: string;
  orderNo: string;
  planName: string;
  amountMinor: string;
  kind: OrderView['kind'];
  expiresAt: string;
  createdAt: string;
}

export interface DashboardRecentItem {
  id: string;
  module: DashboardRecentModule;
  title: string;
  status: string;
  updatedAt: string;
  href: string;
  scene?: VisualScene | OtaScene;
  versionCount?: number;
  thumbnailUrl?: string | null;
}

export interface DashboardOverview {
  hotelProfile: DashboardHotelProfileSummary;
  materials: MaterialSummary;
  pendingOrdersCount: number;
  pendingOrder: DashboardPendingOrderSummary | null;
  recentItems: DashboardRecentItem[];
  recentLedger: LedgerView[];
}
