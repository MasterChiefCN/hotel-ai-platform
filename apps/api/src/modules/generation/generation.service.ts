import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { z } from 'zod';
import { creditsString, parseCredits } from '../../../../../packages/contracts/src/credits';
import { creditAmountSchema } from '../../../../../packages/contracts/src/credit-schemas';
import { InfrastructureService } from '../../infrastructure.service';
import { OpenAiTransport } from '../../../../../packages/providers/src/transport';
import { GenerationEngine } from '../../../../../packages/generation/src/engine';
import { SecurityService, type AuthRequest } from '../identity/security.service';
import { parse } from '../validation';
import type {
  GenerationReconciliationItem,
  GenerationReconciliationPage,
} from '../../../../../packages/contracts/src/generation';

@Injectable()
export class ReferenceUploadGuard implements CanActivate {
  constructor(@Inject(SecurityService) private readonly security: SecurityService) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    // 在 Multer 读取文件和解码图片前限流，而不是在整张图片进入内存后。
    await this.security.limit('reference-upload', req.identity.user.id, 60, 3600);
    return true;
  }
}

@Injectable()
export class GenerationService {
  readonly engine: GenerationEngine;
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(OpenAiTransport) transport: OpenAiTransport,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {
    this.engine = new GenerationEngine(infra.database, infra.env, transport, infra.storage);
  }
  async create(req: AuthRequest, body: unknown) {
    await this.security.limit('generation-create', req.identity.user.id, 60, 3600);
    return this.engine.create(req.identity.user.id, req.identity.session.id, body);
  }
  async upload(req: AuthRequest, bytes: Buffer, originalName?: string) {
    return this.engine.references.upload(
      req.identity.user.id,
      req.identity.session.id,
      bytes,
      originalName,
    );
  }
  page(query: unknown) {
    return parse(z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }), query)
      .page;
  }
  async pending(query: unknown): Promise<GenerationReconciliationPage> {
    const page = this.page(query);
    const where = { status: 'UNKNOWN' as const };
    const [items, total] = await Promise.all([
      this.infra.database.aiRequest.findMany({
        where,
        include: {
          user: { select: { username: true } },
          reservation: true,
          platformModel: { select: { name: true } },
          attempts: { select: { upstreamRequestId: true, errorCode: true } },
        },
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * 20,
        take: 20,
      }),
      this.infra.database.aiRequest.count({ where }),
    ]);
    return {
      page,
      total,
      items: items.map<GenerationReconciliationItem>((r) => ({
        id: r.id,
        username: r.user.username,
        modelName: r.platformModel.name,
        createdAt: r.createdAt.toISOString(),
        billingMode: r.reservation?.billingMode === 'RESERVED' ? 'RESERVED' : 'POSTPAID',
        reserved:
          r.reservation?.billingMode === 'RESERVED' ? creditsString(r.reservation.amount) : '0.00',
        errorCode: r.errorCode,
        upstreamRequestId: r.attempts[0]?.upstreamRequestId ?? null,
      })),
    };
  }
  async reconcile(req: AuthRequest, id: string, body: unknown) {
    const data = parse(
      z
        .object({
          actualCredits: creditAmountSchema,
          reason: z.string().trim().min(5).max(500),
          outcome: z.enum(['succeeded', 'failed']),
        })
        .strict(),
      body,
    );
    await this.security.limit('generation-sensitive', req.identity.user.id, 20, 3600);
    return this.engine.reconcile(
      req.identity.user.id,
      req.identity.session.id,
      id,
      parseCredits(data.actualCredits),
      data.reason,
      data.outcome,
    );
  }
}
