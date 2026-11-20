import { describe, expect, it } from 'vitest';
import {
  artifactSequence,
  summarizeTaskDeliverables,
  type Artifact,
} from '../../apps/web/app/dashboard/agent/deliverables';
import type { OtaResultLink } from '../../packages/contracts/src/agent-capabilities';

function makeVisualArtifact(id: string, visualCreationId: string | null, sequence = 1): Artifact {
  return {
    id,
    runId: 'run-1',
    visualCreationId,
    visual: visualCreationId
      ? {
          id: 'rev-' + id,
          parentId: null,
          sequence,
          template: {
            id: 'tpl-1',
            key: 'promo-banner',
            scene: 'promo',
            category: '营销宣传',
            versionId: 'tpl-v1',
            version: 1,
            name: '营销宣传图',
            description: '营销海报模板',
            defaultModelId: null,
            requiresReference: false,
          },
          form: {
            templateVersionId: 'tpl-v1',
            description: '大床房推广图',
            headline: '周末大床房',
            copy: '舒适入住体验',
            size: '1024x1024',
            materialIds: [],
            instruction: '',
          },
          generation: {
            id: 'gen-' + id,
            modelName: 'image-model',
            kind: 'image',
            status: 'SUCCEEDED',
            errorCode: null,
            createdAt: '2026-11-20T08:00:00.000Z',
            completedAt: '2026-11-20T08:00:10.000Z',
            reserved: '10',
            charged: '10',
            text: null,
            assets: [
              { id: 'asset-' + id, contentType: 'image/png', sizeBytes: '1024', available: true },
            ],
            references: [],
            usage: null,
          },
          thumbnailUrl: 'https://example.com/thumb.png',
        }
      : null,
  };
}

function makeOtaResult(id: string): OtaResultLink {
  return {
    id,
    runId: 'run-1',
    scene: 'listing',
    creationId: 'ota-creation-' + id,
    revisionId: 'ota-rev-' + id,
    renderId: 'ota-render-' + id,
    status: 'SUCCEEDED',
    title: 'OTA详情优化',
    text: '优化后的OTA房型介绍',
    materialId: 'mat-' + id,
  };
}

describe('Agent交付成果汇总口径', () => {
  it('纯文案多轮对话计入助理交付文档并过滤用户消息、空白回复和引导提示', () => {
    const summary = summarizeTaskDeliverables({
      artifacts: [],
      otaResults: [],
      messages: [
        {
          id: 'm1',
          runId: 'r1',
          role: 'user',
          content: '对这个大床房做一个营销文案',
          createdAt: '2026-11-20T08:00:00.000Z',
        },
        {
          id: 'm2',
          runId: 'r1',
          role: 'assistant',
          content: '# 朋友圈短文案\n主打舒适静谧体验。',
          createdAt: '2026-11-20T08:01:00.000Z',
        },
        {
          id: 'm3',
          runId: 'r1',
          role: 'assistant',
          content: '   \n  ',
          createdAt: '2026-11-20T08:01:30.000Z',
        },
        {
          id: 'm4',
          runId: 'r1',
          role: 'assistant',
          content: '酒店资料或偏好已更新。请先补全基础设置，再发送新的要求继续。',
          createdAt: '2026-11-20T08:02:00.000Z',
        },
        {
          id: 'm5',
          runId: 'r2',
          role: 'assistant',
          content: '一、小红书种草标题\n周末来这里睡个好觉。',
          createdAt: '2026-11-20T08:03:00.000Z',
        },
        {
          id: 'm6',
          runId: 'r3',
          role: 'assistant',
          content: '短视频15秒口播脚本与分镜建议。',
          createdAt: '2026-11-20T08:04:00.000Z',
        },
        {
          id: 'm7',
          runId: 'r4',
          role: 'assistant',
          content: '## 抖音团购封面文案\n含早双人入住套餐。',
          createdAt: '2026-11-20T08:05:00.000Z',
        },
      ],
    });

    expect(summary.docCount).toBe(4);
    expect(summary.visualCount).toBe(0);
    expect(summary.total).toBe(4);
    expect(summary.docs.map((d) => d.id)).toEqual(['m7', 'm6', 'm5', 'm2']);
  });

  it('同一图片创作的多个修订版本按同一成果分组并按版本号倒序排列', () => {
    const summary = summarizeTaskDeliverables({
      artifacts: [
        makeVisualArtifact('a1', 'creation-1', 1),
        makeVisualArtifact('a2', 'creation-1', 3),
        makeVisualArtifact('a3', 'creation-1', 2),
      ],
      otaResults: [],
      messages: [],
    });

    expect(summary.groups).toHaveLength(1);
    expect(summary.groups[0]?.map((a) => artifactSequence(a))).toEqual([3, 2, 1]);
    expect(summary.visualCount).toBe(1);
    expect(summary.docCount).toBe(0);
    expect(summary.total).toBe(1);
  });

  it('图片创作组、已删除图片占位、OTA成果与文案方案合并统计一致', () => {
    const summary = summarizeTaskDeliverables({
      artifacts: [
        makeVisualArtifact('a1', 'creation-1', 1),
        makeVisualArtifact('a2', 'creation-1', 2),
        makeVisualArtifact('a3', 'creation-2', 1),
        makeVisualArtifact('a4', null, 0),
      ],
      otaResults: [makeOtaResult('ota-1')],
      messages: [
        {
          id: 'm1',
          runId: 'r1',
          role: 'assistant',
          content: '# 首版推广方案\n突出大床房静谧采光。',
          createdAt: '2026-11-20T08:10:00.000Z',
        },
        {
          id: 'm2',
          runId: 'r2',
          role: 'assistant',
          content: '# 精修推广方案\n加入周末连住权益说明。',
          createdAt: '2026-11-20T08:11:00.000Z',
        },
      ],
    });

    expect(summary.groups).toHaveLength(3);
    expect(summary.otaCount).toBe(1);
    expect(summary.visualCount).toBe(4);
    expect(summary.docCount).toBe(2);
    expect(summary.total).toBe(6);
  });

  it('空任务或未加载任务返回全部为0的汇总', () => {
    for (const emptyTask of [null, undefined, { artifacts: [], otaResults: [], messages: [] }]) {
      expect(summarizeTaskDeliverables(emptyTask)).toEqual({
        groups: [],
        docs: [],
        otaCount: 0,
        visualCount: 0,
        docCount: 0,
        total: 0,
      });
    }
  });
});
