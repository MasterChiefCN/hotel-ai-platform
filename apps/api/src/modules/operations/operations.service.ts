import { Inject, Injectable } from '@nestjs/common';
import { GenerationService } from '../generation/generation.service';
import { SecurityService, type AuthRequest } from '../identity/security.service';
import { Operations } from '../../../../../packages/operations/src/service';
@Injectable()
export class OperationsService {
  readonly operations: Operations;
  constructor(
    @Inject(GenerationService) generation: GenerationService,
    @Inject(SecurityService) readonly security: SecurityService,
  ) {
    this.operations = new Operations(generation.engine);
  }
  async submit(req: AuthRequest, body: unknown, id?: string) {
    await this.security.limit('generation-create', req.identity.user.id, 60, 3600);
    return this.operations.submit(req.identity.user.id, req.identity.session.id, body, id);
  }
  async limit(req: AuthRequest) {
    await this.security.limit('operations-write', req.identity.user.id, 120, 3600);
  }
}
