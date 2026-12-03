import type { AgentTaskView } from '../../../../../packages/contracts/src/agent';
import type { PublicAgentSampleView } from '../../../../../packages/contracts/src/guest';

const STATIC_SAMPLE_TIME = '2026-11-19T09:30:00.000Z';

const STEP_TITLE_MAP: Record<string, string> = {
  planner: '整理需求',
  read_profile: '读取酒店资料',
  find_materials: '查找素材',
  read_creation: '读取创作版本',
  load_skill: '加载业务技能',
  propose_action: '提出创作建议',
  generate_image: '制作配图',
  revise_image: '调整图片',
  get_job_result: '查询生成结果',
  update_task_plan: '更新任务计划',
  finish_run: '提交交付结果',
  web_search: '联网搜索',
  read_webpage: '阅读网页',
  analyze_ota: '分析OTA业务',
  read_ota: '读取OTA版本',
  render_ota: '排版OTA长图',
};

/**
 * 平台内置精选酒店示范案例：作为游客示范对话与未配置自定义示例时的默认展示。
 */
export const BUILTIN_AGENT_GUEST_DEMO: PublicAgentSampleView = {
  source: 'builtin',
  title: '周末亲子度假套餐策划与全渠道营销方案',
  planGoal:
    '结合城市近郊微度假客群需求，制定周末两天一晚亲子房套餐定价、权益组合、小红书种草文案与 OTA 详情页卖点，并给出配套宣传海报提案。',
  steps: [
    {
      id: 'demo-step-1',
      name: 'planner',
      status: 'SUCCEEDED',
      detail: '拆解客群画像、淡旺季价差与全渠道交付清单',
    },
    {
      id: 'demo-step-2',
      name: 'read_profile',
      status: 'SUCCEEDED',
      detail: '核对亲子房型设施、早餐政策与周边景区卖点',
    },
    {
      id: 'demo-step-3',
      name: 'load_skill',
      status: 'SUCCEEDED',
      detail: '酒店活动策划与小红书爆款种草方法论',
    },
    {
      id: 'demo-step-4',
      name: 'propose_action',
      status: 'SUCCEEDED',
      detail: '生成周末亲子主题竖版宣传海报创作方案',
    },
  ],
  messages: [
    {
      id: 'demo-msg-user',
      role: 'user',
      content:
        '我们是一家位于城市近郊的精品度假酒店，现有 18 间亲子主题房。想在本周五至周日推出“周末两天一晚亲子微度假套餐”，帮我设计套餐定价和权益、一份小红书种草笔记文案，以及 OTA 房型页优化卖点。',
    },
    {
      id: 'demo-msg-assistant',
      role: 'assistant',
      content: `### 一、周末亲子微度假套餐设计（建议主推）

**套餐名称**：【把周末搬进森林】两天一晚亲子舒睡套餐
**建议售价**：**¥798 / 套**（日常门市单房 ¥680，打包增值权益提升转化率与复购）

- **住宿权益**：亲子主题大床/双床房 1 晚（含儿童帐篷与专属洗护礼包）
- **餐饮权益**：两大一小自助早餐 + 下午茶儿童果盘 1 份
- **体验权益**：周六下午 15:00 酒店自然手作课堂体验 1 次 + 免费延迟退房至 14:00
- **转化钩子**：提前 3 天预订免费升级园林阳台房型（视房态）

---

### 二、小红书种草笔记（可直接发布）

**备选标题**：
1. 逃离市区 40 分钟！带娃住进会呼吸的森林亲子房🌲
2. 周末遛娃天花板｜含早+手作营+睡到自然醒才 798！
3. 被问爆的近郊亲子酒店：娃玩到不想退房，爸妈终于能躺平

**正文要点**：
周末不想赶高铁、也不想堵在高速上，开车 40 分钟就能到的近郊度假酒店才是带娃正解～
这次住的亲子主题房直接把小帐篷搬进房间，下午带娃参加酒店自然手作课，晚上在阳台吹晚风，第二天睡到自然醒还能延迟到两点退房，对带娃家庭真的太友好了！

---

### 三、OTA 房型详情页优化建议

- **标题结构**：\`【周末亲子微度假】家庭主题房｜两大一小含早+儿童手作营+14点延退\`
- **首屏 3 大卖点**：① 免拥挤市区 40 分钟直达 ② 一价全含省心遛娃 ③ 14:00 延迟退房不赶早
- **配套执行清单**：周五前更新 OTA 首图角标 → 朋友圈转发海报卡片 → 私域老客群定向发放 50 元早鸟立减券。`,
    },
  ],
  proposal: {
    title: '周末亲子微度假 · 主题宣传海报方案',
    description:
      '竖版 3:4 暖阳家庭度假氛围主图，突出“两天一晚 ¥798 · 含早/手作营/延迟退房”三大利益点，适合微信朋友圈转发与小红书首图点击转化。',
    size: '3:4',
  },
};

function sanitizeStepId(raw: string, fallbackIndex: number): string {
  const safe = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 50);
  return safe || `step-${fallbackIndex + 1}`;
}

export function sampleToAgentTask(sample: PublicAgentSampleView, id: string): AgentTaskView {
  const runId = `${id}-run-1`;
  const steps = sample.steps.map((step) => ({
    id: step.id,
    name: step.name,
    status: step.status || 'SUCCEEDED',
    requestId: null,
    errorCode: null,
    preview: '',
    detail: step.detail,
  }));

  const planItems = steps.length
    ? steps.map((step, index) => {
        const mappedTitle = STEP_TITLE_MAP[step.name];
        const title = mappedTitle ?? step.name;
        const criterion = step.detail || (mappedTitle ? '已完成处理' : '已完成');
        const kind: 'text' | 'image' | 'ota' =
          step.name === 'generate_image' ||
          step.name === 'revise_image' ||
          step.name === 'propose_action'
            ? 'image'
            : step.name.includes('ota')
              ? 'ota'
              : 'text';
        return {
          id: sanitizeStepId(step.id, index),
          title: title.slice(0, 200),
          criterion: criterion.slice(0, 500),
          kind,
          status: 'DONE' as const,
          evidenceStepIds: [],
          evidenceMessageIds: [],
        };
      })
    : [
        {
          id: 'plan-1',
          title: '完成酒店运营方案策划',
          criterion: sample.planGoal || sample.title,
          kind: 'text' as const,
          status: 'DONE' as const,
          evidenceStepIds: [],
          evidenceMessageIds: [],
        },
      ];

  const messages = sample.messages.map((m) => ({
    id: m.id,
    runId,
    role: m.role,
    content: m.content,
    createdAt: STATIC_SAMPLE_TIME,
  }));

  const proposals: AgentTaskView['proposals'] = sample.proposal
    ? [
        {
          id: `${id}-proposal-1`,
          runId,
          approvedRunId: null,
          revision: 1,
          status: 'PENDING',
          title: sample.proposal.title,
          reason: sample.proposal.description,
          tool: 'generate_image',
          direction: sample.proposal.description,
          size: sample.proposal.size ?? '3:4',
          materialCount: 0,
          usesHotelLogo: false,
          creditsPerImage: '',
          unavailableReason: null,
        },
      ]
    : [];

  return {
    id,
    title: sample.title,
    revision: 1,
    updatedAt: STATIC_SAMPLE_TIME,
    sources: [],
    feedback: null,
    artifacts: [],
    otaResults: [],
    plan: {
      revision: 1,
      goal: sample.planGoal || sample.title,
      constraints: [],
      missingInputs: [],
      items: planItems,
    },
    messages,
    proposals,
    runs: [
      {
        id: runId,
        status: 'SUCCEEDED',
        execution: {
          phase: 'done',
          title: '已完成',
          completedSteps: steps.length,
          totalSteps: steps.length,
          elapsedMs: 6000,
        },
        stopRequested: false,
        errorCode: null,
        createdAt: STATIC_SAMPLE_TIME,
        steps,
      },
    ],
  };
}
