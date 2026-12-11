import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  Param,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import type { Request } from 'express';
import { InfrastructureService } from '../../infrastructure.service';
import { AgentService } from '../agent/agent.service';
import { AnnouncementsService } from '../announcements/announcements.service';
import { SecurityService } from '../identity/security.service';
import { OtaService } from '../ota/ota.service';
import { CustomerSupportService } from '../platform/customer-support.service';
import { PromotionMallService } from '../promotion/promotion-mall.service';
import { PromotionService } from '../promotion/promotion.service';
import { uuid } from '../validation';
import { VisualFactoryService } from '../visual-factory/visual-factory.service';

@Controller('public')
export class PublicGuestController {
  constructor(
    @Inject(InfrastructureService) private readonly infra: InfrastructureService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(AnnouncementsService) private readonly announcements: AnnouncementsService,
    @Inject(VisualFactoryService) private readonly visualFactory: VisualFactoryService,
    @Inject(OtaService) private readonly ota: OtaService,
    @Inject(AgentService) private readonly agent: AgentService,
    @Inject(PromotionService) private readonly promotion: PromotionService,
    @Inject(PromotionMallService) private readonly promotionMall: PromotionMallService,
    @Inject(CustomerSupportService) private readonly support: CustomerSupportService,
  ) {}

  private async requireGuestAccess(req: Request) {
    await this.security.limit('public-guest-read', req.ip ?? '', 240, 60);
    const policy = await this.infra.database.platformSettings.findUnique({
      where: { id: 'default' },
      select: { initializedAt: true, guestModeEnabled: true },
    });
    if (!policy?.initializedAt || !policy.guestModeEnabled) {
      throw new ForbiddenException('游客模式暂未开放');
    }
  }

  @Get('announcements')
  @Header('Cache-Control', 'no-store')
  async announcementList(@Req() req: Request, @Query() query: unknown) {
    await this.requireGuestAccess(req);
    return this.announcements.list(query, false);
  }

  @Get('customer-support')
  @Header('Cache-Control', 'no-store')
  async supportSettings(@Req() req: Request) {
    await this.requireGuestAccess(req);
    return this.support.settings();
  }

  @Get('customer-support/qr/:revision')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async supportQr(@Req() req: Request, @Param('revision') revision: string) {
    await this.requireGuestAccess(req);
    return this.support.qr(revision);
  }

  @Get('announcements/:id')
  @Header('Cache-Control', 'no-store')
  async announcementDetail(@Req() req: Request, @Param('id') id: string, @Query() query: unknown) {
    await this.requireGuestAccess(req);
    return this.announcements.detail(uuid(id), query);
  }

  @Get('announcements/:id/images/:assetId')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async announcementImage(
    @Req() req: Request,
    @Param('id') id: string,
    @Param('assetId') assetId: string,
  ) {
    await this.requireGuestAccess(req);
    const result = await this.announcements.image(uuid(assetId), uuid(id));
    return new StreamableFile(result.bytes, { type: result.contentType, disposition: 'inline' });
  }

  @Get('visual-factory/templates')
  @Header('Cache-Control', 'no-store')
  async visualTemplates(@Req() req: Request) {
    await this.requireGuestAccess(req);
    return this.visualFactory.factory.catalog();
  }

  @Get('ota/catalog')
  @Header('Cache-Control', 'no-store')
  async otaCatalog(@Req() req: Request) {
    await this.requireGuestAccess(req);
    return this.ota.ota.catalog();
  }

  @Get('agent/showcase')
  @Header('Cache-Control', 'no-store')
  async agentShowcase(@Req() req: Request) {
    await this.requireGuestAccess(req);
    return this.agent.platform.publicShowcase();
  }

  @Get('promotion/overview')
  @Header('Cache-Control', 'no-store')
  async promotionOverview(@Req() req: Request) {
    await this.requireGuestAccess(req);
    return this.promotion.publicOverview();
  }

  @Get('promotion/mall/products')
  @Header('Cache-Control', 'no-store')
  async promotionProducts(@Req() req: Request, @Query('page') page: unknown) {
    await this.requireGuestAccess(req);
    return this.promotionMall.publicProducts(page);
  }

  @Get('promotion/mall/products/:id/image')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async promotionProductImage(@Req() req: Request, @Param('id') id: string) {
    await this.requireGuestAccess(req);
    return new StreamableFile(await this.promotionMall.publicImage(uuid(id)), {
      type: 'image/webp',
      disposition: 'inline',
    });
  }
}
