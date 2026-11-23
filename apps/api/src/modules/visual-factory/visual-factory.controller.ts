import {
  BadRequestException,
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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { visualCoverSlots } from '../../../../../packages/contracts/src/visual-factory';
import {
  CsrfGuard,
  SessionGuard,
  PlatformGuard,
  type AuthRequest,
} from '../identity/security.service';
import { parse, uuid } from '../validation';
import { CARD_COVER_MAX_BYTES } from '../../../../../packages/visual-factory/src/covers';
import { VisualFactoryService } from './visual-factory.service';

const coverSlot = z.enum(visualCoverSlots);

@Controller('visual-factory')
@UseGuards(CsrfGuard, SessionGuard)
export class VisualFactoryController {
  constructor(@Inject(VisualFactoryService) readonly service: VisualFactoryService) {}
  @Get('templates') catalog() {
    return this.service.factory.catalog();
  }
  @Get('cards') cards(@Req() req: AuthRequest) {
    return this.service.factory.savedCards(req.identity.user.id);
  }
  @Post('cards') async saveCard(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.security.limit('visual-card-write', req.identity.user.id, 60, 3600);
    return this.service.factory.saveCard(req.identity.user.id, req.identity.session.id, body);
  }
  @Patch('cards/:id') async updateCard(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.security.limit('visual-card-write', req.identity.user.id, 60, 3600);
    return this.service.factory.updateCard(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
  @Delete('cards/:id') async removeCard(@Req() req: AuthRequest, @Param('id') id: string) {
    await this.service.security.limit('visual-card-write', req.identity.user.id, 60, 3600);
    return this.service.factory.removeCard(req.identity.user.id, req.identity.session.id, uuid(id));
  }
  @Get('batches') batches(@Req() req: AuthRequest) {
    return this.service.batches.list(req.identity.user.id);
  }
  @Get('batches/:id') batch(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.batches.detail(req.identity.user.id, uuid(id));
  }
  @Post('batches') async createBatch(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.security.limit('visual-batch-create', req.identity.user.id, 20, 3600);
    return this.service.batches.create(req.identity.user.id, req.identity.session.id, body);
  }
  @Get('creations') list(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.factory.list(req.identity.user.id, query);
  }
  @Post('creations') create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.submit(req, body);
  }
  @Post('creations/:id/retry') async retry(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.security.limit('generation-create', req.identity.user.id, 60, 3600);
    return this.service.factory.retry(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
  @Get('creations/:id') detail(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.factory.detail(req.identity.user.id, uuid(id));
  }
  @Patch('creations/:id') rename(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.factory.rename(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
  @Delete('creations/:id') remove(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.factory.remove(req.identity.user.id, req.identity.session.id, uuid(id));
  }
  @Post('creations/:id/revisions') revise(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.submit(req, body, uuid(id));
  }
}
@Controller('admin/visual-factory/templates')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminVisualFactoryController {
  constructor(@Inject(VisualFactoryService) readonly service: VisualFactoryService) {}
  @Get('free-price') freePrice() {
    return this.service.factory.adminFreePrice();
  }
  @Patch('free-price') async setFreePrice(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.security.limit('visual-config', req.identity.user.id, 60, 3600);
    return this.service.factory.adminSetFreePrice(
      req.identity.user.id,
      req.identity.session.id,
      body,
    );
  }
  @Get() list() {
    return this.service.factory.adminTemplates();
  }
  @Post() async create(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.security.limit('visual-config', req.identity.user.id, 60, 3600);
    return this.service.factory.adminCreate(req.identity.user.id, req.identity.session.id, body);
  }
  @Post('preview') preview(@Body() body: unknown) {
    return this.service.factory.preview(body);
  }
  @Post(':id/versions') draft(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.admin(req, uuid(id), 'draft', body);
  }
  @Post(':id/publish') publish(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.admin(req, uuid(id), 'publish', body);
  }
  @Patch(':id') settings(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.service.admin(req, uuid(id), 'settings', body);
  }
  @Patch(':id/disclaimer') disclaimer(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.admin(req, uuid(id), 'disclaimer', body);
  }
  @Post(':id/reorder') reorder(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.admin(req, uuid(id), 'reorder', body);
  }
  @Post(':id/covers/:slot')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: CARD_COVER_MAX_BYTES, files: 1, fields: 1, parts: 2 },
    }),
  )
  cover(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Param('slot') slot: string,
    @Body() body: unknown,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    if (!file?.buffer) throw new BadRequestException('请选择卡面图');
    return this.service.cover(req, uuid(id), parse(coverSlot, slot), body, file.buffer);
  }
  @Delete(':id/covers/:slot')
  clearCover(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Param('slot') slot: string,
    @Query() query: unknown,
  ) {
    return this.service.cover(req, uuid(id), parse(coverSlot, slot), query);
  }
}
