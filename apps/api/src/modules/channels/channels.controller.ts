import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { uuid } from '../validation';
import { ChannelsService } from './channels.service';
const actor = (req: AuthRequest) => ({
  userId: req.identity.user.id,
  sessionId: req.identity.session.id,
});
@Controller('admin')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class ChannelsController {
  constructor(@Inject(ChannelsService) private readonly channels: ChannelsService) {}
  @Get('generation-settings') generationSettings() {
    return this.channels.generationSettings();
  }
  @Patch('generation-settings') saveGenerationSettings(
    @Req() req: AuthRequest,
    @Body() body: unknown,
  ) {
    return this.channels.saveGenerationSettings(actor(req), body);
  }
  @Get('channels') list() {
    return this.channels.list();
  }
  @Get('channels/:id') detail(@Param('id') id: string) {
    return this.channels.detail(uuid(id));
  }
  @Post('channels') create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.channels.create(actor(req), body);
  }
  @Patch('channels/:id') update(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.channels.update(actor(req), uuid(id), body);
  }
  @Delete('channels/:id') archive(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.channels.archive(actor(req), uuid(id), body);
  }
  @Post('channels/:id/sync') sync(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.channels.sync(actor(req), uuid(id), body);
  }
  @Post('channels/:id/sync/apply') apply(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.channels.applySync(actor(req), uuid(id), body);
  }
  @Post('channels/:id/sync/availability') availability(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.channels.applyAvailability(actor(req), uuid(id), body);
  }
  @Post('channels/:id/models') addModel(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.channels.saveModel(actor(req), uuid(id), null, body);
  }
  @Patch('channels/:id/models/:modelId') updateModel(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Param('modelId') modelId: string,
    @Body() body: unknown,
  ) {
    return this.channels.saveModel(actor(req), uuid(id), uuid(modelId), body);
  }
  @Post('channels/:id/test') test(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.channels.connectionTest(actor(req), uuid(id), body);
  }
  @Get('models') models() {
    return this.channels.platformModels();
  }
  @Post('models') addPlatformModel(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.channels.createPlatformModel(actor(req), body);
  }
  @Patch('models/:id') updatePlatformModel(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.channels.updatePlatformModel(actor(req), uuid(id), body);
  }
  @Post('models/:id/routes') route(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.channels.saveRoute(actor(req), uuid(id), body);
  }
  @Patch('models/:id/price') price(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.channels.savePrice(actor(req), uuid(id), body);
  }
  @Delete('models/:id/routes/:routeId') removeRoute(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Param('routeId') routeId: string,
  ) {
    return this.channels.removeRoute(actor(req), uuid(id), uuid(routeId));
  }
}
