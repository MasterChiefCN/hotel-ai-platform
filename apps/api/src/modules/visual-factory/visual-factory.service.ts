import { Inject, Injectable } from '@nestjs/common';
import { GenerationService } from '../generation/generation.service';
import { SecurityService, type AuthRequest } from '../identity/security.service';
import { VisualFactory } from '../../../../../packages/visual-factory/src/service';
@Injectable()
export class VisualFactoryService {
  readonly factory: VisualFactory;
  constructor(
    @Inject(GenerationService) generation: GenerationService,
    @Inject(SecurityService) readonly security: SecurityService,
  ) {
    this.factory = new VisualFactory(generation.engine);
  }
  async submit(req: AuthRequest, body: unknown, id?: string) {
    await this.security.limit('generation-create', req.identity.user.id, 60, 3600);
    return this.factory.submit(req.identity.user.id, req.identity.session.id, body, id);
  }
  async admin(
    req: AuthRequest,
    id: string,
    action: 'draft' | 'publish' | 'settings',
    body: unknown,
  ) {
    await this.security.limit('visual-config', req.identity.user.id, 60, 3600);
    return this.factory.adminWrite(req.identity.user.id, req.identity.session.id, id, action, body);
  }
}
