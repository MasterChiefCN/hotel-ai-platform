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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  CsrfGuard,
  SessionGuard,
  PlatformGuard,
  type AuthRequest,
} from '../identity/security.service';
import { ReferenceUploadGuard } from '../generation/generation.service';
import { uuid } from '../validation';
import { OtaService } from './ota.service';
import { BillingError } from '../../../../../packages/billing/src/calendar';
@Controller('ota')
@UseGuards(CsrfGuard, SessionGuard)
export class OtaController {
  constructor(@Inject(OtaService) readonly service: OtaService) {}
  @Get('catalog') catalog() {
    return this.service.ota.catalog();
  }
  @Get('creations') list(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.ota.list(req.identity.user.id, query);
  }
  @Post('creations') async create(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req, 'generation-create', 60);
    return this.service.ota.submit(req.identity.user.id, req.identity.session.id, body);
  }
  @Get('creations/:id') detail(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.ota.detail(req.identity.user.id, uuid(id));
  }
  @Patch('creations/:id') async rename(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.ota.change(req.identity.user.id, req.identity.session.id, uuid(id), body);
  }
  @Delete('creations/:id') async remove(@Req() req: AuthRequest, @Param('id') id: string) {
    await this.service.limit(req);
    return this.service.ota.change(req.identity.user.id, req.identity.session.id, uuid(id));
  }
  @Post('creations/:id/revisions') async revise(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req, 'generation-create', 60);
    return this.service.ota.submit(req.identity.user.id, req.identity.session.id, body, uuid(id));
  }
  @Post('creations/:id/edits') async edit(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.ota.edit(req.identity.user.id, req.identity.session.id, uuid(id), body);
  }
  @Post('revisions/:id/renders') async render(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req, 'ota-render', 30);
    return this.service.ota.render(req.identity.user.id, req.identity.session.id, uuid(id), body);
  }
  @Get('renders/:id') renderStatus(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.ota.renderStatus(req.identity.user.id, uuid(id));
  }
}
@Controller('admin/ota')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminOtaController {
  constructor(@Inject(OtaService) readonly service: OtaService) {}
  @Get('runs') runs(@Query() query: unknown) {
    return this.service.ota.adminRuns(query);
  }
  @Get('templates') templates() {
    return this.service.ota.adminTemplates();
  }
  @Post('templates/:id/versions') async draft(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.ota.templateWrite(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      'draft',
      body,
    );
  }
  @Post('templates/:id/publish') async publish(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.ota.templateWrite(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      'publish',
      body,
    );
  }
  @Patch('templates/:id') async settings(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.ota.templateWrite(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      'settings',
      body,
    );
  }
  @Get('rules') rules() {
    return this.service.ota.adminRules();
  }
  @Get('rules/:id/source') source(@Param('id') id: string) {
    return this.service.ota.ruleSource(uuid(id));
  }
  @Post('rules') async createRule(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req);
    return this.service.ota.ruleWrite(
      req.identity.user.id,
      req.identity.session.id,
      null,
      'draft',
      body,
    );
  }
  @Post('rules/:id/versions') async draftRule(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.ota.ruleWrite(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      'draft',
      body,
    );
  }
  @Post('rules/:id/publish') async publishRule(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.ota.ruleWrite(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      'publish',
      body,
    );
  }
  @Post('rules/:id/withdraw') async withdrawRule(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.ota.ruleWrite(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      'withdraw',
      body,
    );
  }
  @Delete('rules/:id') async deleteRule(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.ota.deleteRule(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
  @Post('rule-assets')
  @UseGuards(ReferenceUploadGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
    }),
  )
  assetUpload(@Req() req: AuthRequest, @UploadedFile() file?: { buffer: Buffer }) {
    if (!file) throw new BillingError(400, '请选择规则截图');
    return this.service.ota.uploadRuleAsset(
      req.identity.user.id,
      req.identity.session.id,
      file.buffer,
    );
  }
  @Get('rule-assets/:id') asset(@Param('id') id: string) {
    return this.service.ota.ruleAsset(uuid(id));
  }
}
