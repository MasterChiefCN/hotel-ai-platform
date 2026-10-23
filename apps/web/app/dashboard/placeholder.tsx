import Link from 'next/link';
import { ComingBadge, Geometry, Icon, PageHeading } from '../ui';
export default function Placeholder({ visual = false }: { visual?: boolean }) {
  return (
    <section className="placeholder-page">
      <PageHeading
        title={visual ? '视图工厂' : '运营策划'}
        description={visual ? '让酒店的每一个想法，有形可见。' : '把经营想法，整理成下一步行动。'}
      />
      <div className="placeholder-content">
        <Geometry variant={visual ? 'visual' : 'operations'} />
        <ComingBadge />
        <h2>{visual ? '从一个想法，到一幅好画面。' : '你的运营灵感，即将在这里展开。'}</h2>
        <p>
          {visual
            ? '面向酒店场景的 AI 视觉创作空间正在准备中。'
            : '面向 OTA 运营与营销策划的 AI 工作台正在准备中。'}
        </p>
        <small>功能上线后可在此使用，目前无需{visual ? '上传素材' : '填写任何信息'}。</small>
        <div className="future-capabilities">
          {(visual
            ? [
                { icon: 'image' as const, title: '营销海报' },
                { icon: 'document' as const, title: '内容配图' },
                { icon: 'bulb' as const, title: '视觉灵感' },
              ]
            : [
                { icon: 'chart' as const, title: 'OTA 运营' },
                { icon: 'speaker' as const, title: '营销策划' },
                { icon: 'bulb' as const, title: '活动灵感' },
              ]
          ).map((item) => (
            <div key={item.title}>
              <Icon name={item.icon} size={26} />
              <strong>{item.title}</strong>
              <small>规划中</small>
            </div>
          ))}
        </div>
        <Link href="/dashboard" className="button outline">
          <span aria-hidden="true">←</span> 返回概览
        </Link>
      </div>
    </section>
  );
}
