import type { IconName } from '../design-system/icons';

export type AdminModuleKey =
  | 'overview'
  | 'call-logs'
  | 'channels'
  | 'agent'
  | 'visual-factory'
  | 'ota'
  | 'users'
  | 'billing'
  | 'payments'
  | 'promotion'
  | 'materials'
  | 'announcements'
  | 'home-cases'
  | 'hotel-suppliers'
  | 'storage'
  | 'smtp'
  | 'social-login'
  | 'auth-management'
  | 'platform-settings';

export type AdminGroupName = '工作台' | 'AI 能力与内容' | '用户与商业化' | '系统设置';

export interface AdminModuleMeta {
  key: AdminModuleKey;
  label: string;
  group: AdminGroupName;
  icon: IconName;
  keywords: string;
  defaultSub?: string;
}

export const ADMIN_GROUPS: readonly AdminGroupName[] = [
  '工作台',
  'AI 能力与内容',
  '用户与商业化',
  '系统设置',
];

export const ADMIN_MODULES: readonly AdminModuleMeta[] = [
  {
    key: 'overview',
    label: '运营总览',
    group: '工作台',
    icon: 'dashboard',
    keywords: 'overview dashboard home todo health 运营 总览 工作台 待办 健康',
  },
  {
    key: 'call-logs',
    label: 'AI 调用日志',
    group: '工作台',
    icon: 'activity',
    keywords: 'logs usage activity ai 调用 日志 生成 生图 视频 使用记录',
  },
  {
    key: 'channels',
    label: '渠道与模型',
    group: 'AI 能力与内容',
    icon: 'channels',
    keywords: 'channel model provider llm reconciliation 渠道 模型 路由 价格 超时 核对',
    defaultSub: 'channels',
  },
  {
    key: 'agent',
    label: '智能助手',
    group: 'AI 能力与内容',
    icon: 'sparkle',
    keywords: 'agent pi skill search feedback 智能 助手 技能 联网 搜索 反馈',
    defaultSub: 'settings',
  },
  {
    key: 'visual-factory',
    label: '创作模板',
    group: 'AI 能力与内容',
    icon: 'template',
    keywords: 'visual factory template image card 视图 工厂 创作 模板 风格 卡片',
  },
  {
    key: 'ota',
    label: 'OTA 运营',
    group: 'AI 能力与内容',
    icon: 'globe',
    keywords: 'ota 运营 差评 申诉 报备 规则 长图 平台信息',
    defaultSub: 'information',
  },
  {
    key: 'home-cases',
    label: '首页案例',
    group: 'AI 能力与内容',
    icon: 'template',
    keywords: 'homepage cases landing 首页 案例 效果 展示',
  },
  {
    key: 'hotel-suppliers',
    label: '酒店用品供应商',
    group: 'AI 能力与内容',
    icon: 'cube',
    keywords: 'hotel supplier products 酒店用品 供应商 耗材 消耗品',
  },
  {
    key: 'users',
    label: '用户管理',
    group: '用户与商业化',
    icon: 'users',
    keywords: 'user account role status 360 用户 账号 权限 停用',
  },
  {
    key: 'billing',
    label: '套餐与积分',
    group: '用户与商业化',
    icon: 'credits',
    keywords: 'billing plan credit order ledger 套餐 积分 订阅 订单 流水',
    defaultSub: 'plans',
  },
  {
    key: 'payments',
    label: '微信支付与对账',
    group: '用户与商业化',
    icon: 'wallet',
    keywords: 'payment wechat native reconciliation 微信 支付 扫码 收款 对账',
    defaultSub: 'configuration',
  },
  {
    key: 'promotion',
    label: '推广管理',
    group: '用户与商业化',
    icon: 'speaker',
    keywords: 'promotion referral poster 推广 海报 奖励 积分 冲正',
  },
  {
    key: 'materials',
    label: '素材库管理',
    group: '用户与商业化',
    icon: 'folder',
    keywords: 'material asset media quota storage 素材 图片 容量 配额',
  },
  {
    key: 'announcements',
    label: '系统公告',
    group: '用户与商业化',
    icon: 'speaker',
    keywords: 'announcement notice 系统 公告 通知 发布',
  },
  {
    key: 'storage',
    label: '文件存储',
    group: '系统设置',
    icon: 'cube',
    keywords: 'storage cos local cdn 腾讯云 对象存储 文件 本地 设置',
  },
  {
    key: 'smtp',
    label: 'SMTP 与邮件验证',
    group: '系统设置',
    icon: 'mail',
    keywords: 'smtp email mail verify 邮件 邮箱 验证 设置',
  },
  {
    key: 'social-login',
    label: '第三方登录',
    group: '系统设置',
    icon: 'lock',
    keywords: 'social wechat oauth login 微信 第三方 登录 关联',
  },
  {
    key: 'auth-management',
    label: '注册与账号安全',
    group: '系统设置',
    icon: 'lock',
    keywords: 'auth sms 注册 手机 短信 登录 日志 找回 密码',
  },
  {
    key: 'platform-settings',
    label: '平台设置',
    group: '系统设置',
    icon: 'settings',
    keywords: 'platform settings guest mode preview 平台 设置 游客 模式 预览 开关',
  },
];
