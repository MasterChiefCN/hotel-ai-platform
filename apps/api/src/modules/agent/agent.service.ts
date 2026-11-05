import { Inject, Injectable } from '@nestjs/common';
import { GenerationService } from '../generation/generation.service';
import { AgentPlatform } from '../../../../../packages/agent/src/service';
import { AgentRunner } from '../../../../../packages/agent/src/runtime';
import { DeepSeekSearchTransport } from '../../../../../packages/agent/src/search-transport';
import { SecurityService, type AuthRequest } from '../identity/security.service';

@Injectable()
export class AgentService {
  readonly platform: AgentPlatform;
  readonly runner: AgentRunner;
  constructor(
    @Inject(GenerationService) generation: GenerationService,
    @Inject(SecurityService) readonly security: SecurityService,
    @Inject(DeepSeekSearchTransport) search: DeepSeekSearchTransport,
  ) {
    this.platform = new AgentPlatform(generation.engine, search);
    this.runner = new AgentRunner(this.platform);
  }
  async limit(req: AuthRequest) {
    await this.security.limit('agent-write', req.identity.user.id, 120, 3600);
  }
}
