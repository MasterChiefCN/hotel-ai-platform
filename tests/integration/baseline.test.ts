import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDatabase } from '../support/database';
import { migrationFolders } from '../support/migrations';
import { visualConfigSchema } from '../../packages/visual-factory/src/templates';

describe('全新安装基线', () => {
  let fixture: Awaited<ReturnType<typeof testDatabase>>;
  beforeAll(async () => {
    fixture = await testDatabase();
  });
  afterAll(async () => {
    await fixture?.close();
  });

  it('安装基线及追加迁移创建 117 张表，初始化默认配置', async () => {
    expect(await migrationFolders()).toEqual([
      '202611170001_initial',
      '202611170002_agent_capabilities',
      '202611170003_visual_batch_options',
      '202611170004_visual_free_price',
      '202611170005_visual_tableware_references',
      '202611170006_markdown_skills',
      '202611170007_agent_skill_lifecycle',
      '202611180001_agent_task_feedback',
      '202611190001_ota_listing_copy',
      '202611220001_agent_starter_cards',
      '202611220001_material_folders',
      '202611230001_visual_card_disclaimers',
      '202611230002_promotion_center',
      '202611230003_promotion_mall',
      '202611230004_retain_upgrade_credits',
      '202611230005_daily_check_in',
      '202611230006_current_agent_skills',
      '202611230007_subscription_gifts',
      '202611230008_current_model_prices',
      '202611240001_promotion_product_image_storage',
      '202611240002_registration_trials',
      '202611240003_plan_material_quota',
      '202611240004_direct_promotion',
      '202611240005_plan_sales',
      '202611240006_current_plans',
      '202611240007_current_promotion_rule',
      '202611240008_promotion_subscription_mall',
      '202612010001_video_tool_settings',
      '202612020001_video_models',
      '202612030001_guest_mode',
      '202612030002_video_covers',
      '202612040001_video_tool_prompts',
      '202612050001_video_profiles_limit_54',
      '202612080001_room_lighting_prompts',
      '202612080002_video_prompt_options',
      '202612090001_video_poll_checking',
      '202612110001_customer_support',
      '202612160001_admin_console_handoff',
      '202612160002_home_cases',
      '202612170001_hotel_suppliers',
      '202612190001_check_in_expiration',
      '202612190001_supply_categories_and_series',
      '202612190002_check_in_streak',
      '202612220001_phone_identity',
      '202612220002_login_methods',
      '202612290001_persistent_sessions',
    ]);
    const tables = await fixture.database.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname=current_schema()`;
    expect(tables).toHaveLength(117);
    expect(
      await fixture.database.platformSettings.findUnique({ where: { id: 'default' } }),
    ).toMatchObject({ phoneLoginEnabled: false, emailLoginEnabled: true, loginMethodsRevision: 0 });
    expect(tables.map((t) => t.tablename)).toEqual(
      expect.arrayContaining([
        'PromotionCode',
        'PromotionReferral',
        'PromotionRule',
        'PromotionOrder',
        'PromotionReward',
        'PromotionRefund',
        'PromotionAccount',
        'PromotionLedger',
        'PromotionProduct',
        'PromotionProductImage',
        'PromotionRedemption',
        'PromotionUserGroup',
        'PromotionGroupMember',
        'PromotionProductAudience',
        'DailyCheckIn',
        'DailyCheckInSettings',
        'SubscriptionGift',
        'RegistrationTrial',
        'RegistrationTrialSettings',
        'VideoToolSettings',
        'CustomerSupportSettings',
        'HomeCase',
        'HotelSupplier',
        'HotelSupplyProduct',
        'HotelSupplyImage',
        'HotelSupplyCategoryCover',
        'HotelSupplyCategoryListing',
        'RegistrationPolicy',
        'SmsSettings',
        'PhoneChallenge',
        'AuthActivity',
      ]),
    );
    expect(
      await fixture.database.promotionRule.findUnique({ where: { id: 'default' } }),
    ).toMatchObject({ enabled: false, directBps: 0, manualEnabled: false, holdHours: 168 });
    expect(await fixture.database.promotionUserGroup.findMany()).toEqual([
      expect.objectContaining({ name: '推广经理', builtIn: true }),
    ]);
    expect(
      await fixture.database.dailyCheckInSettings.findUnique({ where: { id: 'default' } }),
    ).toMatchObject({
      enabled: false,
      rewardAmount: 1000n,
      revision: 1,
      expirationMode: 'DURATION',
      expirationHours: 24,
      rewardMode: 'FIXED',
      streakRewards: [],
    });
    expect(
      await fixture.database.registrationTrialSettings.findUnique({ where: { id: 'default' } }),
    ).toMatchObject({ planId: null, dailyLimit: null, revision: 1 });
    expect(await fixture.database.customerSupportSettings.findMany()).toEqual([
      {
        id: 'default',
        revision: 0,
        description: '',
        enabled: true,
        qrPng: null,
        guideRevision: 0,
        guideUrl: '',
        guideEnabled: true,
      },
    ]);
    await expect(
      fixture.database.$executeRaw`UPDATE "CustomerSupportSettings" SET "revision" = 1`,
    ).rejects.toThrow('CustomerSupportSettings_image');
    expect(await fixture.database.videoToolSettings.findMany({ orderBy: { id: 'asc' } })).toEqual(
      ['highlights', 'prompt', 'room'].map((id) => ({
        id,
        revision: id === 'room' ? 3 : 1,
        credits5: null,
        credits10: null,
        credits15: null,
        disclaimerEnabled: false,
        disclaimerText: '',
        promptTemplate: null,
        legacyPromptTemplate: null,
        promptOptions:
          id === 'room'
            ? [
                expect.objectContaining({ label: '有窗－扫光版', prompt: expect.any(String) }),
                expect.objectContaining({ label: '无窗－不扫光版', prompt: expect.any(String) }),
              ]
            : [],
      })),
    );
    await expect(
      fixture.database
        .$executeRaw`UPDATE "VideoToolSettings" SET "promptOptions" = '{}'::jsonb WHERE "id" = 'prompt'`,
    ).rejects.toThrow('VideoToolSettings_prompt_options');
    expect(tables.some((t) => t.tablename === 'MaterialFolder')).toBe(true);
    expect(tables.some((t) => t.tablename === 'AgentExperience')).toBe(false);
    expect(tables.some((t) => t.tablename === 'AgentSkillVersion')).toBe(false);
    expect(tables.some((t) => t.tablename === 'ModelPriceVersion')).toBe(false);
    expect(tables.some((t) => t.tablename === 'PlanVersion')).toBe(false);
    expect(tables.some((t) => t.tablename === 'UserAgentSkill')).toBe(true);
    expect(await fixture.database.agentSkill.count()).toBe(0);
    expect(tables.filter((t) => /^Operation/.test(t.tablename))).toEqual([]);
    const columns = await fixture.database.$queryRaw<
      { column_name: string; is_nullable: string }[]
    >`
      SELECT column_name,is_nullable FROM information_schema.columns
      WHERE table_schema=current_schema() AND table_name IN ('AgentArtifact','VisualCreation')`;
    expect(columns.some((c) => /operation/i.test(c.column_name))).toBe(false);
    expect(columns.find((c) => c.column_name === 'visualRevisionId')?.is_nullable).toBe('NO');
    const guestColumns = await fixture.database.$queryRaw<
      { table_name: string; column_name: string; column_default: string | null }[]
    >`
      SELECT table_name, column_name, column_default FROM information_schema.columns
      WHERE table_schema=current_schema() AND table_name IN ('PlatformSettings', 'AgentSettings')`;
    expect(
      guestColumns.find(
        (c) => c.table_name === 'PlatformSettings' && c.column_name === 'guestModeEnabled',
      )?.column_default,
    ).toBe('false');
    expect(
      guestColumns.some(
        (c) => c.table_name === 'AgentSettings' && c.column_name === 'guestShowcase',
      ),
    ).toBe(true);
  });

  it('保留图片、OTA、账务及授权的跨表约束和不可变触发器', async () => {
    const triggers = await fixture.database.$queryRaw<{ tgname: string }[]>`
      SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=current_schema() AND NOT t.tgisinternal`;
    const names = triggers.map((t) => t.tgname);
    for (const name of [
      'agent_artifact_immutable',
      'agent_message_immutable',
      'visual_revision_immutable',
      'visual_revision_scope',
      'usage_immutable',
      'subscription_gift_immutable',
      'subscription_period_terms_immutable',
    ])
      expect(names).toContain(name);
    const guards = await fixture.database.$queryRaw<{ name: string; definition: string }[]>`
      SELECT p.proname AS name,pg_get_functiondef(p.oid) AS definition FROM pg_proc p
      JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=current_schema() AND p.prokind='f'`;
    expect(
      guards.some((g) =>
        /OperationRevision|OperationCreation|sourceOperationRevisionId|operationRevisionId/.test(
          g.definition,
        ),
      ),
    ).toBe(false);
    const artifact = guards.find((g) => g.name === 'agent_artifact_consistency')!;
    expect(artifact.definition).toContain('VisualRevision');
    expect(artifact.definition).toContain('requestId');
  });

  it('图片初始模板可解析，发布版本仍禁止改写', async () => {
    const templates = await fixture.database.visualTemplate.findMany({
      where: { enabled: true },
      include: { currentVersion: true },
    });
    expect(new Set(templates.map((t) => t.scene))).toEqual(
      new Set(['room', 'food', 'promo', 'free']),
    );
    for (const t of templates) {
      expect(visualConfigSchema.safeParse(t.currentVersion?.config).success).toBe(true);
      expect(t.disclaimerEnabled).toBe(false);
      expect(t.disclaimerText).toBe('');
    }
    await expect(
      fixture.database.visualTemplate.update({
        where: { id: templates[0]!.id },
        data: { disclaimerEnabled: true, disclaimerText: ' \t\n ' },
      }),
    ).rejects.toThrow(/visual_template_disclaimer_text_required/);
    const version = templates[0]!.currentVersion!;
    await expect(
      fixture.database.visualTemplateVersion.update({
        where: { id: version.id },
        data: { config: version.config! },
      }),
    ).rejects.toThrow();
    expect(
      await fixture.database.otaRule.count({ where: { enabled: true, deletedAt: null } }),
    ).toBe(6);
  });
});
