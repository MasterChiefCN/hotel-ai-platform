import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CUSTOMER_SUPPORT_IMAGE_MAX_BYTES } from '../../../../../packages/contracts/src/customer-support';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { CustomerSupportService } from './customer-support.service';

@Controller()
export class CustomerSupportController {
  constructor(@Inject(CustomerSupportService) private readonly support: CustomerSupportService) {}

  @Get('customer-support')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(SessionGuard)
  settings(@Req() req: AuthRequest) {
    return this.support.settings(req.identity.user.platformRole === 'ADMIN');
  }

  @Get('customer-support/qr/:revision')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @UseGuards(SessionGuard)
  qr(@Req() req: AuthRequest, @Param('revision') revision: string) {
    return this.support.qr(revision, req.identity.user.platformRole === 'ADMIN');
  }

  @Patch('admin/customer-support/visibility')
  @UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
  saveVisibility(@Req() req: AuthRequest, @Body() input: unknown) {
    return this.support.saveVisibility(req.identity, input);
  }

  @Patch('admin/usage-guide')
  @UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
  saveGuide(@Req() req: AuthRequest, @Body() input: unknown) {
    return this.support.saveGuide(req.identity, input);
  }

  @Post('admin/customer-support')
  @HttpCode(200)
  @UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: CUSTOMER_SUPPORT_IMAGE_MAX_BYTES, fieldSize: 2048, files: 1, fields: 2 },
    }),
  )
  save(@Req() req: AuthRequest, @Body() input: unknown, @UploadedFile() file?: { buffer: Buffer }) {
    return this.support.save(req.identity, input, file?.buffer);
  }
}
