import { useCallback, useEffect, useState } from 'react';
import { Alert, Tabs } from 'antd';
import { api, messageOf } from '../../../../../packages/client/src';
import type {
  ChannelDetail,
  ChannelView,
  PlatformModelView,
} from '../../../../../packages/contracts/src/channels';
import type {
  GenerationReconciliationPage,
  GlobalGenerationSettings,
} from '../../../../../packages/contracts/src/generation';
import { PageShell } from '../../design-system/components/PageShell';
import { GlobalActiveStrip } from './GlobalActiveStrip';
import { GlobalModelSettingsTab } from './GlobalModelSettingsTab';
import { PlatformModelsTab } from './PlatformModelsTab';
import { ProviderWorkspace } from './ProviderWorkspace';
import { ReconciliationTab } from './ReconciliationTab';

export type ChannelsSubTab = 'channels' | 'models' | 'generation' | 'reconciliation';

export function ChannelsPage({
  subTab,
  onSubTabChange,
}: {
  subTab?: string;
  onSubTabChange?: (sub: string) => void;
}) {
  const activeTab: ChannelsSubTab =
    subTab === 'models' || subTab === 'generation' || subTab === 'reconciliation'
      ? subTab
      : 'channels';

  const [channels, setChannels] = useState<ChannelView[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<ChannelDetail | null>(null);
  const [allDetails, setAllDetails] = useState<ChannelDetail[]>([]);
  const [models, setModels] = useState<PlatformModelView[]>([]);
  const [globalSettings, setGlobalSettings] = useState<GlobalGenerationSettings>();
  const [reconciliationTotal, setReconciliationTotal] = useState<number>(0);
  const [pendingOpenModelId, setPendingOpenModelId] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState('');

  const loadDetail = useCallback(async (id: string) => {
    setLoadingDetail(true);
    try {
      const detail = await api<ChannelDetail>(`/admin/channels/${id}`);
      setSelectedDetail(detail);
      setAllDetails((prev) => {
        const exists = prev.some((d) => d.id === detail.id);
        return exists ? prev.map((d) => (d.id === detail.id ? detail : d)) : [...prev, detail];
      });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const loadAll = useCallback(
    async (preferId?: string) => {
      setError('');
      try {
        const [channelList, modelList, settingsData, reconciliationData] = await Promise.all([
          api<ChannelView[]>('/admin/channels'),
          api<PlatformModelView[]>('/admin/models'),
          api<GlobalGenerationSettings>('/admin/generation-settings'),
          api<GenerationReconciliationPage>('/admin/generations/reconciliation?page=1').catch(
            () => null,
          ),
        ]);
        setChannels(channelList);
        setModels(modelList);
        setGlobalSettings(settingsData);
        if (reconciliationData) setReconciliationTotal(reconciliationData.total);

        const activeList = channelList.filter((c) => !c.archivedAt);
        const nextId =
          (preferId && activeList.some((c) => c.id === preferId) && preferId) ||
          (selectedId && activeList.some((c) => c.id === selectedId) && selectedId) ||
          activeList[0]?.id ||
          null;
        setSelectedId(nextId);

        const details = await Promise.all(
          activeList.map((c) => api<ChannelDetail>(`/admin/channels/${c.id}`)),
        );
        setAllDetails(details);
        setSelectedDetail(nextId ? (details.find((d) => d.id === nextId) ?? null) : null);
      } catch (e) {
        setError(messageOf(e));
      }
    },
    [selectedId],
  );

  useEffect(() => {
    void loadAll();
  }, []);

  function selectChannel(id: string) {
    setSelectedId(id);
    const cached = allDetails.find((d) => d.id === id) ?? null;
    setSelectedDetail(cached);
    void loadDetail(id);
  }

  function updateDetail(next: ChannelDetail) {
    setSelectedDetail(next);
    setAllDetails((prev) => prev.map((d) => (d.id === next.id ? next : d)));
  }

  function switchTab(next: string) {
    if (onSubTabChange) onSubTabChange(next);
  }

  function handleConfigureUpstream(channelId: string, modelId: string) {
    selectChannel(channelId);
    setPendingOpenModelId(modelId);
    switchTab('channels');
  }

  return (
    <PageShell
      title="渠道与模型"
      description="配置上游 API 渠道、模型路由与积分费率版本、全平台默认模型限额，以及超时核对。"
    >
      {error && <Alert type="error" showIcon message={error} />}

      <GlobalActiveStrip
        settings={globalSettings}
        models={models}
        channels={allDetails}
        onConfigureUpstream={handleConfigureUpstream}
        onSwitchToGlobalTab={() => switchTab('generation')}
      />

      <Tabs
        className="module-tabs"
        activeKey={activeTab}
        onChange={switchTab}
        items={[
          {
            key: 'channels',
            label: '渠道与上游模型',
            children: (
              <ProviderWorkspace
                channels={channels}
                allDetails={allDetails}
                platformModels={models}
                selectedChannelId={selectedId}
                detail={selectedDetail}
                loadingDetail={loadingDetail}
                pendingOpenModelId={pendingOpenModelId}
                onClearPendingOpenModel={() => setPendingOpenModelId(null)}
                onSelectChannel={selectChannel}
                onDetailUpdated={updateDetail}
                onRefreshAll={loadAll}
              />
            ),
          },
          {
            key: 'models',
            label: '平台模型与价格',
            children: (
              <PlatformModelsTab
                models={models}
                channels={allDetails}
                globalSettings={globalSettings}
                onRefresh={() => loadAll(selectedId ?? undefined)}
              />
            ),
          },
          {
            key: 'generation',
            label: '全平台模型',
            children: (
              <GlobalModelSettingsTab
                channels={allDetails}
                platformModels={models}
                globalSettings={globalSettings}
                onSaved={(updated) => setGlobalSettings(updated)}
              />
            ),
          },
          {
            key: 'reconciliation',
            label: (
              <span>
                超时核对
                {reconciliationTotal > 0 && (
                  <span className="tab-badge-count" aria-hidden="true">
                    {reconciliationTotal}
                  </span>
                )}
              </span>
            ),
            children: <ReconciliationTab />,
          },
        ]}
      />
    </PageShell>
  );
}

export default ChannelsPage;
