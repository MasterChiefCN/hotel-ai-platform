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
  admin(
    req: AuthRequest,
    id: string,
    action: Parameters<VisualFactory['adminWrite']>[3],
    body: unknown,
  ) {
    return this.factory.adminWrite(req.identity.user.id, req.identity.session.id, id, action, body);
  }
  cover(req: AuthRequest, id: string, slot: VisualCoverSlot, body: unknown, bytes?: Buffer) {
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
