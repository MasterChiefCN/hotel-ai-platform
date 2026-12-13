import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  adminCallLogFeatures,
  adminCallLogPageSize,
  adminCallLogRanges,
  adminCallLogStatusGroups,
  type AdminCallLogDetail,
  type AdminCallLogItem,
  type AdminCallLogPage,
  type AdminCallLogRequest,
  type AdminCallLogSource,
} from '../../../../../packages/contracts/src/admin-call-logs';
import { creditsString } from '../../../../../packages/contracts/src/credits';
import { InfrastructureService } from '../../infrastructure.service';
import { AgentService } from '../agent/agent.service';

export const adminCallLogQuery = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    search: z.string().trim().max(100).default(''),
    feature: z.enum([...adminCallLogFeatures, 'studio', 'all']).default('all'),
    status: z
      .enum([
        'all',
        ...(Object.keys(adminCallLogStatusGroups) as (keyof typeof adminCallLogStatusGroups)[]),
      ])
      .default('all'),
    range: z.enum(adminCallLogRanges).default('7'),
  })
  .strict();

const requestSelect = {
  id: true,
  status: true,
  createdAt: true,
  completedAt: true,
  errorCode: true,
  failureRefundedCredits: true,
  otaRevision: { select: { creation: { select: { scene: true } } } },
  platformModel: { select: { name: true } },
  reservation: { select: { settled: true } },
  attempts: {
    orderBy: { sequence: 'asc' },
    select: {
      sequence: true,
      status: true,
      latencyMs: true,
      errorCode: true,
      providerModel: { select: { upstreamId: true, provider: { select: { name: true } } } },
      usage: { select: { inputTokens: true, outputTokens: true, imageCount: true } },
    },
  },
} satisfies Prisma.AiRequestSelect;

type Request = Prisma.AiRequestGetPayload<{ select: typeof requestSelect }>;
type LogStats = { total: bigint; uniqueUsers: bigint; failed: bigint };
type LogRow = LogStats &
  ({ id: null } | (Omit<AdminCallLogItem, 'createdAt'> & { createdAt: Date }));

function errorCode(value: string | null): string | null {
  return value && /^[a-z\d_.:-]{1,100}$/i.test(value) ? value : null;
}

function requestView(row: Request): AdminCallLogRequest {
  return {
    id: row.id,
    status: row.status,
    model: row.platformModel.name,
    otaScene: row.otaRevision?.creation.scene ?? null,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    charged: creditsString((row.reservation?.settled ?? 0n) - row.failureRefundedCredits),
    errorCode: errorCode(row.errorCode),
    attempts: row.attempts.map((attempt) => ({
      sequence: attempt.sequence,
      status: attempt.status,
      channel: attempt.providerModel.provider.name,
      model: attempt.providerModel.upstreamId,
      latencyMs: attempt.latencyMs,
      errorCode: errorCode(attempt.errorCode),
      inputTokens: attempt.usage?.inputTokens?.toString() ?? null,
      outputTokens: attempt.usage?.outputTokens?.toString() ?? null,
      imageCount: attempt.usage?.imageCount ?? null,
    })),
  };
}

@Injectable()
export class AdminCallLogsService {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(AgentService) private readonly agent: AgentService,
  ) {}

  async list(query: z.infer<typeof adminCallLogQuery>): Promise<AdminCallLogPage> {
    const { page, range, feature, status, search } = query;
    const from = range === 'all' ? null : new Date(Date.now() - Number(range) * 86400000);
    const timeFilter = from ? Prisma.sql`AND a."createdAt" >= ${from}` : Prisma.empty;
    const featureFilter =
      feature === 'studio'
        ? Prisma.sql`AND a.feature IN ('image', 'video')`
        : feature === 'all'
          ? Prisma.empty
          : Prisma.sql`AND a.feature = ${feature}`;
    const statusFilter =
      status === 'all'
        ? Prisma.empty
        : Prisma.sql`AND a.status IN (${Prisma.join(adminCallLogStatusGroups[status])})`;
    const searchTerm = search.toLowerCase();
    const idSearch = z.uuid().safeParse(searchTerm);
    const idFilter = idSearch.success
      ? Prisma.sql`OR a.id = ${idSearch.data}::uuid OR a."taskId" = ${idSearch.data}::uuid`
      : Prisma.empty;
    const searchFilter = searchTerm
      ? Prisma.sql`AND (
          strpos(lower(u.username), ${searchTerm}) > 0
          OR strpos(lower(u."displayName"), ${searchTerm}) > 0
          ${idFilter}
        )`
      : Prisma.empty;

    const rows = await this.infra.database.$queryRaw<LogRow[]>`
      WITH activity AS (
        SELECT a.id, a."taskId", a."userId", a."createdAt", a.status,
          'assistant' AS source, 'assistant' AS feature, NULL::text AS "otaScene", 0::bigint AS refunded
        FROM "AgentRun" a
        WHERE TRUE ${timeFilter}
        UNION ALL
        SELECT a.id, NULL::uuid, a."userId", a."createdAt", a.status::text,
          'generation',
          CASE WHEN a.purpose = 'visual-video' THEN 'video'
               WHEN v."requestId" IS NOT NULL THEN 'image'
               WHEN o."requestId" IS NOT NULL THEN 'ota'
               ELSE 'generation' END,
          c.scene,
          a."failureRefundedCredits"
        FROM "AiRequest" a
        LEFT JOIN "VisualRevision" v ON v."requestId" = a.id
        LEFT JOIN "OtaRevision" o ON o."requestId" = a.id
        LEFT JOIN "OtaCreation" c ON c.id = o."creationId"
        WHERE a.purpose <> 'admin-test' ${timeFilter}
          AND NOT EXISTS (SELECT 1 FROM "AgentStep" s WHERE s."requestId" = a.id AND s."userId" = a."userId")
      ),
      filtered AS (
        SELECT a.*, u.username, u."displayName"
        FROM activity a JOIN "User" u ON u.id = a."userId"
        WHERE TRUE ${featureFilter} ${statusFilter} ${searchFilter}
      ),
      page AS (
        SELECT * FROM filtered ORDER BY "createdAt" DESC, id DESC, source DESC
        LIMIT ${adminCallLogPageSize} OFFSET ${(page - 1) * adminCallLogPageSize}
      ),
      stats AS (
        SELECT count(*) AS total, count(DISTINCT "userId") AS "uniqueUsers",
          count(*) FILTER (WHERE status = 'FAILED') AS failed
        FROM filtered
      )
      SELECT p.id, p."taskId", p."createdAt", p.status, p.source, p.feature, p."otaScene",
        p.username, p."displayName", stats.*,
        CASE WHEN p.source = 'assistant' THEN (
          COALESCE((
            SELECT sum(COALESCE(c.settled, 0)::numeric - r."failureRefundedCredits")
            FROM "AgentStep" s
            JOIN "AiRequest" r ON r.id = s."requestId" AND r."userId" = s."userId"
            LEFT JOIN "CreditReservation" c ON c."requestId" = r.id
            WHERE s."runId" = p.id AND s."userId" = p."userId"
          ), 0) + COALESCE((
            SELECT sum(s.settled) FROM "SearchRequest" s
            WHERE s."runId" = p.id AND s."userId" = p."userId"
          ), 0)
        )::text ELSE (COALESCE(reservation.settled, 0)::numeric - p.refunded)::text END AS charged
      FROM stats LEFT JOIN page p ON TRUE
      LEFT JOIN "CreditReservation" reservation ON p.source = 'generation' AND reservation."requestId" = p.id
      ORDER BY p."createdAt" DESC, p.id DESC, p.source DESC
    `;
    const stats = rows[0];
    return {
      page,
      total: Number(stats?.total ?? 0),
      uniqueUsers: Number(stats?.uniqueUsers ?? 0),
      failed: Number(stats?.failed ?? 0),
      items: rows.flatMap((row) =>
        row.id === null
          ? []
          : [
              {
                id: row.id,
                taskId: row.taskId,
                source: row.source,
                feature: row.feature,
                otaScene: row.otaScene,
                username: row.username,
                displayName: row.displayName,
                status: row.status,
                createdAt: row.createdAt.toISOString(),
                charged: creditsString(BigInt(row.charged)),
              },
            ],
      ),
    };
  }

  async detail(source: AdminCallLogSource, id: string): Promise<AdminCallLogDetail> {
    const db = this.infra.database;
    if (source === 'generation') {
      const row = await db.aiRequest.findFirst({
        where: { id, purpose: { not: 'admin-test' } },
        select: requestSelect,
      });
      if (!row) throw new NotFoundException('调用记录不存在');
      return {
        errorCode: errorCode(row.errorCode),
        assistantRun: null,
        requests: [requestView(row)],
        searches: [],
      };
    }

    const run = await db.agentRun.findUnique({
      where: { id },
      select: {
        userId: true,
        errorCode: true,
        turnCount: true,
        toolCount: true,
        imageCount: true,
        steps: { where: { requestId: { not: null } }, select: { requestId: true } },
      },
    });
    if (!run) throw new NotFoundException('调用记录不存在');
    const [requests, searches, skills] = await Promise.all([
      db.aiRequest.findMany({
        where: {
          userId: run.userId,
          id: { in: run.steps.flatMap(({ requestId }) => requestId ?? []) },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: requestSelect,
      }),
      db.searchRequest.findMany({
        where: { runId: id, userId: run.userId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, status: true, createdAt: true, settled: true, errorCode: true },
      }),
      this.agent.platform.adminRunLoadedSkills(id, run.userId),
    ]);
    return {
      errorCode: errorCode(run.errorCode),
      assistantRun: {
        turnCount: run.turnCount,
        toolCount: run.toolCount,
        imageCount: run.imageCount,
        skills,
      },
      requests: requests.map(requestView),
      searches: searches.map((row) => ({
        id: row.id,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
        charged: creditsString(row.settled),
        errorCode: errorCode(row.errorCode),
      })),
    };
  }
}
