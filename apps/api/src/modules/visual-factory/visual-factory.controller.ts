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
} from '@nestjs/common';
import { z } from 'zod';
import {
  CsrfGuard,
  SessionGuard,
  PlatformGuard,
  type AuthRequest,
} from '../identity/security.service';
import { parse, uuid } from '../validation';
import { VisualFactoryService } from './visual-factory.service';

@Controller('visual-factory')
@UseGuards(CsrfGuard, SessionGuard)
export class VisualFactoryController {
  constructor(@Inject(VisualFactoryService) readonly service: VisualFactoryService) {}
  @Get('templates') catalog() {
    return this.service.factory.catalog();
  }
  @Get('creations') list(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.factory.list(req.identity.user.id, query);
  }
  @Post('creations') create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.submit(req, body);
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
  @Get('legacy') legacy(@Req() req: AuthRequest, @Query() query: unknown) {
    const q = parse(
      z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }).strict(),
      query,
    );
    return this.service.factory.legacy(req.identity.user.id, q.page);
  }
  @Post('import') import(@Req() req: AuthRequest, @Body() body: unknown) {
    const q = parse(z.object({ requestId: z.uuid() }).strict(), body);
    return this.service.factory.importLegacy(
      req.identity.user.id,
      req.identity.session.id,
      q.requestId,
    );
  }
  @Delete('legacy/:id') removeLegacy(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.factory.remove(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      true,
    );
  }
}
@Controller('admin/visual-factory/templates')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminVisualFactoryController {
  constructor(@Inject(VisualFactoryService) readonly service: VisualFactoryService) {}
  @Get() list() {
    return this.service.factory.adminTemplates();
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
}
