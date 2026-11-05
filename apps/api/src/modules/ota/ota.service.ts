import { Inject, Injectable } from '@nestjs/common';
import { GenerationService } from '../generation/generation.service';
import { SecurityService, type AuthRequest } from '../identity/security.service';
import { Ota } from '../../../../../packages/ota/src/service';
@Injectable()
export class OtaService {
  readonly ota: Ota;
  constructor(
    @Inject(GenerationService) generation: GenerationService,
    @Inject(SecurityService) readonly security: SecurityService,
  ) {
    this.ota = new Ota(generation.engine);
  }
  async limit(req: AuthRequest, kind = 'ota-write', count = 120) {
    await this.security.limit(kind, req.identity.user.id, count, 3600);
  }
}
