'use client';

import { useState } from 'react';
import { Icon } from '../ui';

type HeroPane = 'agent' | 'visual' | 'ota';

const PANE_TABS: readonly { id: HeroPane; label: string }[] = [
  { id: 'agent', label: '智能助手' },
  { id: 'visual', label: '视图工厂' },
  { id: 'ota', label: 'OTA 运营' },
];

export function HeroSandbox() {
  const [pane, setPane] = useState<HeroPane>('agent');

  return (
    <div className="hp-sandbox" aria-label="工作台实时预览">
      <div className="hp-sandbox-bar">
        <span className="hp-sandbox-title">
          <span className="hp-pill-dot" aria-hidden="true" />
          工作台实时预览
        </span>
        <div className="hp-tablist" role="tablist" aria-label="切换预览工作台">
          {PANE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={pane === tab.id}
              className="hp-sandbox-tab"
              onClick={() => setPane(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {pane === 'agent' && (
        <div className="hp-sandbox-body" role="tabpanel" aria-label="智能助手示例预览">
          <div className="hp-sandbox-meta">
            <span className="hp-tag-blue">已自动加载：栖林精品度假酒店 · 档案与 Logo</span>
            <span className="muted">联网搜索 · 开启</span>
          </div>
          <div className="hp-prompt-bubble">
            <span className="hp-prompt-label">店长提问</span>
            本周末想推「两天一晚亲子微度假套餐」，帮我设计定价权益、小红书种草文案和 OTA
            房型卖点，再配一张竖版海报。
          </div>
          <div className="hp-plan-box">
            <div className="hp-plan-head">
              <span>任务计划 · 4/4 已完成</span>
              <span className="hp-tag-green">含 1 项配图提案</span>
            </div>
            <div className="hp-plan-steps">
              <div className="hp-plan-step">
                <span className="hp-check-ok" aria-hidden="true">
                  ✓
                </span>
                <span>读取酒店资料与房型设施</span>
              </div>
              <div className="hp-plan-step">
                <span className="hp-check-ok" aria-hidden="true">
                  ✓
                </span>
                <span>匹配「活动策划与种草」技能</span>
              </div>
              <div className="hp-plan-step">
                <span className="hp-check-ok" aria-hidden="true">
                  ✓
                </span>
                <span>生成定价 / 小红书 / OTA 卖点</span>
              </div>
              <div className="hp-plan-step">
                <span className="hp-check-dot" aria-hidden="true">
                  ●
                </span>
                <span>提交 3:4 宣传海报提案</span>
              </div>
            </div>
          </div>
          <div className="hp-deliverable-box">
            <strong>【把周末搬进森林】亲子舒睡套餐 · 建议价 ¥798 / 套</strong>
            <p>
              含亲子主题房 1 晚 + 两大一小早餐 + 自然手作课 + 14:00 延迟退房；附 3 组小红书标题与
              OTA 房型首屏三卖点。
            </p>
            <div className="hp-proposal-row">
              <span>配套海报提案：3:4 暖阳亲子氛围竖图</span>
              <span className="hp-proposal-chip">确认后生成</span>
            </div>
          </div>
        </div>
      )}

      {pane === 'visual' && (
        <div className="hp-sandbox-body" role="tabpanel" aria-label="视图工厂示例预览">
          <div className="hp-sandbox-meta">
            <strong>客房与空间 · 平衡窗外高光与室内暗部</strong>
            <span className="hp-tag-neutral">支持最多 30 张批量修图</span>
          </div>
          <div className="hp-sandbox-pair">
            <div className="hp-img-frame">
              <div className="hp-img-label">修前 · 逆光窗外过曝</div>
              <img
                src="/visual-factory/room-daylight-before.webp"
                alt="酒店客房修前原图示例：窗外过曝且室内偏暗"
                loading="eager"
                decoding="async"
              />
            </div>
            <div className="hp-img-frame is-after">
              <div className="hp-img-label">修后 · 通透自然光影</div>
              <img
                src="/visual-factory/room-daylight.webp"
                alt="酒店客房修后成品示例：窗外风景清晰且室内光线自然通透"
                loading="eager"
                decoding="async"
              />
            </div>
          </div>
          <div className="hp-sandbox-meta">
            <span className="muted">滑块对比 · 版本分支继续调整 · 自动入个人素材库</span>
            <a href="#modules" className="text-link">
              前往拖动滑块体验 <Icon name="arrow" size={14} />
            </a>
          </div>
        </div>
      )}

      {pane === 'ota' && (
        <div className="hp-sandbox-body" role="tabpanel" aria-label="OTA 运营示例预览">
          <div className="hp-sandbox-meta">
            <div className="hp-ota-platforms">
              <span className="hp-ota-pill is-active">携程</span>
              <span className="hp-ota-pill">美团</span>
              <span className="hp-ota-pill">飞猪</span>
              <span className="hp-ota-pill">抖音</span>
            </div>
            <span className="muted">差评管理工作台</span>
          </div>
          <div className="hp-ota-decision">
            <span>
              <strong>申诉结论：建议申诉</strong>
              参考方向：评价内容与入住事实明显不符
            </span>
            <span className="hp-tag-green">附证据清单</span>
          </div>
          <div className="hp-ota-checklist">
            <strong>建议核对证据清单（3 项）</strong>
            <span>☑ 入住登记系统订单核销记录（保留脱敏单号）</span>
            <span>☑ 退房查房无异常及客诉沟通时间轴截图</span>
            <span>☐ 补充前台接待监控时段截帧（如涉及服务争议）</span>
          </div>
          <div className="hp-deliverable-box">
            <strong>公开回复草稿</strong>
            <p>
              尊敬的宾客您好，感谢您对酒店的关注与反馈。经核查当日接待记录……（已隐藏客方隐私，请核对后自行发布）
            </p>
          </div>
        </div>
      )}

      <div className="hp-sandbox-foot">
        <span>全平台统一能力，打开工作台直接交付业务成果</span>
        <span>界面与案例仅作功能展示</span>
      </div>
    </div>
  );
}
