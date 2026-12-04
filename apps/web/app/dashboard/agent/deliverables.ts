import type { AgentTaskView } from '../../../../../packages/contracts/src/agent';

export type Artifact = AgentTaskView['artifacts'][number];

export interface DeliverableDoc {
  id: string;
  runId: string | null;
  title: string;
  content: string;
  createdAt: string;
  version: number;
}

export interface TaskDeliverableSummary {
  groups: Artifact[][];
  docs: DeliverableDoc[];
  otaCount: number;
  visualCount: number;
  docCount: number;
  total: number;
}

const IGNORED_ASSISTANT_NOTICE = '酒店资料或偏好已更新。请先补全基础设置，再发送新的要求继续。';

function extractDocTitle(content: string, version: number): string {
  const heading = /^\s*#{1,6}\s+(.+)$/m.exec(content);
  if (heading?.[1]) {
    const clean = heading[1].replace(/[*`]/g, '').trim();
    if (clean) return clean.length > 28 ? clean.slice(0, 27) + '…' : clean;
  }
  const section = /^\s*[一二三四五六七八九十]+[、.．]\s*(.+)$/m.exec(content);
  if (section?.[1]) {
    const clean = section[1].replace(/[*`]/g, '').trim();
    if (clean) return clean.length > 28 ? clean.slice(0, 27) + '…' : clean;
  }
  const firstLine = content
    .replace(/[#*`>-]/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .find(Boolean);
  if (firstLine) return firstLine.length > 26 ? firstLine.slice(0, 25) + '…' : firstLine;
  return '交付方案 V' + version;
}

/** Extract ordered assistant deliverable documents (newest first) from task messages. */
export function extractDeliverableDocs(messages: AgentTaskView['messages']): DeliverableDoc[] {
  const assistantMessages = messages.filter(
    (m) =>
      m.role !== 'user' &&
      m.content.trim().length > 0 &&
      m.content.trim() !== IGNORED_ASSISTANT_NOTICE,
  );
  return assistantMessages
    .map((m, idx) => ({
      id: m.id,
      runId: m.runId,
      title: extractDocTitle(m.content, idx + 1),
      content: m.content,
      createdAt: m.createdAt,
      version: idx + 1,
    }))
    .reverse();
}

export function artifactName(a: Artifact) {
  return a.visual?.template.name ?? '原创作已删除';
}

export function artifactKey(a: Artifact) {
  return a.visualCreationId ? 'image:' + a.visualCreationId : a.id;
}

export function artifactSequence(a: Artifact) {
  return a.visual?.sequence ?? 0;
}

/** Group visual artifacts by creation ID and sort each creation's revisions newest first. */
export function artifactGroups(artifacts: Artifact[]) {
  const groups = new Map<string, Artifact[]>();
  for (const a of artifacts) groups.set(artifactKey(a), [...(groups.get(artifactKey(a)) ?? []), a]);
  return [...groups.values()].map((versions) =>
    versions.sort((a, b) => artifactSequence(b) - artifactSequence(a)),
  );
}

/** Compute canonical deliverable groups, docs, and totals shared across topbar, summary, and Studio. */
export function summarizeTaskDeliverables(
  task?: Pick<AgentTaskView, 'artifacts' | 'otaResults' | 'messages' | 'videos'> | null,
): TaskDeliverableSummary {
  const groups = artifactGroups(task?.artifacts ?? []);
  const docs = task ? extractDeliverableDocs(task.messages) : [];
  const otaCount = task?.otaResults?.length ?? 0;
  const visualCount = groups.length + otaCount + (task?.videos?.length ?? 0);
  const docCount = docs.length;
  return {
    groups,
    docs,
    otaCount,
    visualCount,
    docCount,
    total: visualCount + docCount,
  };
}
