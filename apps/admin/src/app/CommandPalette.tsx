import { useEffect, useMemo, useRef, useState } from 'react';
import { Input, Modal, type InputRef } from 'antd';
import { Icon, type IconName } from '../design-system/icons';
import { ADMIN_MODULES, type AdminModuleKey } from './navigation';

interface PaletteAction {
  id: string;
  label: string;
  group: string;
  keywords: string;
  icon: IconName;
  module: AdminModuleKey;
  sub?: string;
}

const DEEP_ACTIONS: PaletteAction[] = [
  {
    id: 'act-reconcile',
    label: '处理模型超时核对',
    group: '高频运维',
    keywords: 'timeout unknown reconcile 超时 核对',
    icon: 'channels',
    module: 'channels',
    sub: 'reconciliation',
  },
  {
    id: 'act-global-models',
    label: '全平台默认文本与图片模型设置',
    group: '高频运维',
    keywords: 'global limits tokens 全平台 模型 上限',
    icon: 'channels',
    module: 'channels',
    sub: 'generation',
  },
  {
    id: 'act-platform-models',
    label: '平台模型路由与积分价格',
    group: '高频运维',
    keywords: 'route price 模型 路由 价格',
    icon: 'channels',
    module: 'channels',
    sub: 'models',
  },
  {
    id: 'act-orders',
    label: '订阅订单与线下收款确认',
    group: '商业化',
    keywords: 'order offline confirm refund 订单 线下 收款 退款',
    icon: 'credits',
    module: 'billing',
    sub: 'orders',
  },
  {
    id: 'act-accounts',
    label: '用户积分余额与账务明细',
    group: '商业化',
    keywords: 'ledger balance credit 积分 余额 流水 明细',
    icon: 'credits',
    module: 'billing',
    sub: 'accounts',
  },
  {
    id: 'act-pay-reconcile',
    label: '微信交易日账单对账与查单',
    group: '商业化',
    keywords: 'wechat bill reconcile 微信 对账 查单',
    icon: 'wallet',
    module: 'payments',
    sub: 'reconciliation',
  },
  {
    id: 'act-agent-skills',
    label: '管理与导入助手 Markdown 技能',
    group: 'AI 能力',
    keywords: 'skill markdown 技能 导入',
    icon: 'sparkle',
    module: 'agent',
    sub: 'skills',
  },
  {
    id: 'act-agent-feedback',
    label: '查看智能助手效果反馈统计',
    group: 'AI 能力',
    keywords: 'feedback helpful 效果 反馈 统计',
    icon: 'chart',
    module: 'agent',
    sub: 'feedback',
  },
  {
    id: 'act-ota-rules',
    label: '维护 OTA AI 规则库',
    group: 'AI 能力',
    keywords: 'ota rule appeal incident 规则 差评 报备',
    icon: 'globe',
    module: 'ota',
    sub: 'rules',
  },
];

export function CommandPalette({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (module: AdminModuleKey, sub?: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<InputRef>(null);

  const items = useMemo<PaletteAction[]>(() => {
    const modules: PaletteAction[] = ADMIN_MODULES.map((m) => ({
      id: `mod-${m.key}`,
      label: m.label,
      group: m.group,
      keywords: m.keywords,
      icon: m.icon,
      module: m.key,
    }));
    const all = [...DEEP_ACTIONS, ...modules];
    const term = query.trim().toLowerCase();
    if (!term) return all;
    return all.filter((item) =>
      `${item.label} ${item.group} ${item.keywords}`.toLowerCase().includes(term),
    );
  }, [query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const timer = setTimeout(() => inputRef.current?.focus(), 40);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  function select(item: PaletteAction) {
    onNavigate(item.module, item.sub);
    onClose();
  }

  return (
    <Modal
      title="快速跳转"
      open={open}
      footer={null}
      width={540}
      className="command-palette-modal"
      onCancel={onClose}
      destroyOnHidden
    >
      <div className="command-palette-input">
        <Input
          ref={inputRef}
          aria-label="命令面板搜索"
          placeholder="输入模块名称或快捷操作（如：核对、微信、技能、卡片）…"
          prefix={<Icon name="search" size={16} />}
          value={query}
          allowClear
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (!items.length) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIndex((prev) => (prev + 1) % items.length);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const target = items[activeIndex];
              if (target) select(target);
            }
          }}
        />
      </div>
      <div className="command-palette-list" role="listbox" aria-label="快捷指令列表">
        {items.length === 0 ? (
          <div className="empty-state">没有匹配的管理模块或快捷入口</div>
        ) : (
          items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              className={`command-palette-item${idx === activeIndex ? ' is-active' : ''}`}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => select(item)}
            >
              <span className="command-palette-item-main">
                <Icon name={item.icon} size={16} />
                <span>{item.label}</span>
              </span>
              <span className="command-palette-group">{item.group}</span>
            </button>
          ))
        )}
      </div>
    </Modal>
  );
}
