import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  Header,
  UploadedFile,
  UseInterceptors,
  StreamableFile,
  BadRequestException,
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
import { AnnouncementsService } from './announcements.service';

@Controller('announcements')
@UseGuards(CsrfGuard, SessionGuard)
export class AnnouncementsController {
  constructor(@Inject(AnnouncementsService) private readonly announcements: AnnouncementsService) {}
  @Get() list(@Query() query: unknown) {
    return this.announcements.list(query);
  }
  @Get(':id') detail(@Param('id') id: string, @Query() query: unknown) {
    return this.announcements.detail(uuid(id), query);
  }
  @Get(':id/images/:assetId')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async image(@Param('id') id: string, @Param('assetId') assetId: string) {
    const result = await this.announcements.image(uuid(assetId), uuid(id));
    return new StreamableFile(result.bytes, { type: result.contentType, disposition: 'inline' });
  }
}

@Controller('admin/announcements')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminAnnouncementsController {
  constructor(@Inject(AnnouncementsService) private readonly announcements: AnnouncementsService) {}
  @Get() list(@Query() query: unknown) {
    return this.announcements.list(query, true);
  }
  @Post('assets')
  @UseGuards(ReferenceUploadGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
    }),
  )
  upload(@Req() req: AuthRequest, @UploadedFile() file?: { buffer: Buffer }) {
    if (!file) throw new BadRequestException('请选择图片');
    return this.announcements.upload(req.identity.user.id, req.identity.session.id, file.buffer);
  }
  @Get('assets/:assetId')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async image(@Param('assetId') assetId: string) {
    const result = await this.announcements.image(uuid(assetId));
    return new StreamableFile(result.bytes, { type: result.contentType, disposition: 'inline' });
  }
  @Post() create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.announcements.save(req.identity.user.id, req.identity.session.id, null, body);
  }
  @Patch(':id') update(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.announcements.save(req.identity.user.id, req.identity.session.id, uuid(id), body);
  }
  @Delete(':id') remove(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.announcements.remove(req.identity.user.id, req.identity.session.id, uuid(id));
  }
}
