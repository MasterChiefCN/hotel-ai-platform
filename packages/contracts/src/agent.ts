import type { GenerationModel } from './generation';
import type { OperationRevision } from './operations';
import type { VisualRevisionView } from './visual-factory';
import type { AgentMemoryDetails } from './agent-memory';

export const agentTools = [
  'read_profile',
  'find_materials',
  'read_creation',
  'generate_copy',
  'revise_copy',
  'generate_image',
  'revise_image',
  'get_job_result',
  'update_profile',
  'update_preferences',
  'web_search',
  'read_webpage',
] as const;
export type AgentToolName = (typeof agentTools)[number] | 'propose_action';
export interface AgentConfig {
  enabled: boolean;
  plannerModelId: string | null;
  copyModelId: string | null;
  imageModelId: string | null;
  instructions: string;
  tools: (typeof agentTools)[number][];
  maxTurns: number;
  maxTools: number;
  maxImages: number;
  maxMinutes: number;
}
export interface AgentMemoryView extends AgentMemoryDetails {
  facts: string;
  logoMaterialId: string | null;
  preferences: string[];
  revision: number;
  profileRevision: number;
  onboardingDismissed: boolean;
}
export const agentStates: Record<string, string> = {
  FOLLOWUP: '补充要求已排队',
  QUEUED: '等待处理',
  RUNNING: '执行中',
  WAITING_TOOL: '等待生成结果',
  WAITING_INPUT: '等待补充',
  WAITING_APPROVAL: '等待你的选择',
  RECONCILIATION: '等待核对',
  STOPPED: '已停止',
  PARTIAL: '部分完成',
  SUCCEEDED: '已完成',
  FAILED: '执行失败',
};
export interface AgentTaskView {
  id: string;
  title: string;
  revision: number;
  updatedAt: string;
  sources: SearchSource[];
  proposals: AgentActionProposalView[];
  messages: {
    id: string;
    runId: string | null;
    role: string;
    content: string;
    createdAt: string;
  }[];
  runs: {
    id: string;
    status: string;
    stopRequested: boolean;
    errorCode: string | null;
    createdAt: string;
    steps: {
      id: string;
      name: string;
      status: string;
      requestId: string | null;
      errorCode: string | null;
      preview: string;
    }[];
  }[];
  artifacts: {
    id: string;
    runId: string;
    operation: OperationRevision | null;
    visual: VisualRevisionView | null;
    operationCreationId: string | null;
    visualCreationId: string | null;
  }[];
}
export interface AgentActionProposalView {
  id: string;
  runId: string;
  approvedRunId: string | null;
  revision: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'STALE';
  title: string;
  reason: string;
  tool: 'generate_image' | 'revise_image';
  direction: string;
  size: string;
  materialCount: number;
  usesHotelLogo: boolean;
  creditsPerImage: string;
  unavailableReason: string | null;
}
export interface SearchSource {
  id: string;
  number: number;
  title: string;
  url: string;
  publishedAt: string | null;
  retrievedAt: string;
}
export interface SearchConfig {
  enabled: boolean;
  creditsPerSearch: string;
  maxSearches: number;
  maxPages: number;
}
export interface SearchSettingsView {
  revision: number;
  config: SearchConfig;
  hasApiKey: boolean;
}
export interface AgentCatalog {
  enabled: boolean;
  ready: boolean;
  searchEnabled: boolean;
  plannerReferenceLimit: number;
  imageReferenceLimit: number | null;
  models: GenerationModel[];
}
