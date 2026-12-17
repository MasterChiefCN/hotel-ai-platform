import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Radio, Space, Table } from 'antd';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import {
  agentStarterIconLabels,
  agentStarterIconNames,
  agentStarterIconPaths,
  type AgentStarterIcon,
} from '../../../../../packages/contracts/src/agent-starter-icons';
import {
  agentStarterLimits,
  starterCover,
  type AgentStarterCard,
  type AgentStarterSettings,
} from '../../../../../packages/contracts/src/agent-starters';
import { WorkDrawer } from '../../design-system/components/WorkDrawer';
import { Icon } from '../../design-system/icons';
import { toast } from '../../shared/toast';
import { StarterCoverPicker, StarterThumbnail } from './StarterCoverPicker';
import './agent-starter-icons.css';

type StarterFields = Omit<AgentStarterCard, 'id' | 'icon'> & {
  icon: AgentStarterIcon | 'auto';
};
const emptyStarter: AgentStarterCard = { id: '', title: '', description: '', prompt: '' };
const endpoint = '/admin/agent/starters';
const editorId = 'agent-starter-editor';

export function AgentStartersTab() {
  const [settings, setSettings] = useState<AgentStarterSettings>();
  const [editing, setEditing] = useState<AgentStarterCard | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);

  async function load() {
    setLoading(true);
    setError('');
    setConflict(false);
    try {
      setSettings(await api<AgentStarterSettings>(endpoint));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function openEditor(card: AgentStarterCard) {
    setError('');
    setConflict(false);
    setEditing(card);
  }

  async function save(cards: AgentStarterCard[], success: string) {
    if (!settings) return;
    setSaving(true);
    setError('');
    setConflict(false);
    try {
      setSettings(
        await api<AgentStarterSettings>(endpoint, 'PATCH', { revision: settings.revision, cards }),
      );
      setEditing(null);
      toast.success(success);
    } catch (e) {
      setError(messageOf(e));
      setConflict(e instanceof ApiError && e.status === 409);
    } finally {
      setSaving(false);
    }
  }

  function move(index: number, step: number) {
    if (!settings || saving) return;
    const cards = [...settings.cards];
    const [card] = cards.splice(index, 1);
    cards.splice(index + step, 0, card);
    void save(cards, '滚动顺序已更新');
  }

  function submit({ icon, ...fields }: StarterFields) {
    if (!settings || !editing || uploading) return;
    const card: AgentStarterCard = {
      ...fields,
      id: editing.id || crypto.randomUUID(),
      ...(icon === 'auto' ? {} : { icon }),
    };
    const cards = editing.id
      ? settings.cards.map((item) => (item.id === card.id ? card : item))
      : [...settings.cards, card];
    void save(cards, '快捷卡片已保存');
  }

  return (
    <Space direction="vertical" size={12} className="module-stack">
      {error && !editing && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={<Button onClick={() => void load()}>刷新列表</Button>}
        />
      )}
      <Card
        title="快捷卡片"
        extra={
          <Button
            type="primary"
            disabled={
              loading || saving || !settings || settings.cards.length >= agentStarterLimits.cards
            }
            onClick={() => openEditor(emptyStarter)}
          >
            新增卡片
          </Button>
        }
      >
        <p className="settings-note">
          智能助手按下方顺序循环滚动。上移或下移后自动保存，点击卡片只预填内容。
        </p>
        <Table<AgentStarterCard>
          size="small"
          rowKey="id"
          dataSource={settings?.cards ?? []}
          loading={loading}
          pagination={false}
          scroll={{ x: 900 }}
          locale={{ emptyText: '暂无快捷卡片' }}
          columns={[
            { title: '顺序', width: 64, render: (_, __, index) => index + 1 },
            {
              title: '配图',
              width: 80,
              render: (_, card) => <StarterThumbnail cover={starterCover(card)} />,
            },
            { title: '卡片标题', dataIndex: 'title', width: 145, ellipsis: true },
            { title: '卡片说明', dataIndex: 'description', ellipsis: true },
            { title: '点击后预填', dataIndex: 'prompt', ellipsis: true },
            {
              title: '操作',
              width: 233,
              render: (_, card, index) => (
                <Space size={0}>
                  <Button
                    type="link"
                    aria-label={`上移 ${card.title}`}
                    disabled={loading || saving || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    上移
                  </Button>
                  <Button
                    type="link"
                    aria-label={`下移 ${card.title}`}
                    disabled={loading || saving || index + 1 === settings?.cards.length}
                    onClick={() => move(index, 1)}
                  >
                    下移
                  </Button>
                  <Button
                    type="link"
                    aria-label={`编辑 ${card.title}`}
                    disabled={loading || saving}
                    onClick={() => openEditor(card)}
                  >
                    编辑
                  </Button>
                  <Button
                    type="link"
                    danger
                    aria-label={`删除 ${card.title}`}
                    disabled={loading || saving}
                    onClick={() =>
                      settings &&
                      void save(
                        settings.cards.filter(({ id }) => id !== card.id),
                        '快捷卡片已删除',
                      )
                    }
                  >
                    删除
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>
      <WorkDrawer
        width={500}
        title={editing?.id ? '编辑快捷卡片' : '新增快捷卡片'}
        open={!!editing}
        onClose={() => {
          setEditing(null);
          setError('');
        }}
        busy={saving || uploading}
        footer={
          <Button
            type="primary"
            htmlType="submit"
            form={editorId}
            loading={saving}
            disabled={uploading}
          >
            保存卡片
          </Button>
        }
      >
        {error && (
          <Alert
            type="error"
            showIcon
            message={error}
            style={{ marginBottom: 16 }}
            action={
              conflict && (
                <Button
                  onClick={() => {
                    setEditing(null);
                    void load();
                  }}
                >
                  放弃编辑并刷新
                </Button>
              )
            }
          />
        )}
        {editing && (
          <Form<StarterFields>
            id={editorId}
            name={editorId}
            initialValues={{
              ...editing,
              cover: starterCover(editing),
              icon: editing.icon ?? 'auto',
            }}
            layout="vertical"
            disabled={saving || uploading}
            onFinish={submit}
          >
            <Form.Item label="卡片标题" name="title" rules={[{ required: true, whitespace: true }]}>
              <Input maxLength={agentStarterLimits.title} />
            </Form.Item>
            <Form.Item
              label="卡片说明"
              name="description"
              rules={[{ required: true, whitespace: true }]}
            >
              <Input maxLength={agentStarterLimits.description} />
            </Form.Item>
            <Form.Item
              label="点击后预填"
              name="prompt"
              rules={[{ required: true, whitespace: true }]}
            >
              <Input.TextArea rows={4} maxLength={agentStarterLimits.prompt} />
            </Form.Item>
            <Form.Item
              name="cover"
              label="卡片配图"
              extra="建议使用 4:3 图片，支持 PNG、JPEG、WebP，最大 10 MB。"
            >
              <StarterCoverPicker onBusy={setUploading} busy={uploading} />
            </Form.Item>
            <Form.Item noStyle shouldUpdate={(prev, next) => prev.cover !== next.cover}>
              {({ getFieldValue }) => (
                <Form.Item
                  hidden={getFieldValue('cover') !== 'icon'}
                  name="icon"
                  label="图标"
                  extra="「自动」按卡片标题和说明匹配图标。"
                >
                  <Radio.Group className="agent-starter-icon-picker" aria-label="图标">
                    <Radio.Button value="auto">
                      <span className="agent-starter-icon-option">
                        <Icon name="refresh" size={20} />
                        自动
                      </span>
                    </Radio.Button>
                    {agentStarterIconNames.map((name) => (
                      <Radio.Button value={name} key={name}>
                        <span className="agent-starter-icon-option">
                          <svg
                            width="20"
                            height="20"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d={agentStarterIconPaths[name]} />
                          </svg>
                          {agentStarterIconLabels[name]}
                        </span>
                      </Radio.Button>
                    ))}
                  </Radio.Group>
                </Form.Item>
              )}
            </Form.Item>
          </Form>
        )}
      </WorkDrawer>
    </Space>
  );
}
