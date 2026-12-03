'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { usePublicSession } from '../chrome';
import { Icon } from '../ui';

type ModuleId = 'agent' | 'visual' | 'ota' | 'materials';
type CompareSceneId = 'room' | 'food' | 'facade';

const MODULE_TABS: readonly { id: ModuleId; label: string }[] = [
  { id: 'agent', label: '01 智能助手' },
  { id: 'visual', label: '02 视图工厂' },
  { id: 'ota', label: '03 OTA 运营' },
  { id: 'materials', label: '04 个人素材库' },
];

const COMPARE_SCENES: Record<
  CompareSceneId,
  { label: string; beforeSrc: string; afterSrc: string; altBefore: string; altAfter: string }
> = {
  room: {
    label: '客房窗光平衡',
    beforeSrc: '/visual-factory/room-daylight-before.webp',
    afterSrc: '/visual-factory/room-daylight.webp',
    altBefore: '客房窗光平衡修前原图示例',
    altAfter: '客房窗光平衡修后成图示例',
  },
  food: {
    label: '菜品商业换景',
    beforeSrc: '/visual-factory/food-background-before.webp',
    afterSrc: '/visual-factory/food-background.webp',
    altBefore: '餐饮菜品换景修前原图示例',
    altAfter: '餐饮菜品换景修后主图示例',
  },
  facade: {
    label: '外立面晴天修正',
    beforeSrc: '/visual-factory/facade-sky-before.webp',
    afterSrc: '/visual-factory/facade-sky.webp',
    altBefore: '酒店外立面阴天修前原图示例',
    altAfter: '酒店外立面晴天修后成图示例',
  },
};

export function ModuleShowcase() {
  const { user, options } = usePublicSession();
  const [activeModule, setActiveModule] = useState<ModuleId>('agent');
  const [compareScene, setCompareScene] = useState<CompareSceneId>('room');
  const [comparePct, setComparePct] = useState(50);
  const draggingRef = useRef(false);

  const canBrowseGuest = Boolean(user || options?.guestModeEnabled);

  function moduleHref(path: string) {
    return canBrowseGuest ? path : `/login?returnTo=${encodeURIComponent(path)}`;
  }

  function actionLabel() {
    if (user) return '进入工作台';
    if (options?.guestModeEnabled) return '免注册预览工作台';
    return '登录后进入工作台';
  }

  function updateFromPointer(stage: HTMLDivElement, clientX: number) {
    const rect = stage.getBoundingClientRect();
    if (!rect.width) return;
    const raw = ((clientX - rect.left) / rect.width) * 100;
    setComparePct(Math.round(Math.max(5, Math.min(95, raw))));
  }

  const currentScene = COMPARE_SCENES[compareScene];

  return (
    <section id="modules" className="hp-section" aria-labelledby="hp-modules-title">
      <div className="hp-section-head">
        <div>
          <p className="hp-section-kicker">核心工作台</p>
          <h2 id="hp-modules-title" className="hp-section-title">
            四大专精模块，覆盖酒店经营全日常
          </h2>
          <p className="hp-section-desc">
            不再靠通用聊天框硬凑，每个模块都针对酒店真实业务流专门设计。
          </p>
        </div>
        <div className="hp-module-tabs" role="tablist" aria-label="核心工作台切换">
          {MODULE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeModule === tab.id}
              className="hp-module-tab"
              onClick={() => setActiveModule(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeModule === 'agent' && (
        <div className="hp-module-panel" role="tabpanel" aria-label="智能助手模块介绍">
          <div className="hp-panel-info">
            <div>
              <div className="hp-panel-top">
                <span className="hp-route-chip">/dashboard/agent</span>
                <span className="hp-tag-blue">文案 · 方案 · 联网 · 配图</span>
              </div>
              <h3>懂你家酒店的 AI 运营助手</h3>
              <p>
                一次录入酒店定位、房型卖点、客群与透明
                Logo，后续每次对话自动沿用；需要配图时先给出提案卡，经你确认后再扣费生图，绝不盲目消耗积分。
              </p>
              <ul className="hp-bullet-list">
                <li>
                  <span className="hp-bullet-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    <strong>酒店档案与偏好记忆</strong>：独立加密保存，跨多轮对话自动贴合酒店调性。
                  </span>
                </li>
                <li>
                  <span className="hp-bullet-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    <strong>专业技能自动匹配</strong>
                    ：涵盖活动策划、小红书种草、私域话术等，支持手动开关。
                  </span>
                </li>
                <li>
                  <span className="hp-bullet-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    <strong>联网搜索与工作台画板</strong>：实时查节点热点，方案文档、图片与 OTA
                    成果右侧分栏直览。
                  </span>
                </li>
              </ul>
            </div>
            <div className="hp-panel-foot">
              <span>参考图最多支持 30 张 · 对话内直接多轮改写</span>
              <Link href={moduleHref('/dashboard/agent')} className="text-link">
                {actionLabel()} <Icon name="arrow" size={14} />
              </Link>
            </div>
          </div>

          <div className="hp-panel-stage">
            <div className="hp-stage-head">
              <strong>常用快捷开场（点击即预填需求）</strong>
              <span className="muted">Agent Studio</span>
            </div>
            <div className="hp-starter-mini-grid">
              <div className="hp-mini-card">
                <strong>节日促销策划</strong>
                <p>生成套餐定价、权益拆解与朋友圈转化文案</p>
              </div>
              <div className="hp-mini-card">
                <strong>小红书种草笔记</strong>
                <p>3 组吸睛标题 + 真实入住视角正文与标签</p>
              </div>
              <div className="hp-mini-card">
                <strong>老客私域复购</strong>
                <p>淡季社群预热话术 + 会员早鸟立减活动卡</p>
              </div>
            </div>
            <div className="hp-studio-mock">
              <div className="hp-panel-top">
                <strong>右侧 Studio 成果画板预览</strong>
                <div className="hp-studio-tabs">
                  <span className="hp-studio-pill is-active">方案文档</span>
                  <span className="hp-studio-pill">图片与 OTA</span>
                  <span className="hp-studio-pill">计划与来源</span>
                </div>
              </div>
              <div className="hp-studio-doc">
                <div>
                  <strong>标题结构：</strong>
                  【周末亲子微度假】家庭主题房｜两大一小含早+手作营+14点延退
                </div>
                <div>
                  <strong>首屏卖点：</strong>① 40 分钟直达近郊 ② 一价全含省心遛娃 ③
                  延迟退房睡到自然醒
                </div>
                <div style={{ color: 'var(--accent)', marginTop: 4 }}>
                  ✦ 已生成配套竖版宣传海报提案，批准后将带上酒店 Logo 统一出图
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeModule === 'visual' && (
        <div className="hp-module-panel" role="tabpanel" aria-label="视图工厂模块介绍">
          <div className="hp-panel-info">
            <div>
              <div className="hp-panel-top">
                <span className="hp-route-chip">/dashboard/visual-factory</span>
                <span className="hp-tag-blue">4 大场景 · 30 张动作卡</span>
              </div>
              <h3>酒店专属 AI 视图工厂</h3>
              <p>
                手机随手拍的客房、大堂、菜品照片，选好对应动作卡一键精修；支持基于任意可用旧版本继续微调，并可一次上传最多
                30 张逐张批量处理。
              </p>
              <div className="hp-vf-grid">
                <div className="hp-vf-box">
                  <strong>客房与空间 · 8 卡</strong>
                  <span>补光 / 铺平床品 / 清理杂物 / 天空 / 清场</span>
                </div>
                <div className="hp-vf-box">
                  <strong>餐饮美食 · 10 卡</strong>
                  <span>换背景 / 换餐具 / 多图套餐 / 餐厅补光</span>
                </div>
                <div className="hp-vf-box">
                  <strong>营销宣传 · 12 卡</strong>
                  <span>客房餐饮促销 / 婚宴会务 / 节日海报</span>
                </div>
                <div className="hp-vf-box">
                  <strong>自由创作 · 自定义</strong>
                  <span>保存个人高频模板，一键复用创作描述</span>
                </div>
              </div>
            </div>
            <div className="hp-panel-foot">
              <span>示例图仅作场景示意，不构成真实生成效果承诺</span>
              <Link href={moduleHref('/dashboard/visual-factory')} className="text-link">
                {actionLabel()} <Icon name="arrow" size={14} />
              </Link>
            </div>
          </div>

          <div className="hp-panel-stage">
            <div className="hp-compare-controls">
              <div className="hp-scene-switch" role="group" aria-label="切换修图对比场景">
                {(Object.keys(COMPARE_SCENES) as CompareSceneId[]).map((sceneId) => (
                  <button
                    key={sceneId}
                    type="button"
                    aria-pressed={compareScene === sceneId}
                    className="hp-scene-btn"
                    onClick={() => setCompareScene(sceneId)}
                  >
                    {COMPARE_SCENES[sceneId].label}
                  </button>
                ))}
              </div>
              <span className="muted" style={{ fontSize: 12 }}>
                左右拖动滑块对比
              </span>
            </div>

            <div
              className="hp-compare-stage"
              onPointerDown={(e) => {
                draggingRef.current = true;
                e.currentTarget.setPointerCapture?.(e.pointerId);
                updateFromPointer(e.currentTarget, e.clientX);
              }}
              onPointerMove={(e) => {
                if (draggingRef.current) {
                  updateFromPointer(e.currentTarget, e.clientX);
                }
              }}
              onPointerUp={() => {
                draggingRef.current = false;
              }}
              onPointerCancel={() => {
                draggingRef.current = false;
              }}
            >
              <img
                src={currentScene.afterSrc}
                alt={currentScene.altAfter}
                className="hp-compare-img"
                draggable={false}
                loading="eager"
                decoding="async"
              />
              <div
                className="hp-compare-before-wrap"
                style={{ clipPath: `inset(0 ${100 - comparePct}% 0 0)` }}
              >
                <img
                  src={currentScene.beforeSrc}
                  alt={currentScene.altBefore}
                  className="hp-compare-img"
                  draggable={false}
                  loading="eager"
                  decoding="async"
                />
              </div>
              <span className="hp-compare-badge is-before">修前原图</span>
              <span className="hp-compare-badge is-after">AI 修后成品</span>
              <div className="hp-compare-handle" style={{ left: `${comparePct}%` }}>
                <div className="hp-compare-knob" aria-hidden="true">
                  ⇄
                </div>
              </div>
            </div>

            <div className="hp-range-row">
              <span>对比位置</span>
              <input
                type="range"
                min={5}
                max={95}
                value={comparePct}
                onChange={(e) => setComparePct(Number(e.target.value))}
                aria-label="调整修前修后对比位置"
              />
              <span className="hp-range-pct">{comparePct}%</span>
            </div>
          </div>
        </div>
      )}

      {activeModule === 'ota' && (
        <div className="hp-module-panel" role="tabpanel" aria-label="OTA 运营模块介绍">
          <div className="hp-panel-info">
            <div>
              <div className="hp-panel-top">
                <span className="hp-route-chip">/dashboard/ota</span>
                <span className="hp-tag-blue">携程 · 美团 · 飞猪 · 抖音</span>
              </div>
              <h3>OTA 运营三件套 + 平台资讯</h3>
              <p>
                聚焦酒店 OTA
                日常最高频的三个痛点：差评申诉应对、客人异常行为报备，以及高转化详情页长图排版。所有结果均供核对后自行发布，不绑定
                OTA 账号、安全可控。
              </p>
              <ul className="hp-bullet-list">
                <li>
                  <span className="hp-bullet-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    <strong>差评管理</strong>
                    ：传评价截图即可生成公开回复、申诉结论（建议 / 暂不建议）与核对证据清单。
                  </span>
                </li>
                <li>
                  <span className="hp-bullet-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    <strong>异常行为报备</strong>：支持携程 /
                    美团报备分类与客观话术，未知信息自动保留占位符防误填。
                  </span>
                </li>
                <li>
                  <span className="hp-bullet-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    <strong>详情页长图（免费排版）</strong>：商务 / 情侣 / 时尚 3 套预设版式，最多
                    22 图，排版导出 0 积分收费。
                  </span>
                </li>
              </ul>
            </div>
            <div className="hp-panel-foot">
              <span>另含「OTA 平台信息」栏目，免订阅即可阅览</span>
              <Link href={moduleHref('/dashboard/ota')} className="text-link">
                {actionLabel()} <Icon name="arrow" size={14} />
              </Link>
            </div>
          </div>

          <div className="hp-panel-stage">
            <div className="hp-starter-mini-grid">
              <div className="hp-mini-card" style={{ borderColor: 'var(--ink)' }}>
                <strong>差评管理</strong>
                <p>4 平台截图识图 + 申诉决策与证据清单</p>
              </div>
              <div className="hp-mini-card">
                <strong>异常报备</strong>
                <p>携程 8 类 / 美团 6 类合规备案话术</p>
              </div>
              <div className="hp-mini-card">
                <strong>详情页长图</strong>
                <p style={{ color: '#067647', fontWeight: 500 }}>
                  排版 0 积分 · 最多 22 图 · JPG/PNG
                </p>
              </div>
            </div>
            <div className="hp-studio-mock">
              <div className="hp-panel-top">
                <strong>详情页长图工作台 · 3 套固定视觉版式</strong>
                <div className="hp-studio-tabs">
                  <span className="hp-studio-pill is-active">商务轻奢</span>
                  <span className="hp-studio-pill">浪漫情侣</span>
                  <span className="hp-studio-pill">时尚精品</span>
                </div>
              </div>
              <div className="hp-vf-grid" style={{ marginTop: 4 }}>
                <div className="hp-studio-doc">
                  <strong style={{ color: 'var(--accent)' }}>概览头图 + 3 小图</strong>
                  <div>支持整页或单板块 AI 文案润色，采用建议不重复扣费</div>
                </div>
                <div className="hp-studio-doc">
                  <strong>6 个可折叠正文板块</strong>
                  <div>每板块 3 图 + 3 卖点，空模块自动省略，1000px 宽高清导出</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeModule === 'materials' && (
        <div className="hp-module-panel" role="tabpanel" aria-label="个人素材库模块介绍">
          <div className="hp-panel-info">
            <div>
              <div className="hp-panel-top">
                <span className="hp-route-chip">/dashboard/materials</span>
                <span className="hp-tag-blue">1 GiB 个人私有库</span>
              </div>
              <h3>统一沉淀酒店图片资产，随用随取</h3>
              <p>
                手机上传的实拍图、视图工厂修好的成品图、OTA
                排出的详情页长图自动统一归档，长期保留，不随积分或订阅周期重置清零。
              </p>
              <ul className="hp-bullet-list">
                <li>
                  <span className="hp-bullet-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    <strong>跨模块零重复上传</strong>
                    ：助手配图、视图工厂修图、OTA 长图均可从素材库一键选图复用。
                  </span>
                </li>
                <li>
                  <span className="hp-bullet-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    <strong>文件夹与来源快筛</strong>：区分上传原图、AI 作品与 OTA
                    长图，支持关键词搜索与批量操作。
                  </span>
                </li>
                <li>
                  <span className="hp-bullet-dot" aria-hidden="true">
                    ·
                  </span>
                  <span>
                    <strong>数据严格按账号隔离</strong>：个人空间私有管理，支持原图无损下载。
                  </span>
                </li>
              </ul>
            </div>
            <div className="hp-panel-foot">
              <span>支持拖拽批量上传 · 单图最高 10 MiB</span>
              <Link href={moduleHref('/dashboard/materials')} className="text-link">
                {actionLabel()} <Icon name="arrow" size={14} />
              </Link>
            </div>
          </div>

          <div className="hp-panel-stage">
            <div className="hp-stage-head">
              <strong>个人容量概览（示意）</strong>
              <div className="hp-range-row">
                <span>已用 342 MiB / 1.00 GiB</span>
                <div className="hp-quota-bar" aria-hidden="true">
                  <div style={{ width: '18%', background: '#171717' }} />
                  <div style={{ width: '12%', background: '#2563eb' }} />
                  <div style={{ width: '5%', background: '#067647' }} />
                </div>
              </div>
            </div>
            <div className="hp-mat-grid">
              <div className="hp-mat-card">
                <img
                  src="/visual-factory/room.webp"
                  alt="酒店客房实景示例缩略图"
                  loading="lazy"
                  decoding="async"
                />
                <div className="hp-mat-meta">
                  <span className="hp-tag-neutral">上传原图</span>
                  <span className="muted">2.4 MB</span>
                </div>
              </div>
              <div className="hp-mat-card" style={{ borderColor: '#bfdbfe' }}>
                <img
                  src="/visual-factory/promo.webp"
                  alt="酒店营销海报示例缩略图"
                  loading="lazy"
                  decoding="async"
                />
                <div className="hp-mat-meta">
                  <span className="hp-tag-blue">AI 生成</span>
                  <span className="muted">1.8 MB</span>
                </div>
              </div>
              <div className="hp-mat-card">
                <img
                  src="/visual-factory/food.webp"
                  alt="餐饮出品图示例缩略图"
                  loading="lazy"
                  decoding="async"
                />
                <div className="hp-mat-meta">
                  <span className="hp-tag-green">OTA 排版</span>
                  <span className="muted">4.1 MB</span>
                </div>
              </div>
            </div>
            <div className="hp-studio-mock">
              <div className="hp-panel-top">
                <span>支持多图选中后一键带入视图工厂修图或下载原图</span>
                <span className="hp-tag-neutral">长期私有留存</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
