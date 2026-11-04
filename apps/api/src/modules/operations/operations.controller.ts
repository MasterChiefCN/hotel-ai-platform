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
import {
  CsrfGuard,
  SessionGuard,
  PlatformGuard,
  type AuthRequest,
} from '../identity/security.service';
import { uuid } from '../validation';
import { OperationsService } from './operations.service';
@Controller('operations')
@UseGuards(CsrfGuard, SessionGuard)
export class OperationsController {
  constructor(@Inject(OperationsService) readonly service: OperationsService) {}
  @Get('templates') catalog() {
    return this.service.operations.catalog();
  }
  @Get('profile') profile(@Req() req: AuthRequest) {
    return this.service.operations.profile(req.identity.user.id);
  }
  @Patch('profile') async saveProfile(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req);
    return this.service.operations.saveProfile(req.identity.user.id, req.identity.session.id, body);
  }
  @Get('creations') list(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.operations.list(req.identity.user.id, query);
  }
  @Post('creations') submit(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.submit(req, body);
  }
  @Post('creations/:id/retry') async retry(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.operations.retry(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
  @Get('creations/:id') detail(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.operations.detail(req.identity.user.id, uuid(id));
  }
  @Patch('creations/:id') async rename(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.operations.change(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
  @Delete('creations/:id') async remove(@Req() req: AuthRequest, @Param('id') id: string) {
    await this.service.limit(req);
    return this.service.operations.change(req.identity.user.id, req.identity.session.id, uuid(id));
  }
  @Post('creations/:id/revisions') revise(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.submit(req, body, uuid(id));
  }
  @Post('creations/:id/edits') async edit(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.operations.edit(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
  @Get('revisions/:id/brief') brief(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    return this.service.operations.brief(req.identity.user.id, uuid(id), query);
  }
}
@Controller('admin/operations')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminOperationsController {
  constructor(@Inject(OperationsService) readonly service: OperationsService) {}
  @Get('templates') templates() {
    return this.service.operations.adminTemplates();
  }
  @Post('templates/preview') preview(@Body() body: unknown) {
    return this.service.operations.preview(body);
  }
  @Post('templates/:id/versions') async draft(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.operations.adminWrite(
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
    return this.service.operations.adminWrite(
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
    return this.service.operations.adminWrite(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      'settings',
      body,
    );
  }
  @Get('nodes') nodes() {
    return this.service.operations.nodes();
  }
  @Patch('nodes/:id') async node(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.operations.saveNode(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
}
