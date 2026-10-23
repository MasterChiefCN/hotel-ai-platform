import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, Card, ConfigProvider, Layout, Menu, Space, Tag, Typography } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import './styles.css';
const modules = [
  { key: 'foundation', label: '项目概览', detail: '工程结构、数据库模型、测试与开发环境。' },
  { key: 'users', label: '用户与工作空间', detail: '注册登录、会话管理、酒店成员与权限。' },
  { key: 'channels', label: '渠道与模型', detail: '兼容渠道接入、模型同步、能力与价格配置。' },
  { key: 'billing', label: '套餐与积分', detail: '订阅周期、额度批次、冻结结算与到期失效。' },
  { key: 'requests', label: '调用与任务', detail: '文本与图片测试工作台、调用用量与素材。' },
  { key: 'audit', label: '操作审计', detail: '权限、价格、套餐及积分调整记录。' },
];
function App() {
  const [selected, setSelected] = useState('foundation');
  const current = modules.find((item) => item.key === selected)!;
  return (
    <ConfigProvider locale={zhCN} theme={{ token: { colorPrimary: '#155f50', borderRadius: 8 } }}>
      <Layout className="shell">
        <Layout.Sider breakpoint="lg" collapsedWidth="0" width={232} theme="light">
          <div className="logo">
            Hotel AI<small>管理后台</small>
          </div>
          <Menu
            aria-label="后台导航"
            selectedKeys={[selected]}
            items={modules}
            onClick={({ key }) => setSelected(key)}
          />
        </Layout.Sider>
        <Layout>
          <Layout.Header className="topbar">
            酒店智能运营平台 <Tag>开发环境</Tag>
          </Layout.Header>
          <Layout.Content className="content">
            <Space direction="vertical" size="large" style={{ width: '100%' }}>
              <Alert
                type="info"
                showIcon
                message="后台功能按模块逐步接入"
                description="当前为开发骨架，尚未接入管理员认证与业务数据，请仅在本地运行。"
              />
              <div>
                <Typography.Text type="secondary">PLATFORM / FOUNDATION</Typography.Text>
                <Typography.Title level={1}>{current.label}</Typography.Title>
              </div>
              <Card>
                <Tag color={selected === 'foundation' ? 'green' : 'default'}>
                  {selected === 'foundation' ? '基础结构已建立' : '待实现'}
                </Tag>
                <Typography.Paragraph style={{ marginTop: 20 }}>
                  {current.detail}
                </Typography.Paragraph>
                <Typography.Paragraph type="secondary">
                  开发范围与验收要求见 docs/ROADMAP.md。
                </Typography.Paragraph>
              </Card>
            </Space>
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
