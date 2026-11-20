'use client';
import Link from 'next/link';
import type { DashboardOverview } from '../../../../../packages/contracts/src/dashboard';
import { storageSize } from '../../../../../packages/contracts/src/materials';
import { Icon } from '../../ui';

export default function WorkspaceTools({ overview }: { overview?: DashboardOverview }) {
  const hotelReady = overview?.hotelProfile.readiness === 'READY';
  const materialCount = overview?.materials.count;
  const materialUsed = overview ? storageSize(overview.materials.usedBytes) : '';

  const tools = [
    {
      icon: 'bulb' as const,
      title: '智能助手',
      href: '/dashboard/agent',
      description: '结合酒店资料，完成文案、经营方案与图片创作对话。',
      chips: [
        { label: '新建对话', href: '/dashboard/agent' },
        {
          label: hotelReady ? '酒店资料与偏好' : '完成资料引导',
          href: '/dashboard/agent?profile=1',
        },
      ],
    },
    {
      icon: 'grid' as const,
      title: '视图工厂',
      href: '/dashboard/visual-factory',
      description: '面向客房实景、餐饮菜品与节日营销的高清视觉创作。',
      chips: [
        { label: '客房与空间', href: '/dashboard/visual-factory?board=room' },
        { label: '餐饮美食', href: '/dashboard/visual-factory?board=food' },
        { label: '营销宣传', href: '/dashboard/visual-factory?board=promo' },
      ],
    },
    {
      icon: 'document' as const,
      title: 'OTA 运营',
      href: '/dashboard/ota',
      description: '覆盖携程、美团、飞猪、抖音评价回复与长图制作。',
      chips: [
        { label: '差评管理', href: '/dashboard/ota?tab=review' },
        { label: '异常报备', href: '/dashboard/ota?tab=incident' },
        { label: '详情页长图', href: '/dashboard/ota?tab=listing' },
      ],
    },
    {
      icon: 'image' as const,
      title: '素材库',
      href: '/dashboard/materials',
      description:
        materialCount !== undefined && materialCount > 0
          ? `已存储 ${materialCount} 张图片（${materialUsed}），创作时可直接选图复用。`
          : '统一管理上传实景照与 AI 作品，支持批量筛选与参考复用。',
      chips: [
        { label: '管理素材', href: '/dashboard/materials' },
        { label: '视图工厂选图', href: '/dashboard/visual-factory' },
      ],
    },
  ];

  return (
    <section className="ov-card ov-tools-panel" aria-labelledby="ov-tools-heading">
      <div className="ov-card-head">
        <h2 id="ov-tools-heading">快捷工作台</h2>
        <span className="ov-section-note">全部核心能力直达</span>
      </div>
      <div className="ov-tools-grid">
        {tools.map((tool) => (
          <div className="ov-tool-card" key={tool.href}>
            <Link href={tool.href} className="ov-tool-top">
              <span className="ov-tool-icon">
                <Icon name={tool.icon} size={20} />
              </span>
              <div className="ov-tool-copy">
                <div className="ov-tool-title-row">
                  <strong>{tool.title}</strong>
                  <Icon name="arrow" size={14} className="ov-tool-arrow" />
                </div>
                <p>{tool.description}</p>
              </div>
            </Link>
            <div className="ov-chip-row">
              {tool.chips.map((chip) => (
                <Link key={chip.label} href={chip.href} className="ov-shortcut-chip">
                  {chip.label}
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
