'use client';
import { useGenerationLimits, ContentTextarea } from '../content-limits';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, messageOf } from '../../../../../packages/client/src';
import {
  canUseAgentMemory,
  type AgentMemoryView,
} from '../../../../../packages/contracts/src/agent';
import {
  audienceOptions,
  toneOptions,
  visualOptions,
  hotelTypes,
  hotelStarRatings,
  domesticRegion,
  emptyHotelProfile,
  missingMemoryFields,
  hotelProfileFacts,
  hotelProfileTypeLabel,
  structuredMemorySchema,
  memoryFieldLabels,
  type HotelProfile,
  type CreativePreferences,
} from '../../../../../packages/contracts/src/agent-memory';
import { ErrorNotice, Icon, date } from '../../ui';
import Modal from '../../modal';
import ReferencePicker from '../reference-picker';
import { asReference } from '../../../../../packages/client/src/materials';
import type { SelectedReference } from '../../../../../packages/client/src/references';
import type { MaterialView } from '../../../../../packages/contracts/src/materials';

const lines = (s: string) =>
  s
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean);
const fieldStep = (s: string) =>
  [
    'name',
    'region',
    'country',
    'city',
    'district',
    'type',
    'types',
    'customType',
    'starRating',
  ].includes(s)
    ? 0
    : [
          'sellingPoints',
          'audiences',
          'address',
          'services',
          'background',
          'contact',
          'goal',
        ].includes(s)
      ? 1
      : 2;
function ChoiceField({
  name,
  label,
  options,
  value,
  onChange,
  maximum = 3,
  disabled,
  error,
}: {
  name: string;
  label: string;
  options: readonly string[];
  value: string[];
  onChange(v: string[]): void;
  maximum?: number;
  disabled: boolean;
  error?: string;
}) {
  const limits = useGenerationLimits();
  const [custom, setCustom] = useState('');
  function toggle(v: string) {
    onChange(
      value.includes(v)
        ? value.filter((x) => x !== v)
        : v === '暂不细分'
          ? [v]
          : [...value.filter((x) => x !== '暂不细分'), v],
    );
  }
  function add() {
    if (custom.trim() && !value.includes(custom.trim()) && value.length < maximum) {
      toggle(custom.trim());
      setCustom('');
    }
  }
  return (
    <fieldset className="memory-field memory-choice" data-memory-field={name} disabled={disabled}>
      <legend>
        {label} <span className="memory-required">* 必填</span>
      </legend>
      <div className="memory-chips">
        {[...new Set([...options, ...value])].map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={value.includes(v)}
            disabled={
              disabled || (!value.includes(v) && value.length >= maximum && v !== '暂不细分')
            }
            onClick={() => toggle(v)}
          >
            {value.includes(v) && <Icon name="check" size={13} />} {v}
          </button>
        ))}
      </div>
      <div className="memory-custom">
        <input
          aria-label={'自定义' + label}
          value={custom}
          maxLength={limits?.textInputChars ?? undefined}
          placeholder="也可以自定义"
          disabled={disabled || value.length >= maximum}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button
          type="button"
          className="text-button"
          disabled={
            disabled || !custom.trim() || value.includes(custom.trim()) || value.length >= maximum
          }
          onClick={add}
        >
          添加
        </button>
      </div>
      {error && <span className="memory-field-error">{error}</span>}
    </fieldset>
  );
}
export default function MemoryEditor({
  value: incoming,
  onClose,
  onSaved,
  onExit,
  onReadOnly,
  onReload,
  running = false,
}: {
  value: AgentMemoryView;
  onClose(): void;
  onSaved(v: AgentMemoryView, intent?: 'skip' | 'clear'): void;
  onExit(): void;
  onReadOnly(): void;
  onReload(v: AgentMemoryView): void;
  running?: boolean;
}) {
  const limits = useGenerationLimits();
  // Keep the revision the user began editing; background reads must not replace their draft.
  const value = useRef(incoming).current;
  const required = value.readiness !== 'READY';
  const firstSetup = required && !canUseAgentMemory(value);
  const [profile, setProfile] = useState<HotelProfile>(value.hotelProfile ?? emptyHotelProfile());
  const [preferences, setPreferences] = useState<CreativePreferences>(value.creativePreferences);
  const [sellingPoints, setSellingPoints] = useState(profile.sellingPoints.join('\n'));
  const [additional, setAdditional] = useState(preferences.additional.join('\n'));
  const [channels, setChannels] = useState(preferences.channels.join('、'));
  const [step, setStep] = useState(0),
    [tab, setTab] = useState('hotel');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [errors, setErrors] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false),
    [closing, setClosing] = useState(false),
    [clearing, setClearing] = useState(false);
  const [conflict, setConflict] = useState<AgentMemoryView>();
  const [logoId, setLogoId] = useState(value.logoMaterialId),
    [logo, setLogo] = useState<SelectedReference[]>([]);
  const [logoLoading, setLogoLoading] = useState(!!value.logoMaterialId),
    [uploading, setUploading] = useState(false),
    [logoUnavailable, setLogoUnavailable] = useState(false);
  const form = useRef<HTMLFormElement>(null),
    lock = useRef(false);
  const p = { ...profile, sellingPoints: lines(sellingPoints) };
  const c = {
    ...preferences,
    additional: lines(additional),
    channels: channels
      .split('、')
      .map((v) => v.trim())
      .filter(Boolean),
  };
  const facts = hotelProfileFacts(p),
    blocked = busy || uploading || logoLoading;
  useEffect(() => {
    if (!value.logoMaterialId) return;
    let alive = true;
    void api<MaterialView>('/materials/' + value.logoMaterialId)
      .then((m) => {
        if (!alive) return;
        if (m.state === 'READY') setLogo([{ ...asReference(m), previewUrl: m.thumbnailUrl ?? '' }]);
        else setLogoUnavailable(true);
      })
      .catch(() => {
        if (alive) setLogoUnavailable(true);
      })
      .finally(() => {
        if (alive) setLogoLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [value.logoMaterialId]);
  function changeProfile<K extends keyof HotelProfile>(key: K, v: HotelProfile[K]) {
    setProfile((old) => ({ ...old, [key]: v }));
    setDirty(true);
    setErrors({});
  }
  function changePreferences<K extends keyof CreativePreferences>(
    key: K,
    v: CreativePreferences[K],
  ) {
    setPreferences((old) => ({ ...old, [key]: v }));
    setDirty(true);
    setErrors({});
  }
  function locate(key: string) {
    setStep(fieldStep(key));
    setTab(fieldStep(key) === 2 ? 'preferences' : 'hotel');
    requestAnimationFrame(() => {
      const target = form.current?.querySelector<HTMLElement>(
        '[data-memory-field="' +
          key +
          '"] input, [data-memory-field="' +
          key +
          '"] textarea, [data-memory-field="' +
          key +
          '"] select, [data-memory-field="' +
          key +
          '"] button',
      );
      const details = target?.closest('details');
      if (details) details.open = true;
      target?.focus();
    });
  }
  function check(complete: boolean, onlyStep?: number) {
    const result = structuredMemorySchema.safeParse({ hotelProfile: p, creativePreferences: c }),
      next: Record<string, string> = {};
    if (!result.success)
      for (const issue of result.error.issues) {
        const rawKey = String(issue.path[1] ?? 'background');
        const key = ['country', 'city', 'district'].includes(rawKey)
          ? 'region'
          : rawKey === 'types'
            ? 'type'
            : rawKey;
        if (onlyStep === undefined || fieldStep(key) === onlyStep) next[key] = issue.message;
      }
    if (complete)
      for (const key of missingMemoryFields(p, c))
        if (onlyStep === undefined || fieldStep(key) === onlyStep)
          next[key] = '请填写或选择' + memoryFieldLabels[key];
    setErrors(next);
    const key = Object.keys(next)[0];
    if (key) {
      setError('请检查标记的内容后继续。');
      locate(key);
      return false;
    }
    setError('');
    return true;
  }
  async function save(mode: 'draft' | 'complete' | 'clear' | 'skip', exit = false) {
    if (lock.current || blocked || conflict) return;
    const skipping = mode === 'skip';
    const intent = mode === 'skip' || mode === 'clear' ? mode : undefined;
    if (!skipping && mode !== 'clear' && !check(mode === 'complete')) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const payload = {
        facts: value.facts,
        preferences: value.preferences,
        revision: value.revision,
        profileRevision: value.profileRevision,
        onboardingDismissed: false,
        schemaVersion: 2,
        hotelProfile: p,
        creativePreferences: c,
        logoMaterialId: logoId,
        saveMode: mode,
      };
      const next = skipping
        ? await api<AgentMemoryView>('/agent/memory/skip', 'POST', { revision: value.revision })
        : await api<AgentMemoryView>(
            '/agent/memory',
            'PATCH',
            mode === 'clear'
              ? {
                  revision: value.revision,
                  profileRevision: value.profileRevision,
                  facts: '',
                  preferences: [],
                  onboardingDismissed: false,
                  logoMaterialId: null,
                  saveMode: 'clear',
                }
              : payload,
          );
      setDirty(false);
      onSaved(next, intent);
      if (exit) onExit();
    } catch (e) {
      setError(messageOf(e));
      if (e instanceof ApiError && e.code === 'AGENT_PROFILE_INCOMPLETE' && e.missingFields?.[0])
        locate(e.missingFields[0]);
      else if (!(e instanceof ApiError) || e.status === 409 || e.status >= 500) {
        try {
          const latest = await api<AgentMemoryView>('/agent/memory');
          const normalized = structuredMemorySchema.safeParse({
            hotelProfile: p,
            creativePreferences: c,
          });
          const matches = skipping
            ? canUseAgentMemory(latest)
            : mode === 'clear'
              ? latest.readiness === 'NEEDS_SETUP' &&
                !latest.facts &&
                !latest.preferences.length &&
                !latest.legacyFacts &&
                !latest.legacyPreferences.length &&
                latest.logoMaterialId === null &&
                latest.hotelProfile === null
              : normalized.success &&
                JSON.stringify(latest.hotelProfile) ===
                  JSON.stringify(normalized.data.hotelProfile) &&
                JSON.stringify(latest.creativePreferences) ===
                  JSON.stringify(normalized.data.creativePreferences) &&
                latest.logoMaterialId === logoId &&
                latest.readiness === (mode === 'complete' ? 'READY' : 'DRAFT');
          if ((skipping || latest.revision > value.revision) && matches) {
            setDirty(false);
            onSaved(latest, intent);
            if (exit) onExit();
          } else if (e instanceof ApiError && e.status === 409) setConflict(latest);
        } catch {
          setError('资料存在版本冲突，读取最新版本失败。请保留当前输入，稍后重试。');
        }
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function requestClose() {
    if (blocked) return;
    if (dirty) {
      setClosing(true);
      requestAnimationFrame(() =>
        form.current?.querySelector<HTMLElement>('[data-unsaved] button')?.focus(),
      );
      return;
    }
    if (firstSetup) onExit();
    else onClose();
  }
  function field(
    key: 'name' | 'customType' | 'address' | 'services' | 'background' | 'contact' | 'goal',
    label: string,
    _legacyMax: number,
    optional = false,
    multiline = false,
    hint?: string,
  ) {
    return (
      <label className="memory-field" data-memory-field={key}>
        <span>
          {label}{' '}
          <small className={optional ? 'memory-optional' : 'memory-required'}>
            {optional ? '选填' : '* 必填'}
          </small>
        </span>
        {multiline ? (
          <ContentTextarea
            aria-label={label}
            rows={3}
            value={profile[key]}
            maxLength={limits?.textInputChars ?? undefined}
            disabled={blocked}
            aria-invalid={!!errors[key]}
            onChange={(e) => changeProfile(key, e.target.value)}
          />
        ) : (
          <input
            value={profile[key]}
            maxLength={limits?.textInputChars ?? undefined}
            disabled={blocked}
            aria-invalid={!!errors[key]}
            autoComplete="off"
            onChange={(e) => changeProfile(key, e.target.value)}
          />
        )}
        {hint && <small className="memory-hint">{hint}</small>}
        {errors[key] && <span className="memory-field-error">{errors[key]}</span>}
      </label>
    );
  }
  const basic = (
    <>
      {field('name', '酒店名称', 80)}
      <div className="memory-field" data-memory-field="region">
        <span>
          所在地区 <small className="memory-required">* 必填</small>
        </span>
        <div className="memory-region">
          <label>
            国家/地区
            <input
              value={profile.country}
              maxLength={limits?.textInputChars ?? undefined}
              disabled={blocked}
              onChange={(e) => changeProfile('country', e.target.value)}
            />
          </label>
          <label>
            城市
            <input
              value={profile.city}
              placeholder="例如：杭州市"
              maxLength={limits?.textInputChars ?? undefined}
              disabled={blocked}
              onChange={(e) => changeProfile('city', e.target.value)}
            />
          </label>
          <label>
            区/县{!domesticRegion(profile.country) && '（选填）'}
            <input
              value={profile.district}
              placeholder="例如：西湖区"
              maxLength={limits?.textInputChars ?? undefined}
              disabled={blocked}
              onChange={(e) => changeProfile('district', e.target.value)}
            />
          </label>
        </div>
        <small className="memory-hint">国内填写城市与区县；境外填写国家/地区与城市即可。</small>
        {errors.region && <span className="memory-field-error">{errors.region}</span>}
      </div>
      <fieldset
        className="memory-field memory-choice"
        data-memory-field="type"
        disabled={blocked}
        aria-invalid={!!errors.type}
        aria-describedby={
          errors.type ? 'memory-types-hint memory-types-error' : 'memory-types-hint'
        }
      >
        <legend>
          酒店类型 <small className="memory-required">* 必填</small>
        </legend>
        <div className="memory-options memory-type-options">
          {[...new Set([...hotelTypes, ...profile.types])].map((v) => (
            <label key={v} className="memory-option">
              <input
                type="checkbox"
                checked={profile.types.includes(v)}
                onChange={(e) =>
                  changeProfile(
                    'types',
                    e.target.checked ? [...profile.types, v] : profile.types.filter((x) => x !== v),
                  )
                }
              />
              <span>{v}</span>
            </label>
          ))}
        </div>
        <small className="memory-hint" id="memory-types-hint">
          可多选，至少选择一项。
        </small>
        {profile.types.some((v) => !hotelTypes.some((option) => option === v)) && (
          <small className="memory-hint">已保留原有酒店类型，可按实际情况改选。</small>
        )}
        {errors.type && (
          <span className="memory-field-error" id="memory-types-error">
            {errors.type}
          </span>
        )}
      </fieldset>
      {profile.types.includes('其他') && field('customType', '自定义酒店类型', 40)}
      <fieldset
        className="memory-field memory-choice"
        data-memory-field="starRating"
        disabled={blocked}
      >
        <legend>
          星级档次 <small className="memory-optional">选填</small>
        </legend>
        <div className="memory-options memory-rating-options">
          {(['', ...hotelStarRatings] as const).map((v) => (
            <label key={v} className="memory-option">
              <input
                type="radio"
                name="hotel-star-rating"
                value={v}
                checked={profile.starRating === v}
                onChange={() => changeProfile('starRating', v)}
              />
              <span>{v || '暂不选择'}</span>
            </label>
          ))}
        </div>
        {errors.starRating && <span className="memory-field-error">{errors.starRating}</span>}
      </fieldset>
    </>
  );
  const audience = (
    <>
      <label className="memory-field" data-memory-field="sellingPoints">
        <span>
          已确认卖点 <small className="memory-required">* 必填</small>
        </span>
        <ContentTextarea
          aria-label="已确认卖点"
          value={sellingPoints}
          maxLength={limits?.textInputChars ?? undefined}
          rows={3}
          disabled={blocked}
          placeholder="例如：庭院休闲空间；提供家庭房"
          aria-invalid={!!errors.sellingPoints}
          onChange={(e) => {
            setSellingPoints(e.target.value);
            setDirty(true);
            setErrors({});
          }}
        />
        <small className="memory-hint">
          每行一项，最多 5 项。只填真实信息，也可填“以基础住宿为主”。
        </small>
        {errors.sellingPoints && <span className="memory-field-error">{errors.sellingPoints}</span>}
      </label>
      <ChoiceField
        name="audiences"
        label="主要客群"
        options={audienceOptions}
        value={profile.audiences}
        maximum={5}
        disabled={blocked}
        onChange={(v) => changeProfile('audiences', v)}
        error={errors.audiences}
      />
    </>
  );
  const creative = (
    <>
      <ChoiceField
        name="tones"
        label="文案语气"
        options={toneOptions}
        value={preferences.tones}
        disabled={blocked}
        onChange={(v) => changePreferences('tones', v)}
        error={errors.tones}
      />
      <ChoiceField
        name="visualStyles"
        label="视觉偏好"
        options={visualOptions}
        value={preferences.visualStyles}
        disabled={blocked}
        onChange={(v) => changePreferences('visualStyles', v)}
        error={errors.visualStyles}
      />
      {required ? (
        <>
          <div className="memory-review">
            <strong>{p.name || '酒店资料预览'}</strong>
            <p>
              {[p.city, p.district, hotelProfileTypeLabel(p), p.starRating]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <p>{p.audiences.join('、')}</p>
          </div>
          <p className="memory-hint">Logo、品牌色和更多偏好，启用后可随时补充。</p>
        </>
      ) : (
        <>
          <label className="memory-field" data-memory-field="additional">
            <span>
              禁用词与其他偏好 <small className="memory-optional">选填</small>
            </span>
            <ContentTextarea
              aria-label="禁用词与其他偏好"
              rows={4}
              value={additional}
              maxLength={limits?.textInputChars ?? undefined}
              disabled={blocked}
              onChange={(e) => {
                setAdditional(e.target.value);
                setDirty(true);
              }}
              placeholder="每行一项，最多 6 项"
            />
            {errors.additional && <span className="memory-field-error">{errors.additional}</span>}
          </label>
          <label className="memory-field" data-memory-field="channels">
            <span>
              常用发布平台 <small className="memory-optional">选填</small>
            </span>
            <input
              maxLength={limits?.textInputChars ?? undefined}
              value={channels}
              disabled={blocked}
              onChange={(e) => {
                setChannels(e.target.value);
                setDirty(true);
              }}
            />
            <small className="memory-hint">多个平台用“、”分隔。</small>
            {errors.channels && <span className="memory-field-error">{errors.channels}</span>}
          </label>
          <p className="memory-hint">本次任务中的临时风格不会自动写入长期资料。</p>
        </>
      )}
    </>
  );
  const summary = (
    <aside className="memory-summary">
      <p className="memory-eyebrow">
        <Icon name="eye" size={14} /> Agent 将了解的内容
      </p>
      <h3>{p.name || '待填写酒店名称'}</h3>
      <p className="memory-hint">
        {[p.city, p.district, hotelProfileTypeLabel(p)].filter(Boolean).join(' · ')}
      </p>
      {[
        ['星级档次', p.starRating || '未填写'],
        ['已确认卖点', p.sellingPoints.join('；')],
        ['主要客群', p.audiences.join('、')],
        ['文案语气', c.tones.join('、')],
        ['视觉偏好', c.visualStyles.join('、')],
      ].map(([label, v]) => (
        <div key={label}>
          <small>{label}</small>
          <p>{v || '待补充'}</p>
        </div>
      ))}
      <p className="memory-summary-note">自动用于助手的规划、文案与图片创作。</p>
    </aside>
  );
  const legacy = (value.legacyFacts || value.legacyPreferences.length > 0) && (
    <details className="memory-legacy">
      <summary>查看原有资料，核对后补入新表单</summary>
      <p className="memory-hint">原有内容完整保留供你核对，不会自动推断或重复拼入新资料。</p>
      <pre>{value.legacyFacts || '无原有酒店事实'}</pre>
      {value.legacyPreferences.length > 0 && <pre>{value.legacyPreferences.join('\n')}</pre>}
    </details>
  );
  const tabs = [
    ['hotel', '酒店资料'],
    ['preferences', '创作偏好'],
    ['brand', '品牌素材'],
  ];
  const stepTitles = ['酒店是谁', '面向谁', '创作偏好'];
  const content: ReactNode = required ? (
    step === 0 ? (
      basic
    ) : step === 1 ? (
      audience
    ) : (
      creative
    )
  ) : tab === 'hotel' ? (
    <>
      {basic}
      {audience}
      <details className="memory-more">
        <summary>补充酒店信息 · 选填</summary>
        {field('address', '详细地址与交通', 120, true)}
        {field(
          'services',
          '住宿与服务',
          300,
          true,
          true,
          '早餐、停车、房型与设施；请注明收费、预约等条件。',
        )}
        {field('background', '补充资料', 600, true, true)}
        {field('contact', '公开联系方式与预订入口', 120, true)}
        {field('goal', '经营目标', 120, true)}
        <p className="memory-hint">房价与促销请在具体任务中提供，避免过期信息被长期使用。</p>
      </details>
      {legacy}
    </>
  ) : tab === 'preferences' ? (
    creative
  ) : (
    <>
      <div className="memory-brand-intro">
        <h3>
          酒店 Logo <small className="memory-optional">选填</small>
        </h3>
        <p className="memory-hint">使用真实 Logo，让宣传图更贴合酒店品牌。</p>
      </div>
      <ReferencePicker
        label="酒店 Logo"
        compact
        replaceSingle
        value={logo}
        maximum={1}
        disabled={busy || logoLoading}
        onBusyChange={setUploading}
        onChange={(next) => {
          setLogo(next);
          setLogoId(next[0]?.id ?? null);
          setLogoUnavailable(false);
          setDirty(true);
        }}
      />
      <p className="memory-hint">推荐透明 PNG。移除关联不会删除素材；没有 Logo 也可以使用助手。</p>
      {logoLoading && <p role="status">正在加载 Logo…</p>}
      {logoUnavailable && (
        <p className="memory-field-error" role="alert">
          已保存 Logo 不可用，请更换或
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setLogoId(null);
              setLogoUnavailable(false);
              setDirty(true);
            }}
          >
            移除关联
          </button>
          。
        </p>
      )}
      <label className="memory-field">
        <span>
          品牌色 <small className="memory-optional">选填</small>
        </span>
        <input
          value={preferences.brandColors}
          maxLength={limits?.textInputChars ?? undefined}
          disabled={blocked}
          placeholder="例如：米白、墨绿"
          onChange={(e) => changePreferences('brandColors', e.target.value)}
        />
      </label>
    </>
  );
  return (
    <Modal
      title="酒店资料与偏好"
      onClose={requestClose}
      busy={blocked}
      closeOnBackdrop={!required}
      hideClose={required}
      className={'agent-memory-modal memory-workspace' + (required ? ' memory-onboarding' : '')}
    >
      <header className="memory-header">
        {required && (
          <button
            type="button"
            className="icon-button memory-exit"
            aria-label={firstSetup ? '退出智能助手' : '关闭资料设置'}
            disabled={blocked}
            onClick={requestClose}
          >
            <Icon name="close" />
          </button>
        )}
        <div className="memory-eyebrow">
          <Icon name="bulb" size={15} />
          {required ? 'AGENT 基础设置' : '酒店品牌资料'}
        </div>
        <div className="memory-title">
          <h2>{required ? '先让助手认识你的酒店' : '酒店资料与偏好'}</h2>
          {!required && (
            <span className="memory-enabled">
              <Icon name="check" size={13} />
              始终用于 Agent
            </span>
          )}
        </div>
        <p>
          {required
            ? firstSetup
              ? '你可以先跳过，之后再补资料。保存资料时，带 * 的项目必填。'
              : '保存资料时，带 * 的项目必填。'
            : '维护真实信息，让每次创作更贴合你的品牌。资料仅在智能助手中使用。'}
        </p>
        {!required && value.updatedAt && (
          <small className="memory-updated">上次更新：{date(value.updatedAt)}</small>
        )}
        {required && (
          <ol className="memory-stepper">
            {stepTitles.map((v, i) => (
              <li
                key={v}
                className={i === step ? 'current' : i < step ? 'done' : ''}
                aria-current={i === step ? 'step' : undefined}
              >
                <span>{i < step ? <Icon name="check" size={13} /> : i + 1}</span>
                {v}
              </li>
            ))}
          </ol>
        )}
      </header>
      {!required && (
        <div className="memory-tabs" role="tablist" aria-label="资料分组">
          {tabs.map(([key, label]) => (
            <button
              id={'memory-tab-' + key}
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              aria-controls="memory-edit-panel"
              onClick={() => setTab(key!)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <form
        ref={form}
        className="memory-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (required && step < 2) {
            if (check(true, step)) setStep(step + 1);
          } else void save('complete');
        }}
      >
        <div className="memory-scroll">
          {error && <ErrorNotice message={error} />}
          {conflict && (
            <div className="memory-inline-notice">
              <p>另一处已更新资料。当前输入保留，请核对后再操作。</p>
              <p className="memory-hint">最新酒店名称：{conflict.hotelProfile?.name || '未填写'}</p>
              <button type="button" className="text-button" onClick={() => onReload(conflict)}>
                放弃本次修改并载入最新资料
              </button>
            </div>
          )}
          {closing && (
            <div className="memory-inline-notice" data-unsaved>
              <p>有未保存的修改。</p>
              <div className="agent-actions">
                <button type="button" onClick={() => setClosing(false)}>
                  继续编辑
                </button>
                {required && (
                  <button type="button" onClick={() => void save('draft', firstSetup)}>
                    {firstSetup ? '保存草稿并退出' : '保存草稿'}
                  </button>
                )}
                <button
                  type="button"
                  className="text-button danger"
                  onClick={() => (firstSetup ? onExit() : onClose())}
                >
                  放弃本次修改并{firstSetup ? '退出' : '关闭'}
                </button>
              </div>
            </div>
          )}
          {running && (
            <p className="memory-inline-notice">
              保存后将停止使用旧资料的后续步骤，已发出的请求正常收尾。
            </p>
          )}
          <div className="memory-columns">
            {required && (
              <aside className="memory-guide-aside">
                <h3>{['建立酒店名片', '把真实优势说清楚', '确定品牌表达'][step]}</h3>
                <p>
                  {
                    [
                      '名称、地区与类型，是助手理解每个需求的起点。',
                      '提供真实卖点与主要客群，帮助助手写出贴近客人的内容。',
                      '已推荐基础风格，可在保存前调整。Logo 和更多偏好以后再补充。',
                    ][step]
                  }
                </p>
                <small>资料仅在智能助手中使用，保存后自动带入后续创作。</small>
              </aside>
            )}
            <section
              className="memory-editor-fields"
              id="memory-edit-panel"
              role={!required ? 'tabpanel' : undefined}
              aria-labelledby={!required ? 'memory-tab-' + tab : undefined}
            >
              {content}
              {required && step === 0 && legacy}
            </section>
            {!required && summary}
          </div>
          {!required && (
            <div className="memory-clear">
              <button
                type="button"
                className="text-button"
                onClick={() => setClearing(!clearing)}
                disabled={blocked}
              >
                清空长期资料与偏好
              </button>
              {clearing && (
                <div className="memory-inline-notice">
                  <p>
                    {value.onboardingSkipped
                      ? '清空后仍可使用智能助手。历史成果和素材保留。'
                      : '清空后会重新打开基础设置，可补填或跳过。历史成果和素材保留。'}
                  </p>
                  <div className="agent-actions">
                    <button
                      type="button"
                      className="danger"
                      disabled={blocked}
                      onClick={() => void save('clear')}
                    >
                      {value.onboardingSkipped ? '清空资料' : '清空资料并暂停 Agent'}
                    </button>
                    <button type="button" onClick={() => setClearing(false)}>
                      取消
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        <footer className="memory-footer">
          <div className="memory-footer-info">
            <span>
              {required
                ? '第 ' + (step + 1) + ' 步 / 共 3 步'
                : dirty
                  ? '有未保存的修改'
                  : '必填资料已完成'}
            </span>
            {required ? (
              <>
                <button
                  type="button"
                  className="text-button"
                  disabled={blocked}
                  onClick={() => void save('draft', firstSetup)}
                >
                  {firstSetup ? '保存草稿并退出' : '保存草稿'}
                </button>
                {firstSetup && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={blocked || dirty}
                    onClick={onReadOnly}
                  >
                    只读查看历史
                  </button>
                )}
              </>
            ) : (
              <small
                className={
                  limits?.textInputChars != null && facts.length > limits.textInputChars
                    ? 'memory-field-error'
                    : ''
                }
              >
                {facts.length}
                {limits?.textInputChars == null ? '' : ` / ${limits.textInputChars}`} 字
              </small>
            )}
          </div>
          <div className="memory-footer-actions">
            {required ? (
              step > 0 && (
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() => {
                    setStep(step - 1);
                    setError('');
                  }}
                >
                  上一步
                </button>
              )
            ) : (
              <button type="button" disabled={blocked} onClick={requestClose}>
                取消
              </button>
            )}
            {firstSetup && (
              <button
                type="button"
                disabled={blocked || !!conflict}
                onClick={() => void save('skip')}
              >
                跳过
              </button>
            )}
            <button className="primary" disabled={blocked || !!conflict}>
              {busy
                ? '正在保存…'
                : required
                  ? step < 2
                    ? '下一步'
                    : '保存并启用 Agent'
                  : '保存资料'}
              {!busy && required && step < 2 && <Icon name="arrow" size={15} />}
            </button>
          </div>
        </footer>
      </form>
    </Modal>
  );
}
