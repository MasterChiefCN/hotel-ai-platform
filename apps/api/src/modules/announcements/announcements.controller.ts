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
}

@Controller('admin/announcements')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminAnnouncementsController {
  constructor(@Inject(AnnouncementsService) private readonly announcements: AnnouncementsService) {}
  @Get() list(@Query() query: unknown) {
    return this.announcements.list(query, true);
  }
  @Post() create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.announcements.save(req.identity.user.id, null, body);
  }
  @Patch(':id') update(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.announcements.save(req.identity.user.id, uuid(id), body);
  }
  @Delete(':id') remove(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.announcements.remove(req.identity.user.id, uuid(id));
  }
}
