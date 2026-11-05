import { Module } from '@nestjs/common';
import { OtaController, AdminOtaController } from './modules/ota/ota.controller';
import { OtaService } from './modules/ota/ota.service';
import { AgentController, AdminAgentController } from './modules/agent/agent.controller';
import { AgentService } from './modules/agent/agent.service';
import { DeepSeekSearchTransport } from '../../../packages/agent/src/search-transport';
import {
  OperationsController,
  AdminOperationsController,
} from './modules/operations/operations.controller';
import { OperationsService } from './modules/operations/operations.service';
import {
  VisualFactoryController,
  AdminVisualFactoryController,
} from './modules/visual-factory/visual-factory.controller';
import { VisualFactoryService } from './modules/visual-factory/visual-factory.service';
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
import { RecoveryService } from './modules/identity/recovery.service';
import {
  SocialLoginController,
  AdminSocialLoginController,
} from './modules/identity/social-login.controller';
import { SocialLoginService } from './modules/identity/social-login.service';
import { WechatLoginTransport } from './modules/identity/wechat.transport';
import { MailService } from './modules/mail/mail.service';
import { PlatformController } from './modules/platform/platform.controller';
import { ChannelsController } from './modules/channels/channels.controller';
import { ChannelsService } from './modules/channels/channels.service';
import { OpenAiTransport } from '../../../packages/providers/src/transport';
import {
  BillingController,
  PublicBillingController,
  AdminBillingController,
} from './modules/billing/billing.controller';
import { BillingService } from './modules/billing/billing.service';
import {
  PaymentController,
  AdminPaymentController,
  WechatNotifyController,
} from './modules/payments/payments.controller';
import { PaymentsService } from './modules/payments/payments.service';
import { WechatTransport } from '../../../packages/payments/src/wechat';
import {
  AdminAnnouncementsController,
  AnnouncementsController,
} from './modules/announcements/announcements.controller';
import { AnnouncementsService } from './modules/announcements/announcements.service';

import { StorageController, LocalDownloadController } from './modules/storage/storage.controller';
import { StorageService, CosConnectionProbe } from './modules/storage/storage.service';
import { GenerationService, ReferenceUploadGuard } from './modules/generation/generation.service';
import {
  MaterialsController,
  AdminMaterialsController,
} from './modules/materials/materials.controller';
import { MaterialsService } from './modules/materials/materials.service';
import {
  AdminGenerationController,
  GenerationController,
} from './modules/generation/generation.controller';

@Module({
  controllers: [
    OtaController,
    AdminOtaController,
    AgentController,
    AdminAgentController,
    OperationsController,
    AdminOperationsController,
    VisualFactoryController,
    AdminVisualFactoryController,
    MaterialsController,
    AdminMaterialsController,
    HealthController,
    GenerationController,
    AdminGenerationController,
    StorageController,
    LocalDownloadController,
    IdentityController,
    SocialLoginController,
    AdminSocialLoginController,
    PlatformController,
    ChannelsController,
    BillingController,
    PublicBillingController,
    AdminBillingController,
    PaymentController,
    AdminPaymentController,
    WechatNotifyController,
    AnnouncementsController,
    AdminAnnouncementsController,
  ],
  providers: [
    OtaService,
    DeepSeekSearchTransport,
    AgentService,
    OperationsService,
    VisualFactoryService,
    MaterialsService,
    InfrastructureService,
    GenerationService,
    ReferenceUploadGuard,
    StorageService,
    CosConnectionProbe,
    IdentityService,
    SecurityService,
    VerificationService,
    RecoveryService,
    SocialLoginService,
    WechatLoginTransport,
    MailService,
    CsrfGuard,
    SessionGuard,
    PlatformGuard,
    ChannelsService,
    OpenAiTransport,
    BillingService,
    PaymentsService,
    WechatTransport,
    AnnouncementsService,
  ],
})
export class AppModule {}
