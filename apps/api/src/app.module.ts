import { Module } from '@nestjs/common';
import { OtaController, AdminOtaController } from './modules/ota/ota.controller';
import { OtaService } from './modules/ota/ota.service';
import { AgentController, AdminAgentController } from './modules/agent/agent.controller';
import { AgentService } from './modules/agent/agent.service';
import { DeepSeekSearchTransport } from '../../../packages/agent/src/search-transport';
import {
  VisualFactoryController,
  AdminVisualFactoryController,
} from './modules/visual-factory/visual-factory.controller';
import { VisualFactoryService } from './modules/visual-factory/visual-factory.service';
import {
  AdminVideoToolsController,
  VideoJobsController,
  VideoToolsController,
  VideoToolsService,
} from './modules/visual-factory/video-tools.controller';
import { HealthController } from './health.controller';
import { InfrastructureService } from './infrastructure.service';
import { IdentityController } from './modules/identity/identity.controller';
import { HomeCasesController } from './modules/platform/home-cases.controller';
import { IdentityService } from './modules/identity/identity.service';
import {
  CsrfGuard,
  PlatformGuard,
  SecurityService,
  SessionGuard,
} from './modules/identity/security.service';
import { VerificationService } from './modules/identity/verification.service';
import { RecoveryService } from './modules/identity/recovery.service';
import { AdminAuthController } from './modules/identity/admin-auth.controller';
import { PhoneService, SmsTransport } from './modules/identity/phone.service';
import {
  SocialLoginController,
  AdminSocialLoginController,
} from './modules/identity/social-login.controller';
import { SocialLoginService } from './modules/identity/social-login.service';
import { WechatLoginTransport } from './modules/identity/wechat.transport';
import { MailService } from './modules/mail/mail.service';
import { PlatformController } from './modules/platform/platform.controller';
import { CustomerSupportController } from './modules/platform/customer-support.controller';
import { CustomerSupportService } from './modules/platform/customer-support.service';
import { AdminOverviewService } from './modules/platform/admin-overview.service';
import { AdminCallLogsService } from './modules/platform/admin-call-logs.service';
import { PublicGuestController } from './modules/public/public-guest.controller';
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
import { DashboardController } from './modules/dashboard/dashboard.controller';
import { DashboardService } from './modules/dashboard/dashboard.service';
import {
  AdminPromotionController,
  PromotionController,
} from './modules/promotion/promotion.controller';
import { PromotionService } from './modules/promotion/promotion.service';
import {
  AdminPromotionMallController,
  PromotionMallController,
} from './modules/promotion/promotion-mall.controller';
import { PromotionMallService } from './modules/promotion/promotion-mall.service';
import {
  AdminHotelSuppliersController,
  HotelSuppliersController,
  PublicHotelSuppliersController,
} from './modules/hotel-suppliers/hotel-suppliers.controller';
import { HotelSuppliersService } from './modules/hotel-suppliers/hotel-suppliers.service';

@Module({
  controllers: [
    PromotionController,
    AdminPromotionController,
    PromotionMallController,
    AdminPromotionMallController,
    DashboardController,
    OtaController,
    AdminOtaController,
    AgentController,
    AdminAgentController,
    VisualFactoryController,
    AdminVisualFactoryController,
    VideoToolsController,
    AdminVideoToolsController,
    VideoJobsController,
    MaterialsController,
    AdminMaterialsController,
    HealthController,
    GenerationController,
    AdminGenerationController,
    StorageController,
    LocalDownloadController,
    IdentityController,
    AdminAuthController,
    HomeCasesController,
    PublicHotelSuppliersController,
    HotelSuppliersController,
    AdminHotelSuppliersController,
    SocialLoginController,
    AdminSocialLoginController,
    PlatformController,
    CustomerSupportController,
    PublicGuestController,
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
    PromotionService,
    PromotionMallService,
    HotelSuppliersService,
    DashboardService,
    OtaService,
    DeepSeekSearchTransport,
    AgentService,
    VisualFactoryService,
    VideoToolsService,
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
    PhoneService,
    SmsTransport,
    SocialLoginService,
    WechatLoginTransport,
    MailService,
    AdminOverviewService,
    AdminCallLogsService,
    CustomerSupportService,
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
