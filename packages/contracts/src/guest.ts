import type { AgentCatalog } from './agent';
import type { AgentStarterCard } from './agent-starters';
import type { PromotionPublicRules } from './promotion';

export interface AgentGuestCustomSample {
  title: string;
  userPrompt: string;
  planSummary: string;
  steps: string[];
  assistantReply: string;
  proposalTitle: string;
  proposalDescription: string;
}

export type AgentGuestShowcaseMode = 'builtin' | 'custom' | 'task';

export interface AgentGuestShowcaseConfig {
  enabled: boolean;
  mode: AgentGuestShowcaseMode;
  taskId: string | null;
  customSample: AgentGuestCustomSample | null;
}

export interface AdminAgentGuestShowcaseTaskOption {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
  status: string;
}

export interface AdminAgentGuestShowcaseResponse {
  revision: number;
  config: AgentGuestShowcaseConfig;
  taskOptions: AdminAgentGuestShowcaseTaskOption[];
}

export interface PublicAgentSampleMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

export interface PublicAgentSampleStep {
  id: string;
  name: string;
  status: string;
  detail?: string;
}

export interface PublicAgentSampleProposal {
  title: string;
  description: string;
  size?: string;
}

export interface PublicAgentSampleView {
  source: AgentGuestShowcaseMode;
  title: string;
  planGoal: string;
  steps: PublicAgentSampleStep[];
  messages: PublicAgentSampleMessage[];
  proposal: PublicAgentSampleProposal | null;
}

export interface PublicAgentSkillSummary {
  id: string;
  code: string;
  name: string;
  description: string;
  category: string;
  autoSelectable: boolean;
}

export interface PublicAgentShowcaseResponse {
  catalog: AgentCatalog;
  starters: AgentStarterCard[];
  skills: {
    items: PublicAgentSkillSummary[];
    total: number;
    maxSkills: number;
  };
  sample: PublicAgentSampleView | null;
}

export interface PublicPromotionOverview {
  enabled: boolean;
  rules: PromotionPublicRules;
}
