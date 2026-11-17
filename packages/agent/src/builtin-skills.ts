import type { SkillDefinition } from '../../contracts/src/agent-capabilities';

export const builtinSkills: SkillDefinition[] = [
  {
    code: 'hotel-promotion',
    name: '酒店推广文案',
    category: '营销创作',
    description: '根据真实酒店卖点完成用户指定渠道的推广内容。',
    applicability: '酒店活动推广、朋友圈宣传、房型和服务介绍。',
    exclusions: '不自行承诺房价、库存、收益或未确认设施。',
    requiredInputs: ['当前酒店资料', '用户的推广目标'],
    optionalInputs: ['用户提供的活动时间与优惠条件'],
    instructions:
      '先核对真实卖点和活动事实。只在必需信息缺失时集中补问。按用户指定渠道创作；未指定不批量扩展渠道。复杂需求建立任务计划。先交付已授权文字，图片遵循当前用户授权和建议卡机制。',
    tools: [
      'read_profile',
      'find_materials',
      'web_search',
      'read_webpage',
      'generate_image',
      'propose_action',
    ],
    deliverables: ['可直接使用的推广文案'],
    checks: ['没有编造价格、设施或优惠', '满足用户指定渠道、语气和数量'],
    examples: ['为周末亲子活动写一条朋友圈'],
  },
  {
    code: 'xiaohongshu',
    name: '小红书内容',
    category: '营销创作',
    description: '组织酒店小红书标题、正文和配图方向。',
    applicability: '明确要求小红书内容。',
    exclusions: '不虚构入住体验或冒充真实住客。',
    requiredInputs: ['推广目标'],
    optionalInputs: ['目标客群', '指定图片'],
    instructions:
      '围绕真实卖点组织标题和正文。使用自然表达；不用虚构的第一人称入住经历。用户要求图片时执行，否则需要时提供单项建议。只要文案时不推荐图片。',
    tools: ['read_profile', 'find_materials', 'generate_image', 'propose_action'],
    deliverables: ['标题', '正文'],
    checks: ['标题与正文一致', '没有虚构体验或设施'],
    examples: ['写一篇商务酒店小红书'],
  },
  {
    code: 'copy-revision',
    name: '文案改写',
    category: '内容调整',
    description: '依据原文和当前要求定向改写，保留已确认事实。',
    applicability: '润色、缩短、换语气和定向调整文字。',
    exclusions: '只改文字时不触发图片创作。',
    requiredInputs: ['当前任务原文或用户提供的原文'],
    optionalInputs: ['目标语气', '长度要求'],
    instructions:
      '找到实际原文，保留事实，按本轮修改范围改写。原文不在上下文时先查询任务状态中的来源或补问，不凭空续写。临时风格不写入长期偏好。',
    tools: ['read_profile', 'search_experiences'],
    deliverables: ['完整改写正文'],
    checks: ['没有改变未要求修改的事实'],
    examples: ['把上一段缩短到100字'],
  },
  ...(['review', 'incident', 'listing'] as const).map((scene) => ({
    code: 'ota-' + scene,
    name: { review: 'OTA差评处理', incident: 'OTA异常报备', listing: 'OTA详情优化' }[scene],
    category: 'OTA运营',
    description: {
      review: '分析差评、组织公开回复和申诉证据。',
      incident: '整理客观事件与平台报备草稿。',
      listing: '优化酒店详情并按现有模板排版。',
    }[scene],
    applicability:
      '用户明确要求' +
      { review: '处理差评。', incident: '异常报备。', listing: '优化详情页或排版长图。' }[scene],
    exclusions: '不自动提交平台，不虚构证据，不保证申诉通过。',
    requiredInputs: ['平台', '用户提供的原始材料或内容'],
    optionalInputs: ['事件背景'],
    instructions:
      '先核对平台和材料。使用analyze_ota，scene=' +
      scene +
      '，沿原请求等待结果；缺少必需资料集中补问。区分用户陈述、推测和有来源的规则。' +
      (scene === 'listing'
        ? '用户要求排版时，读取完成的版本后调用render_ota，免费排版不调用生图。'
        : ''),
    tools: [
      'analyze_ota',
      'read_ota',
      ...(scene === 'listing' ? ['render_ota', 'find_materials'] : []),
    ],
    deliverables: [
      scene === 'review'
        ? '公开回复、申诉建议与证据清单'
        : scene === 'incident'
          ? '分类与报备草稿'
          : '详情页内容与用户要求的排版成果',
    ],
    checks: ['保留真实来源和版本', '工具失败时不声称完成'],
    examples: [],
  })),
];
