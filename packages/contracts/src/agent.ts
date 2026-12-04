import type { VisualRevisionView } from './visual-factory';
import type { AgentMemoryDetails } from './agent-memory';
import type { TaskPlan, OtaResultLink } from './agent-capabilities';
import type { VideoDuration, VideoRatio, VideoSource, VideoToolId } from './video-tools';

export const agentTools = [
  'read_profile',
  'find_materials',
  'read_creation',
  'generate_image',
  'revise_image',
  'generate_video',
  'get_job_result',
  'update_profile',
  'update_preferences',
  'web_search',
  'read_webpage',
  'analyze_ota',
  'read_ota',
  'render_ota',
] as const;
export const agentFrameworkTools = [
  'load_skill',
  'update_task_plan',
  'finish_run',
  'read_task_message',
] as const;
export type AgentToolName =
  (typeof agentTools)[number] | 'propose_action' | (typeof agentFrameworkTools)[number];
export interface AgentConfig {
  enabled: boolean;
  plannerModelId: string | null;
  imageModelId: string | null;
  instructions: string;
  tools: (typeof agentTools)[number][];
  maxTurns: number;
  maxTools: number;
  maxImages: number;
  maxMinutes: number;
  maxSkills?: number;
}
export interface AgentMemoryView extends AgentMemoryDetails {
  facts: string;
  logoMaterialId: string | null;
  preferences: string[];
  revision: number;
  profileRevision: number;
  onboardingDismissed: boolean;
  onboardingSkipped?: boolean;
}
export function canUseAgentMemory(memory: AgentMemoryView | undefined) {
  return memory?.readiness === 'READY' || memory?.onboardingSkipped === true;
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
export interface AgentRunAttachmentView {
  id: string;
  name: string;
  width: number;
  height: number;
  available: boolean;
  thumbnailUrl: string | null;
}

export interface AgentTaskView {
  plan?: TaskPlan | null;
  otaResults?: OtaResultLink[];
  id: string;
  title: string;
  revision: number;
  updatedAt: string;
  sources: SearchSource[];
  proposals: AgentActionProposalView[];
  feedback: AgentTaskFeedbackView | null;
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
    execution: AgentExecutionView;
    attachments?: AgentRunAttachmentView[];
    skills?: {
      id: string;
      name: string;
      loaded: boolean;
      selectionMode?: 'manual' | 'auto';
      reason?: string;
      matchedTerms?: string[];
    }[];
    canRetry?: boolean;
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
      detail?: string;
      durationMs?: number;
    }[];
  }[];
  videos?: { id: string; runId: string }[];
  artifacts: {
    id: string;
    runId: string;
    visual: VisualRevisionView | null;
    visualCreationId: string | null;
  }[];
}
interface AgentActionProposalBase {
  id: string;
  runId: string;
  approvedRunId: string | null;
  revision: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'STALE';
  title: string;
  reason: string;
  direction: string;
  materialCount: number;
  unavailableReason: string | null;
}
export type AgentActionProposalView = AgentActionProposalBase &
  (
    | {
        tool: 'generate_image' | 'revise_image';
        size: string;
        usesHotelLogo: boolean;
        creditsPerImage: string;
      }
    | {
        tool: 'generate_video';
        video: {
          tool: VideoToolId;
          source: VideoSource;
          duration: VideoDuration;
          ratio: VideoRatio;
          credits: string;
          materialNames: string[];
          disclaimer?: string;
        };
      }
  );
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
  actionPolicy: AgentActionPolicyView;
}

export interface AgentActionPolicyView {
  automatic: string[];
  requiresApproval: string[];
  requiresIntent: string[];
  unavailable: string[];
}

export interface AgentExecutionView {
  phase:
    | 'preparing'
    | 'planning'
    | 'working'
    | 'waiting'
    | 'approval'
    | 'input'
    | 'reconciliation'
    | 'done'
    | 'partial'
    | 'failed'
    | 'stopped';
  title: string;
  detail?: string;
  completedSteps: number;
  totalSteps: number;
  elapsedMs: number;
}

export type AgentFeedbackRating = 'helpful' | 'not_helpful';
export type AgentFeedbackReason =
  'FACTUAL_ERROR' | 'STYLE_MISMATCH' | 'INCOMPLETE' | 'WRONG_SKILL' | 'OTHER';

export interface AgentTaskFeedbackView {
  rating: AgentFeedbackRating;
  reason: AgentFeedbackReason | null;
  comment: string | null;
  createdAt: string;
}
