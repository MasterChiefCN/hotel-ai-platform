'use client';

import Link from 'next/link';
import { usePublicSession } from '../chrome';
import { Icon } from '../ui';

const SCENARIOS = [
  {
    tag: '视图工厂 · 客房',
    tagTone: 'neutral' as const,
    title: '客房/大堂实拍一键精修',
    description: '平衡逆光窗景、铺平床品褶皱、清理桌面杂物或外立面阴天换晴空，最多 30 张批量出图。',
    href: '/dashboard/visual-factory?board=room',
  },
  {
    tag: '视图工厂 · 餐饮',
    tagTone: 'neutral' as const,
    title: '餐饮菜品主图与套餐合成',
    description: '单张白盘菜品生成完整商业布景主图、更换精致餐具或将多道菜品合成为团购套餐封面。',
    href: '/dashboard/visual-factory?board=food',
  },
  {
    tag: 'OTA · 差评管理',
    tagTone: 'neutral' as const,
    title: '差评申诉研判与得体回复',
    description:
      '上传携程 / 美团 / 飞猪 / 抖音差评截图，快速获得公开回复草稿、是否建议申诉及待备证据清单。',
    href: '/dashboard/ota?tab=review',
  },
  {
    tag: 'OTA · 免费排版',
    tagTone: 'green' as const,
    title: '22 图酒店详情页长图',
    description: '3 套预设模板快速排布房型与设施卖点，可选 AI 文案优化，高清长图导出 0 积分。',
    href: '/dashboard/ota?tab=listing',
  },
  {
    tag: '智能助手 · 营销',
    tagTone: 'blue' as const,
    title: '节假日活动策划与种草文案',
    description: '结合酒店房型、周边卖点与淡旺季节奏，一次产出套餐定价、小红书笔记与朋友圈话术。',
    href: '/dashboard/agent',
  },
  {
    tag: '视图工厂 · 营销',
    tagTone: 'neutral' as const,
    title: '促销、婚宴与会务宣传海报',
    description:
      '12 张营销宣传动作卡覆盖店庆、婚宴、会议及节日入住，按你提供的文案精准出图不乱编价格。',
    href: '/dashboard/visual-factory?board=promo',
  },
] as const;

export function ScenarioGrid() {
  const { user, options } = usePublicSession();
  const canBrowseGuest = Boolean(user || options?.guestModeEnabled);

  return (
    <section id="scenarios" className="hp-section" aria-labelledby="hp-scenarios-title">
      <div className="hp-section-head">
        <div>
          <p className="hp-section-kicker">按日常任务直达</p>
          <h2 id="hp-scenarios-title" className="hp-section-title">
            酒店运营每天都在做的 6 件事，点开就能干
          </h2>
        </div>
        <span className="muted" style={{ fontSize: 13 }}>
          {canBrowseGuest
            ? '已支持直达对应工作台，体验后再按需登录'
            : '登录后自动回到所选场景工作台'}
        </span>
      </div>
      <div className="hp-scenarios-grid">
        {SCENARIOS.map((item) => {
          const targetHref = canBrowseGuest
            ? item.href
            : `/login?returnTo=${encodeURIComponent(item.href)}`;
          const badgeClass =
            item.tagTone === 'green'
              ? 'hp-tag-green'
              : item.tagTone === 'blue'
                ? 'hp-tag-blue'
                : 'hp-tag-neutral';
          return (
            <Link key={item.href} href={targetHref} className="hp-scenario-card">
              <div>
                <div className="hp-scenario-top">
                  <span className={badgeClass}>{item.tag}</span>
                  <Icon name="external" size={14} className="muted" />
                </div>
                <h3 style={{ marginTop: 12 }}>{item.title}</h3>
                <p style={{ marginTop: 8 }}>{item.description}</p>
              </div>
              <span className="hp-scenario-link">
                {canBrowseGuest ? '打开对应工作台' : '登录后前往'} <Icon name="arrow" size={14} />
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
