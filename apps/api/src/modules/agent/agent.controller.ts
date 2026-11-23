import { creditsString } from '../../../../../packages/contracts/src/credits';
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
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  CsrfGuard,
  SessionGuard,
  PlatformGuard,
  type AuthRequest,
} from '../identity/security.service';
import { parse, uuid } from '../validation';
import { AgentService } from './agent.service';

const page = (q: unknown) =>
  parse(z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }).strict(), q).page;
@Controller('agent')
@UseGuards(CsrfGuard, SessionGuard)
export class AgentController {
  constructor(@Inject(AgentService) readonly service: AgentService) {}
  @Get('skills') skills(@Req() req: AuthRequest, @Query() q: unknown) {
    const query = parse(
      z
        .object({
          page: z.coerce.number().int().min(1).max(10000).default(1),
          search: z.string().max(200).default(''),
          category: z.string().max(60).default(''),
        })
        .strict(),
      q,
    );
    return this.service.platform.skills.userList(req.identity.user.id, query);
  }
  @Patch('skills/:id/preference') async skillPreference(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.platform.skills.preference(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
  @Get('catalog') catalog() {
    return this.service.platform.catalog();
  }
  @Get('starters') async starters() {
    const { cards } = await this.service.platform.starterSettings();
    return cards;
  }
  @Get('memory') memory(@Req() req: AuthRequest) {
    return this.service.platform.memory(req.identity.user.id);
  }
  @Patch('memory') async saveMemory(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req);
    return this.service.platform.saveMemory(req.identity.user.id, req.identity.session.id, body);
  }
  @Post('memory/skip') async skipMemoryOnboarding(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req);
    return this.service.platform.skipMemoryOnboarding(
      req.identity.user.id,
      req.identity.session.id,
      body,
    );
  }
  @Get('tasks') list(@Req() req: AuthRequest, @Query() q: unknown) {
    const query = parse(
      z
        .object({
          page: z.coerce.number().int().min(1).max(10000).default(1),
          search: z.string().trim().max(120).default(''),
        })
        .strict(),
      q,
    );
    return this.service.platform.list(req.identity.user.id, query.page, query.search);
  }
  @Post('tasks') async submit(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req);
    return this.service.platform.submit(req.identity.user.id, req.identity.session.id, body);
  }
  @Get('tasks/:id') detail(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.platform.detail(req.identity.user.id, uuid(id));
  }
  @Post('tasks/:id/messages') async message(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.platform.submit(
      req.identity.user.id,
      req.identity.session.id,
      body,
      uuid(id),
    );
  }
  @Post('tasks/:id/feedback') async feedback(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.platform.feedback(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
  @Post('tasks/:id/stop') async stop(@Req() req: AuthRequest, @Param('id') id: string) {
    await this.service.limit(req);
    return this.service.platform.change(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      'stop',
    );
  }
  @Post('tasks/:id/proposals/:proposalId/:decision') async decideProposal(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Param('proposalId') proposalId: string,
    @Param('decision') decision: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.platform.proposals.decide(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      uuid(proposalId),
      parse(z.enum(['approve', 'reject']), decision),
      body,
    );
  }
  @Patch('tasks/:id/proposals/:proposalId') async editProposal(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Param('proposalId') proposalId: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.platform.proposals.edit(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      uuid(proposalId),
      body,
    );
  }
  @Post('tasks/:id/retry') async retry(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.platform.retry(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
  @Patch('tasks/:id') async rename(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.platform.change(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      'rename',
      body,
    );
  }
  @Delete('tasks/:id') async remove(@Req() req: AuthRequest, @Param('id') id: string) {
    await this.service.limit(req);
    return this.service.platform.change(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      'delete',
    );
  }
  @Get('tasks/:id/events') async events(
    @Req() req: AuthRequest,
    @Param('id') raw: string,
    @Res() res: Response,
  ) {
    const id = uuid(raw),
      userId = req.identity.user.id;
    await this.service.platform.detail(userId, id);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    let closed = false,
      revision = 0;
    res.on('close', () => {
      closed = true;
    });
    const until = Date.now() + 25000;
    try {
      while (!closed && Date.now() < until) {
        await this.service.security.authenticate(req);
        const row = await this.service.platform.db.agentTask.findFirst({
          where: { id, userId, deletedAt: null },
          select: { revision: true },
        });
        if (!row) break;
        if (row.revision !== revision) {
          const value = await this.service.platform.detail(userId, id);
          revision = value.revision;
          res.write(`id: ${revision}\nevent: state\ndata: ${JSON.stringify(value)}\n\n`);
        } else res.write(': heartbeat\n\n');
        await new Promise<void>((resolve) => setTimeout(resolve, 1000));
      }
    } catch {
      if (!closed) res.write('event: expired\ndata: {}\n\n');
    } finally {
      res.end();
    }
  }
}
@Controller('admin/agent')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminAgentController {
  constructor(@Inject(AgentService) readonly service: AgentService) {}
  @Get('skills') skills(@Query() q: unknown) {
    return this.service.platform.skills.list(page(q));
  }
  @Post('skills') async createSkill(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req);
    return this.service.platform.skills.save(req.identity.user.id, req.identity.session.id, body);
  }
  @Post('skills/preview') async previewSkill(@Body() body: unknown) {
    return this.service.platform.skills.preview(body);
  }
  @Post('skills/import-preview') async importSkill(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req);
    return this.service.platform.skills.preview(body);
  }
  @Get('skills/:id') skill(@Param('id') id: string) {
    return this.service.platform.skills.get(uuid(id));
  }
  @Get('skills/:id/export') exportSkill(@Param('id') id: string, @Query() query: unknown) {
    const q = parse(z.object({ versionId: z.uuid().optional() }).strict(), query);
    return this.service.platform.skills.export(uuid(id), q.versionId);
  }
  @Patch('skills/:id') async saveSkill(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.platform.skills.save(
      req.identity.user.id,
      req.identity.session.id,
      body,
      uuid(id),
    );
  }
  @Post('skills/:id/publish') async publishSkill(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.platform.skills.save(
      req.identity.user.id,
      req.identity.session.id,
      body,
      uuid(id),
      true,
    );
  }
  @Patch('skills/:id/status') async toggleSkill(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    await this.service.platform.skills.toggle(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
    return { message: '技能状态已更新' };
  }
  @Delete('skills/:id') async deleteSkill(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    await this.service.limit(req);
    return this.service.platform.skills.remove(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      body,
    );
  }
  @Get('settings') settings() {
    return this.service.platform.admin();
  }
  @Get('starters') starters() {
    return this.service.platform.starterSettings();
  }
  @Patch('starters') async saveStarters(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req);
    return this.service.platform.saveStarterSettings(
      req.identity.user.id,
      req.identity.session.id,
      body,
    );
  }
  @Get('search/settings') searchSettings() {
    return this.service.platform.search.settings();
  }
  @Get('search/requests') async searchRequests(@Query() q: unknown) {
    const items = await this.service.platform.db.searchRequest.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
      skip: (page(q) - 1) * 20,
      select: {
        id: true,
        userId: true,
        status: true,
        unitCredits: true,
        amount: true,
        settled: true,
        createdAt: true,
      },
    });
    return items.map((r) => ({
      ...r,
      unitCredits: creditsString(r.unitCredits),
      amount: creditsString(r.amount),
      settled: creditsString(r.settled),
    }));
  }
  @Patch('search/settings') async saveSearch(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req);
    return this.service.platform.search.save(req.identity.user.id, req.identity.session.id, body);
  }
  @Patch('settings') async save(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req);
    return this.service.platform.saveSettings(req.identity.user.id, req.identity.session.id, body);
  }
  @Post('publish') async publish(@Req() req: AuthRequest, @Body() body: unknown) {
    await this.service.limit(req);
    return this.service.platform.saveSettings(
      req.identity.user.id,
      req.identity.session.id,
      body,
      true,
    );
  }
  @Get('runs') runs(@Query() q: unknown) {
    return this.service.platform.adminRuns(page(q));
  }
  @Get('feedback') feedback() {
    return this.service.platform.feedbackStats();
  }
}
