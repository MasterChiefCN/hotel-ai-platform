import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Avatar, Button, Drawer, Input, Menu, Modal } from 'antd';
import type { UserView } from '../../../../packages/contracts/src/identity';
import { Brand } from '../design-system/components/Brand';
import { Icon } from '../design-system/icons';
import { ToastViewport } from '../shared/toast';
import { ADMIN_GROUPS, ADMIN_MODULES, type AdminModuleKey } from './navigation';
import { CommandPalette } from './CommandPalette';

export function AppShell({
  user,
  currentKey,
  error,
  onNavigate,
  onLogout,
  children,
}: {
  user: UserView;
  currentKey: AdminModuleKey;
  error?: string;
  onNavigate: (module: AdminModuleKey, sub?: string) => void;
  onLogout: () => void;
  children: ReactNode;
}) {
  const [navSearch, setNavSearch] = useState('');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);

  const current = ADMIN_MODULES.find((m) => m.key === currentKey) ?? ADMIN_MODULES[0]!;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCmdkOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function go(module: AdminModuleKey, sub?: string) {
    onNavigate(module, sub);
    setNavSearch('');
    setMobileOpen(false);
  }

  const term = navSearch.trim().toLowerCase();
  const hasMatch = ADMIN_MODULES.some((m) =>
    `${m.label} ${m.keywords}`.toLowerCase().includes(term),
  );

  const navigation = (
    <div className="sidebar-content">
      <Brand />
      <div className="sidebar-search-row">
        <Input
          className="nav-search"
          aria-label="搜索功能"
          placeholder="搜索功能"
          prefix={<Icon name="search" size={16} />}
          value={navSearch}
          allowClear
          onChange={(e) => setNavSearch(e.target.value)}
        />
        <button
          type="button"
          className="cmdk-trigger-btn"
          aria-label="打开命令面板"
          title="快速跳转（⌘K / Ctrl+K）"
          onClick={() => setCmdkOpen(true)}
        >
          ⌘K
        </button>
      </div>
      <nav aria-label="管理模块">
        <Menu
          aria-label="后台导航"
          selectedKeys={[currentKey]}
          items={ADMIN_GROUPS.map((group) => ({
            type: 'group' as const,
            key: group,
            label: group,
            children: ADMIN_MODULES.filter(
              (m) => m.group === group && `${m.label} ${m.keywords}`.toLowerCase().includes(term),
            ).map((m) => ({
              key: m.key,
              label: m.label,
              icon: <Icon name={m.icon} size={17} />,
            })),
          })).filter((group) => group.children.length)}
          onClick={({ key }) => go(key as AdminModuleKey)}
        />
        {!hasMatch && <p className="nav-empty">没有匹配的功能</p>}
      </nav>
      <div className="account-menu">
        <Avatar size={36} aria-hidden="true">
          {user.username[0]?.toUpperCase() ?? 'A'}
        </Avatar>
        <div>
          <strong>{user.username}</strong>
          <small>平台管理员</small>
        </div>
        <Button
          type="text"
          aria-label="退出登录"
          title="退出登录"
          icon={<Icon name="logout" size={17} />}
          onClick={onLogout}
        />
      </div>
    </div>
  );

  return (
    <div className="shell">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        跳至主内容
      </a>
      <aside className="desktop-sidebar">{navigation}</aside>
      <Drawer
        title="导航"
        placement="left"
        width={288}
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        className="mobile-drawer"
        destroyOnHidden
      >
        {navigation}
      </Drawer>
      <div className="main-shell">
        <header className="topbar">
          <div className="toolbar-leading">
            <Button
              className="mobile-nav-toggle"
              type="text"
              aria-label="打开导航"
              aria-expanded={mobileOpen}
              icon={<Icon name="menu" size={18} />}
              onClick={() => setMobileOpen(true)}
            />
            <span className="breadcrumb-group">{current.group}</span>
            <span className="breadcrumb-divider">/</span>
            <span className="breadcrumb-current">{current.label}</span>
          </div>
          <div className="toolbar-trailing">
            <Button
              type="text"
              className="topbar-cmdk-btn"
              aria-label="快速跳转"
              icon={<Icon name="search" size={15} />}
              onClick={() => setCmdkOpen(true)}
            >
              快速跳转
            </Button>
            <Button
              type="text"
              aria-label="控制台帮助"
              title="控制台帮助"
              icon={<Icon name="help" size={16} />}
              onClick={() => setHelpOpen(true)}
            >
              使用帮助
            </Button>
            <Button
              type="text"
              href="/api/v1/auth/user-console"
              icon={<Icon name="home" size={16} />}
            >
              返回控制台
            </Button>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="content">
          {error && <Alert type="error" showIcon message={error} className="page-feedback" />}
          {children}
          <footer className="console-footer">
            <span>智宿AI · 管理控制台</span>
            <span>仅平台管理员可访问 · ⌘K 快速跳转</span>
          </footer>
        </main>
      </div>

      <CommandPalette open={cmdkOpen} onClose={() => setCmdkOpen(false)} onNavigate={go} />

      <Modal
        title="控制台帮助"
        open={helpOpen}
        onCancel={() => setHelpOpen(false)}
        footer={
          <Button type="primary" onClick={() => setHelpOpen(false)}>
            知道了
          </Button>
        }
      >
        <p>
          按 ⌘K / Ctrl+K 或使用侧栏搜索可快速进入运营总览、渠道模型、智能助手、创作模板、OTA
          运营、用户、套餐、微信支付与系统集成设置。支持直接收藏当前模块的网址。
        </p>
        <p>生成请求的超时核对位于“渠道与模型”的“超时核对”页签（#channels/reconciliation）。</p>
        <p>
          套餐每期固定 30 天，未使用积分不结转。“微信支付与对账”已升级为独立一级入口，可配置 Native
          扫码收款、查询订单与核对日账单。
        </p>
        <p>后台操作使用当前管理员登录会话授权，无二次密码弹窗，所有写操作均记入审计日志。</p>
      </Modal>

      <ToastViewport />
    </div>
  );
}
