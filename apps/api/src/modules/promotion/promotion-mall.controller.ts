import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ReferenceUploadGuard } from '../generation/generation.service';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { uuid } from '../validation';
import { PromotionMallService } from './promotion-mall.service';

@Controller('promotion/mall')
@UseGuards(CsrfGuard, SessionGuard)
export class PromotionMallController {
  constructor(@Inject(PromotionMallService) private readonly mall: PromotionMallService) {}

  @Get('products')
  @Header('Cache-Control', 'private, no-store')
  products(@Req() req: AuthRequest, @Query('page') page: unknown) {
    return this.mall.products(page, req.identity.user.id);
  }

  @Get('products/:id/image')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async image(@Req() req: AuthRequest, @Param('id') id: string) {
    return new StreamableFile(await this.mall.image(uuid(id), req.identity.user.id), {
      type: 'image/webp',
    });
  }

  @Get('products/:id/subscription')
  @Header('Cache-Control', 'private, no-store')
  subscription(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.mall.subscriptionQuote(req.identity.user.id, uuid(id));
  }

  @Get('redemptions')
  history(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.mall.history(req.identity.user.id, query);
  }

  @Post('redemptions')
  submit(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.mall.submit(req, body);
  }
}

@Controller('admin/promotion/mall')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminPromotionMallController {
  constructor(@Inject(PromotionMallService) private readonly mall: PromotionMallService) {}

  @Get('products')
  products(@Query('page') page: unknown) {
    return this.mall.products(page);
  }

  @Get('subscription-plans')
  subscriptionPlans() {
    return this.mall.subscriptionPlans();
  }

  @Get('products/:id/image')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async image(@Param('id') id: string) {
    return new StreamableFile(await this.mall.image(uuid(id)), { type: 'image/webp' });
  }

  @Post('products/save')
  @HttpCode(200)
  @UseGuards(ReferenceUploadGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1, fieldSize: 4096, fields: 1, parts: 3 },
    }),
  )
  saveProduct(
    @Req() req: AuthRequest,
    @Body('data') metadata: unknown,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.mall.saveProduct(req, metadata, file?.buffer);
  }

  @Get('redemptions')
  queue(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.mall.queue(req.identity.user.id, query);
  }

  @Get('redemptions/:id')
  detail(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.mall.detail(req.identity.user.id, uuid(id));
  }

  @Post('redemptions/:id/action')
  @HttpCode(200)
  act(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.mall.act(req, uuid(id), body);
  }

  @Post('redemptions/:id/account')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  account(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.mall.reveal(req, uuid(id));
  }
}
