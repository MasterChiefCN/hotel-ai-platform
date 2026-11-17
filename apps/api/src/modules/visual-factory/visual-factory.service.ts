import { Inject, Injectable } from '@nestjs/common';
import { GenerationService } from '../generation/generation.service';
import { SecurityService, type AuthRequest } from '../identity/security.service';
import type { VisualCoverSlot } from '../../../../../packages/contracts/src/visual-factory';
import { VisualBatches } from '../../../../../packages/visual-factory/src/batches';
import { VisualFactory } from '../../../../../packages/visual-factory/src/service';
@Injectable()
export class VisualFactoryService {
  readonly factory: VisualFactory;
  readonly batches: VisualBatches;
  constructor(
    @Inject(GenerationService) generation: GenerationService,
    @Inject(SecurityService) readonly security: SecurityService,
  ) {
    this.factory = new VisualFactory(generation.engine);
    this.batches = new VisualBatches(this.factory);
  }
  async submit(req: AuthRequest, body: unknown, id?: string) {
    await this.security.limit('generation-create', req.identity.user.id, 60, 3600);
    return this.factory.submit(req.identity.user.id, req.identity.session.id, body, id);
  }
  async admin(
    req: AuthRequest,
    id: string,
    action: 'draft' | 'publish' | 'settings' | 'reorder',
    body: unknown,
  ) {
    await this.security.limit('visual-config', req.identity.user.id, 60, 3600);
    return this.factory.adminWrite(req.identity.user.id, req.identity.session.id, id, action, body);
  }
  // 卡面图即时生效，和草稿/发布共用同一份限流与模板行锁。
  async cover(req: AuthRequest, id: string, slot: VisualCoverSlot, body: unknown, bytes?: Buffer) {
    await this.security.limit('visual-config', req.identity.user.id, 60, 3600);
    return this.factory.adminCover(
      req.identity.user.id,
      req.identity.session.id,
      id,
      slot,
      body,
      bytes,
    );
  }
}
