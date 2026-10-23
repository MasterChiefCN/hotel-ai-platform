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
import { CsrfGuard, SessionGuard, type AuthRequest } from '../identity/security.service';
import { WorkspacesService } from './workspaces.service';

@Controller()
@UseGuards(CsrfGuard, SessionGuard)
export class WorkspacesController {
  constructor(@Inject(WorkspacesService) private readonly service: WorkspacesService) {}
  @Get('workspaces') list(@Req() req: AuthRequest) {
    return this.service.list(req.identity.user.id);
  }
  @Post('workspaces') create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.create(req.identity.user.id, body);
  }
  @Patch('workspaces/:workspaceId') rename(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
    @Body() body: unknown,
  ) {
    return this.service.rename(req.identity.user.id, workspaceId, body);
  }
  @Get('workspaces/:workspaceId/members') members(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.service.members(req.identity.user.id, workspaceId);
  }
  @Patch('workspaces/:workspaceId/members/:userId') changeMember(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('userId') userId: string,
    @Body() body: unknown,
  ) {
    return this.service.changeMember(req.identity.user.id, workspaceId, userId, body);
  }
  @Delete('workspaces/:workspaceId/members/:userId') removeMember(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('userId') userId: string,
  ) {
    return this.service.removeMember(req.identity.user.id, workspaceId, userId);
  }
  @Post('workspaces/:workspaceId/transfer') transfer(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
    @Body() body: unknown,
  ) {
    return this.service.transfer(req.identity.user.id, workspaceId, body);
  }
  @Get('workspaces/:workspaceId/hotels') hotels(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.service.hotels(req.identity.user.id, workspaceId);
  }
  @Post('workspaces/:workspaceId/hotels') createHotel(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
    @Body() body: unknown,
  ) {
    return this.service.createHotel(req.identity.user.id, workspaceId, body);
  }
  @Patch('workspaces/:workspaceId/hotels/:hotelId') updateHotel(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('hotelId') hotelId: string,
    @Body() body: unknown,
  ) {
    return this.service.updateHotel(req.identity.user.id, workspaceId, hotelId, body);
  }
  @Get('workspaces/:workspaceId/hotels/:hotelId/members') hotelMembers(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('hotelId') hotelId: string,
  ) {
    return this.service.hotelMembers(req.identity.user.id, workspaceId, hotelId);
  }
  @Post('workspaces/:workspaceId/hotels/:hotelId/members/:userId') setHotelMember(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('hotelId') hotelId: string,
    @Param('userId') userId: string,
    @Body() body: unknown,
  ) {
    return this.service.setHotelMember(req.identity.user.id, workspaceId, hotelId, userId, body);
  }
  @Delete('workspaces/:workspaceId/hotels/:hotelId/members/:userId') removeHotelMember(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('hotelId') hotelId: string,
    @Param('userId') userId: string,
  ) {
    return this.service.removeHotelMember(req.identity.user.id, workspaceId, hotelId, userId);
  }
  @Post('workspaces/:workspaceId/invitations') invite(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
    @Body() body: unknown,
  ) {
    return this.service.invite(req.identity.user.id, workspaceId, body);
  }
  @Get('workspaces/:workspaceId/invitations') invitations(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.service.invitations(req.identity.user.id, workspaceId);
  }
  @Delete('workspaces/:workspaceId/invitations/:id') revoke(
    @Req() req: AuthRequest,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.service.revokeInvitation(req.identity.user.id, workspaceId, id);
  }
  @Get('invitations') pending(@Req() req: AuthRequest) {
    return this.service.pending(req.identity.user.id);
  }
  @Post('invitations/:id/accept') accept(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.accept(req.identity.user.id, id);
  }
}
