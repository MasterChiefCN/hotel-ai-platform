import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { InfrastructureService } from './infrastructure.service';
import { IdentityController } from './modules/identity/identity.controller';
import { IdentityService } from './modules/identity/identity.service';
import {
  CsrfGuard,
  PlatformGuard,
  SecurityService,
  SessionGuard,
} from './modules/identity/security.service';
import { VerificationService } from './modules/identity/verification.service';
import { MailService } from './modules/mail/mail.service';
import { WorkspacesController } from './modules/workspaces/workspaces.controller';
import { WorkspacesService } from './modules/workspaces/workspaces.service';
import { PlatformController } from './modules/platform/platform.controller';
import { ChannelsController } from './modules/channels/channels.controller';
import { ChannelsService } from './modules/channels/channels.service';
import { OpenAiTransport } from '../../../packages/providers/src/transport';

@Module({
  controllers: [
    HealthController,
    IdentityController,
    WorkspacesController,
    PlatformController,
    ChannelsController,
  ],
  providers: [
    InfrastructureService,
    IdentityService,
    SecurityService,
    VerificationService,
    MailService,
    WorkspacesService,
    CsrfGuard,
    SessionGuard,
    PlatformGuard,
    ChannelsService,
    OpenAiTransport,
  ],
})
export class AppModule {}
