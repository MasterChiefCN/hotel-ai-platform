import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AdminOverview,
  AdminOverviewTodoItem,
  AdminServiceReadiness,
} from '../../../../../packages/contracts/src/admin-overview';
import { yuan } from '../../../../../packages/contracts/src/billing';
import { InfrastructureService } from '../../infrastructure.service';
import { AgentService } from '../agent/agent.service';

@Injectable()
export class AdminOverviewService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(AgentService) private readonly agent: AgentService,
  ) {}

  async overview(): Promise<AdminOverview> {
    const db = this.infra.database;
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 86_400_000);
    const offlineWhere = {
      status: 'PENDING',
      expiresAt: { gt: now },
      OR: [{ paymentProvider: null }, { paymentProvider: { not: 'WECHAT' } }],
    };

    const [
      totalUsers,
      activeUsers,
      recentUsers7d,
      activeSubscriptions,
      pendingReconciliations,
      unknownRequests,
      pendingOfflineOrders,
      offlineOrderRows,
      fullStorageCountRows,
      fullStorageTopRows,
      publishedAnnouncements,
      enabledChannels,
      enabledSkills,
      platformSettings,
      wechatSettings,
      storageSettings,
      smtpSettings,
      socialLoginSettings,
      agentSettings,
      feedbackStats,
    ] = await Promise.all([
      db.user.count(),
      db.user.count({ where: { status: 'ACTIVE' } }),
      db.user.count({ where: { createdAt: { gte: sevenDaysAgo } } }),
      db.subscription.count({ where: { status: 'ACTIVE', paidThrough: { gt: now } } }),
      db.aiRequest.count({ where: { status: 'UNKNOWN' } }),
      db.aiRequest.findMany({
        where: { status: 'UNKNOWN' },
        select: {
          id: true,
          createdAt: true,
          platformModel: { select: { name: true } },
          user: { select: { username: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 3,
      }),
      db.order.count({ where: offlineWhere }),
      db.order.findMany({
        where: offlineWhere,
        select: {
          id: true,
          amountMinor: true,
          createdAt: true,
          user: { select: { username: true } },
          planVersion: { select: { plan: { select: { name: true } } } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.$queryRaw<{ count: bigint }[]>(Prisma.sql`
        SELECT COUNT(*) AS count
        FROM "User" u
        LEFT JOIN "StorageAccount" a ON a."userId" = u.id
        CROSS JOIN "MaterialSettings" s
        WHERE COALESCE(a."usedBytes", 0) + COALESCE(a."reservedBytes", 0) >= COALESCE(a."quotaOverride", s."defaultQuotaBytes")
      `),
      db.$queryRaw<{ username: string }[]>(Prisma.sql`
        SELECT u.username
        FROM "User" u
        LEFT JOIN "StorageAccount" a ON a."userId" = u.id
        CROSS JOIN "MaterialSettings" s
        WHERE COALESCE(a."usedBytes", 0) + COALESCE(a."reservedBytes", 0) >= COALESCE(a."quotaOverride", s."defaultQuotaBytes")
        ORDER BY u."createdAt" DESC, u.id DESC
        LIMIT 3
      `),
      db.announcement.count({
        where: {
          channel: 'SYSTEM',
          published: true,
          OR: [{ startsAt: null }, { startsAt: { lte: now } }],
          AND: [{ OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
        },
      }),
      db.provider.count({ where: { enabled: true, archivedAt: null } }),
      db.agentSkill.count({ where: { enabled: true } }),
      db.platformSettings.findUnique({
        where: { id: 'default' },
        include: {
          textModel: { select: { enabled: true, name: true } },
          imageModel: { select: { enabled: true, name: true } },
        },
      }),
      db.wechatSettings.findUnique({ where: { id: 'default' } }),
      db.storageSettings.findUnique({ where: { id: 'default' } }),
      db.smtpSettings.findUnique({ where: { id: 'default' } }),
      db.socialLoginSettings.findUnique({ where: { id: 'wechat' } }),
      db.agentSettings.findUnique({ where: { id: 'default' } }),
      this.agent.platform.feedbackStats(),
    ]);

    let pendingOfflineAmountMinor = 0n;
    for (const row of offlineOrderRows) {
      pendingOfflineAmountMinor += row.amountMinor;
    }

    const agentVersion = agentSettings?.currentVersionId
      ? await db.agentConfigVersion.findUnique({
          where: { id: agentSettings.currentVersionId },
          select: { config: true },
        })
      : null;

    const fullStorageUsers = Number(fullStorageCountRows[0]?.count ?? 0n);

    const textReady = Boolean(platformSettings?.textModel?.enabled);
    const imageReady = Boolean(platformSettings?.imageModel?.enabled);
    const modelsService: AdminServiceReadiness = {
      key: 'models',
      label: '全平台文本 / 图片模型',
      state:
        textReady && imageReady
          ? 'READY'
          : textReady || imageReady || enabledChannels > 0
            ? 'PENDING_TEST'
            : 'INACTIVE',
      detail:
        textReady && imageReady
          ? `${platformSettings?.textModel?.name ?? '文本'} · ${platformSettings?.imageModel?.name ?? '图片'}`
          : textReady || imageReady
            ? '仅指定了一项全平台模型'
            : enabledChannels > 0
              ? `已启用 ${enabledChannels} 个渠道，待指定模型`
              : '未配置可用模型渠道',
      route: 'channels/global',
    };

    const paymentsService: AdminServiceReadiness = {
      key: 'payments',
      label: '微信 Native 支付',
      state: wechatSettings?.enabled
        ? 'READY'
        : wechatSettings?.configurationId
          ? 'PENDING_TEST'
          : 'INACTIVE',
      detail: wechatSettings?.enabled
        ? '已启用扫码收款'
        : wechatSettings?.configurationId
          ? '已保存商户配置，待检查并启用'
          : '未配置，当前仅支持线下收款',
      route: 'payments',
    };

    const storageService: AdminServiceReadiness = {
      key: 'storage',
      label: '文件存储',
      state: storageSettings?.enabled
        ? 'READY'
        : storageSettings?.encryptedCredentials
          ? 'PENDING_TEST'
          : 'INACTIVE',
      detail: storageSettings?.enabled
        ? '腾讯云 COS 已启用'
        : storageSettings?.encryptedCredentials
          ? 'COS 待测试启用（当前本地存储）'
          : '本地持久化存储（未启用 COS）',
      route: 'storage',
    };

    const smtpService: AdminServiceReadiness = {
      key: 'smtp',
      label: 'SMTP 与邮件验证',
      state: smtpSettings?.enabled ? 'READY' : smtpSettings ? 'PENDING_TEST' : 'INACTIVE',
      detail: smtpSettings?.enabled
        ? '已开启注册邮件验证'
        : smtpSettings
          ? '已配置服务器（可用于找回密码）'
          : '可选配置，当前未开启',
      route: 'smtp',
    };

    const socialConfigured = Boolean(
      socialLoginSettings?.appId && socialLoginSettings?.encryptedSecret,
    );
    const socialService: AdminServiceReadiness = {
      key: 'socialLogin',
      label: '微信登录',
      state: socialLoginSettings?.enabled
        ? 'READY'
        : socialConfigured
          ? 'PENDING_TEST'
          : 'INACTIVE',
      detail: socialLoginSettings?.enabled
        ? '网站应用扫码已启用'
        : socialConfigured
          ? '已保存 AppID，待扫码验证后启用'
          : '未配置第三方登录',
      route: 'social-login',
    };

    const agentEnabled =
      Boolean(agentVersion?.config) &&
      typeof agentVersion?.config === 'object' &&
      agentVersion.config !== null &&
      (agentVersion.config as { enabled?: unknown }).enabled === true;
    const agentService: AdminServiceReadiness = {
      key: 'agent',
      label: '智能助手',
      state: agentEnabled ? 'READY' : agentSettings?.currentVersionId ? 'PENDING_TEST' : 'INACTIVE',
      detail: agentEnabled
        ? `已发布并启用（${enabledSkills} 项技能可用）`
        : agentSettings?.currentVersionId
          ? '已有发布版本，当前处于停用状态'
          : '尚未发布助手配置',
      route: 'agent',
    };

    const todos: AdminOverviewTodoItem[] = [];
    if (pendingReconciliations > 0) {
      const sample = unknownRequests
        .map((r) => `${r.user.username}（${r.platformModel.name}）`)
        .join('、');
      todos.push({
        id: 'todo-reconciliation',
        kind: 'reconciliation',
        title: `${pendingReconciliations} 笔超时生成请求等待核对`,
        subtitle: sample ? `优先处理：${sample}` : '请先向上游核实实际消费后登记结果',
        severity: 'error',
        route: 'channels/reconciliation',
        actionLabel: '去核对',
      });
    }
    if (pendingOfflineOrders > 0) {
      const sample = offlineOrderRows
        .slice(0, 3)
        .map((o) => `${o.user.username}（${o.planVersion.plan.name}）`)
        .join('、');
      todos.push({
        id: 'todo-offline-orders',
        kind: 'offline_order',
        title: `${pendingOfflineOrders} 笔线下订阅订单待确认收款`,
        subtitle: `合计 ¥${yuan(pendingOfflineAmountMinor.toString())}${sample ? ` · ${sample}` : ''}`,
        severity: 'warning',
        route: 'billing/orders',
        actionLabel: '去确认',
      });
    }
    if (fullStorageUsers > 0) {
      const names = fullStorageTopRows.map((u) => u.username).join('、');
      todos.push({
        id: 'todo-storage-full',
        kind: 'storage_full',
        title: `${fullStorageUsers} 位用户素材空间已满`,
        subtitle: names ? `涉及账号：${names}` : '容量达到上限后将暂停新上传与生图',
        severity: 'warning',
        route: 'materials',
        actionLabel: '看配额',
      });
    }

    const topReasons = Object.entries(feedbackStats.reasons)
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
      .slice(0, 5);
    const topSkills = [...feedbackStats.skills]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 5);

    return {
      generatedAt: now.toISOString(),
      services: [
        modelsService,
        paymentsService,
        storageService,
        smtpService,
        socialService,
        agentService,
      ],
      metrics: {
        totalUsers,
        activeUsers,
        recentUsers7d,
        activeSubscriptions,
        pendingReconciliations,
        pendingOfflineOrders,
        pendingOfflineAmountMinor: pendingOfflineAmountMinor.toString(),
        fullStorageUsers,
        publishedAnnouncements,
        enabledChannels,
        enabledSkills,
      },
      todos,
      feedback: {
        total: feedbackStats.total,
        helpful: feedbackStats.ratings.helpful ?? 0,
        notHelpful: feedbackStats.ratings.not_helpful ?? 0,
        topReasons,
        topSkills,
      },
    };
  }
}
