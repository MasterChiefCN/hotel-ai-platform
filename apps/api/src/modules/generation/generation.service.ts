import {
  BadRequestException,
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import { OpenAiTransport } from '../../../../../packages/providers/src/transport';
import { GenerationEngine } from '../../../../../packages/generation/src/engine';
import { SecurityService, type AuthRequest } from '../identity/security.service';
import { verifyPassword } from '../../../../../packages/security/src';
import { parse } from '../validation';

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
  async create(req: AuthRequest, body: unknown, admin = false) {
    await this.security.limit('generation-create', req.identity.user.id, 60, 3600);
    let input = body;
    if (admin) {
      const { currentPassword, acknowledgeCost, ...rest } = parse(
        z
          .object({ currentPassword: z.string().min(1).max(128), acknowledgeCost: z.literal(true) })
          .loose(),
        body,
      );
      void acknowledgeCost;
      await this.password(req, currentPassword);
      input = rest;
    }
    return this.engine.create(req.identity.user.id, req.identity.session.id, input, admin);
  }
  async upload(req: AuthRequest, bytes: Buffer) {
    return this.engine.references.upload(req.identity.user.id, req.identity.session.id, bytes);
  }
  async password(req: AuthRequest, password: string) {
    await this.security.limit('generation-sensitive', req.identity.user.id, 20, 3600);
    if (!(await verifyPassword(req.identity.user.passwordHash, password)))
      throw new BadRequestException('当前管理员密码错误');
  }
  page(query: unknown) {
    return parse(z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }), query)
      .page;
  }
  async pending(query: unknown) {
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
      items: items.map((r) => ({
        id: r.id,
        username: r.user.username,
        modelName: r.platformModel.name,
        createdAt: r.createdAt.toISOString(),
        reserved: r.reservation?.amount.toString(),
        errorCode: r.errorCode,
        upstreamRequestId: r.attempts[0]?.upstreamRequestId ?? null,
      })),
    };
  }
  async reconcile(req: AuthRequest, id: string, body: unknown) {
    const data = parse(
      z
        .object({
          currentPassword: z.string().min(1).max(128),
          actualCredits: z.string().regex(/^(0|[1-9][0-9]{0,18})$/),
          reason: z.string().trim().min(5).max(500),
          outcome: z.enum(['succeeded', 'failed']),
        })
        .strict(),
      body,
    );
    await this.password(req, data.currentPassword);
    return this.engine.reconcile(
      req.identity.user.id,
      req.identity.session.id,
      id,
      BigInt(data.actualCredits),
      data.reason,
      data.outcome,
    );
  }
}
