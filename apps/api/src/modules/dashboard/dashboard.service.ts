import { Inject, Injectable } from '@nestjs/common';
import { creditsString } from '../../../../../packages/contracts/src/credits';
import {
  REGISTRATION_TRIAL_SOURCE,
  type OrderView,
} from '../../../../../packages/contracts/src/billing';
import type {
  DashboardOverview,
  DashboardRecentItem,
} from '../../../../../packages/contracts/src/dashboard';
import { InfrastructureService } from '../../infrastructure.service';
import { AgentService } from '../agent/agent.service';
import { GenerationService } from '../generation/generation.service';
import { OtaService } from '../ota/ota.service';
import { VisualFactoryService } from '../visual-factory/visual-factory.service';

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

@Injectable()
export class DashboardService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(AgentService) private readonly agent: AgentService,
    @Inject(VisualFactoryService) private readonly visual: VisualFactoryService,
    @Inject(OtaService) private readonly ota: OtaService,
    @Inject(GenerationService) private readonly generation: GenerationService,
  ) {}

  async overview(userId: string): Promise<DashboardOverview> {
    const now = new Date();
    const pendingWhere = { userId, status: 'PENDING', expiresAt: { gt: now } };
    const [
      memory,
      materials,
      pendingOrdersCount,
      pendingOrderRow,
      agentPage,
      visualPage,
      otaPage,
      ledgerRows,
    ] = await Promise.all([
      this.agent.platform.memory(userId),
      this.generation.engine.materials.summary(userId),
      this.infra.database.order.count({ where: pendingWhere }),
      this.infra.database.order.findFirst({
        where: pendingWhere,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: { planVersion: { include: { plan: true } } },
      }),
      this.agent.platform.list(userId, 1),
      this.visual.factory.list(userId, { page: 1 }),
      this.ota.ota.list(userId, { page: 1 }),
      this.infra.database.creditLedger.findMany({
        where: { userId },
        include: { grant: { select: { source: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 3,
      }),
    ]);

    const profile = memory.hotelProfile;
    const hotelTypes = profile
      ? profile.types
          .map((value) => (value === '其他' ? profile.customType.trim() : value))
          .filter(Boolean)
      : [];

    const agentItems: DashboardRecentItem[] = agentPage.items.slice(0, 5).map((item) => ({
      id: item.id,
      module: 'agent',
      title: item.title,
      status: item.status,
      updatedAt: toIso(item.updatedAt),
      href: '/dashboard/agent?task=' + encodeURIComponent(item.id),
    }));

    const visualItems: DashboardRecentItem[] = visualPage.items.slice(0, 5).map((item) => ({
      id: item.id,
      module: 'visual',
      title: item.title,
      status: item.status,
      updatedAt: toIso(item.updatedAt),
      scene: item.scene,
      versionCount: item.versionCount,
      thumbnailUrl: item.thumbnailUrl,
      href: '/dashboard/visual-factory?creation=' + encodeURIComponent(item.id),
    }));

    const otaItems: DashboardRecentItem[] = otaPage.items.slice(0, 5).map((item) => ({
      id: item.id,
      module: 'ota',
      title: item.title,
      status: 'SAVED',
      updatedAt: toIso(item.updatedAt),
      scene: item.scene,
      versionCount: item.versionCount,
      href: '/dashboard/ota?creation=' + encodeURIComponent(item.id),
    }));

    const recentItems = [...agentItems, ...visualItems, ...otaItems].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );

    return {
      hotelProfile: {
        readiness: memory.readiness,
        name: profile?.name ?? '',
        types: hotelTypes,
        hasLogo: Boolean(memory.logoMaterialId),
        missingFields: memory.missingFields,
        updatedAt: memory.updatedAt ? toIso(memory.updatedAt) : null,
      },
      materials,
      pendingOrdersCount,
      pendingOrder: pendingOrderRow
        ? {
            id: pendingOrderRow.id,
            orderNo: pendingOrderRow.orderNo,
            planName: pendingOrderRow.planVersion.plan.name,
            amountMinor: pendingOrderRow.amountMinor.toString(),
            kind: pendingOrderRow.kind as OrderView['kind'],
            expiresAt: toIso(pendingOrderRow.expiresAt),
            createdAt: toIso(pendingOrderRow.createdAt),
          }
        : null,
      recentItems,
      recentLedger: ledgerRows.map((row) => ({
        id: row.id,
        kind: row.kind,
        deltaRemaining: creditsString(row.deltaRemaining),
        deltaHeld: creditsString(row.deltaHeld),
        reason: row.reason,
        createdAt: toIso(row.createdAt),
        ...(row.kind === 'GRANT' && row.grant.source === REGISTRATION_TRIAL_SOURCE
          ? { registrationTrial: true as const }
          : {}),
      })),
    };
  }
}
