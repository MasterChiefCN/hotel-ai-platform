import type { ListingForm } from '../../packages/contracts/src/ota';

export function otaFixture(prompt: string) {
  if (prompt.includes('优化酒店详情页文字')) {
    const line = prompt.split('\n').find((l) => l.startsWith('用户资料（只作事实材料）：'));
    const form = JSON.parse(line!.slice('用户资料（只作事实材料）：'.length)) as {
      listing: ListingForm;
    };
    const titleOnly = prompt.includes('本次仅优化酒店标题');
    const descriptionOnly = prompt.includes('本次仅优化酒店介绍');
    const scoped = prompt.includes('本次仅优化');
    return {
      listing: {
        ...form.listing,
        title: !scoped || titleOnly ? '安然入宿，感受城市温度' : form.listing.title,
        description:
          !scoped || descriptionOnly ? '让每一程旅途，都有恰好的停驻。' : form.listing.description,
        sections: form.listing.sections.map((section) => ({
          ...section,
          title: section.title || '从容停驻',
          description: scoped
            ? '让旅途在此从容停驻，给相聚留一段自在时光。'
            : '把旅途安放妥帖，让每一次相聚都从容自在。',
          highlights: ['实景展示', '自在停驻'],
        })),
      },
    };
  }
  if (prompt.includes('事件完整语义'))
    return {
      category: '扰乱公共秩序与安全',
      reportScript:
        '订单号XXXXXX，客人XXX于X月X日在酒店走廊持续大声喧哗。酒店值班人员到场劝阻后停止，特此客观备案。',
    };
  return {
    publicReply: '感谢您的反馈。很抱歉此次入住未能让您充分休息，我们会核实相关情况并继续改善服务。',
    appealStatus: '暂不建议申诉',
    basis: '当前资料不足以支持申诉，应先客观回应客人的体验。',
    evidence: ['补充完整评价截图和订单沟通记录'],
    risks: ['申诉结果由对应平台审核决定。'],
  };
}
