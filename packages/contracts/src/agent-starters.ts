import type { AgentStarterIcon } from './agent-starter-icons';

export interface AgentStarterCard {
  id: string;
  title: string;
  description: string;
  prompt: string;
  icon?: AgentStarterIcon;
}

export interface AgentStarterSettings {
  revision: number;
  cards: AgentStarterCard[];
}

export const agentStarterLimits = {
  cards: 50,
  title: 32,
  description: 100,
  prompt: 1200,
} as const;
