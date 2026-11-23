import {
  Body,
  Controller,
  Delete,
  BadRequestException,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { REFERENCE_MAX_BYTES } from '../../../../../packages/contracts/src/references';
import type { Response } from 'express';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { uuid } from '../validation';
import { GenerationService, ReferenceUploadGuard } from './generation.service';
import { BillingError } from '../../../../../packages/billing/src/calendar';
import { generationPolicy } from '../../../../../packages/generation/src/limits';

@Controller('generations')
@UseGuards(CsrfGuard, SessionGuard)
export class GenerationController {
  constructor(@Inject(GenerationService) private readonly service: GenerationService) {}
  @Get('limits') limits() {
    return generationPolicy(this.service.engine.db);
  }
  @Get('models') models() {
    return Promise.all([
      this.service.engine.capabilities('text'),
      this.service.engine.capabilities('image-generation'),
    ]);
  }
  @Post('references')
  @UseGuards(ReferenceUploadGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: REFERENCE_MAX_BYTES, files: 1, fields: 0, parts: 1 },
    }),
  )
  upload(
    @Req() req: AuthRequest,
    @UploadedFile() file?: { buffer: Buffer; originalname?: string },
  ) {
    if (!file?.buffer) throw new BadRequestException('请选择参考图');
    return this.service.upload(req, file.buffer, file.originalname);
  }
  @Get('references') references(@Req() req: AuthRequest) {
    return this.service.engine.references.list(req.identity.user.id);
  }
  @Get('references/:id/download') referenceDownload(
    @Req() req: AuthRequest,
    @Param('id') id: string,
  ) {
    return this.service.engine.references.download(req.identity.user.id, uuid(id));
  }
  @Delete('references/:id') removeReference(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.engine.materials.remove(
      req.identity.user.id,
      uuid(id),
      req.identity.session.id,
    );
  }
  @Post() create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.create(req, body);
  }
  @Get() history(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.engine.history(req.identity.user.id, this.service.page(query));
  }
  @Get('assets/:id/download') asset(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.engine.asset(uuid(id), req.identity.user.id);
  }
  @Get(':id') view(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.engine.view(uuid(id), req.identity.user.id);
  }
  @Post(':id/stream')
  @HttpCode(200)
  async stream(@Req() req: AuthRequest, @Param('id') value: string, @Res() res: Response) {
    const id = uuid(value);
    const view = await this.service.engine.view(id, req.identity.user.id);
    if (view.kind !== 'text') throw new BillingError(400, '图片任务请查询任务状态');
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
    });
    res.flushHeaders();
    const send = (data: object) => {
      if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify(data)}\n\n`);
    };
    const timer = setInterval(() => {
      if (!res.destroyed) res.write(': heartbeat\n\n');
    }, 10000);
    try {
      await this.service.engine.execute(
        id,
        (text) => send({ type: 'delta', text }),
        (phase) => send({ type: 'progress', phase }),
        (text) => send({ type: 'reasoning', text }),
      );
      send({ type: 'state', request: await this.service.engine.view(id, req.identity.user.id) });
    } catch {
      send({ type: 'error', message: '处理结果待确认，请查询原请求，勿重复生成。' });
    } finally {
      clearInterval(timer);
      res.end();
    }
  }
}
@Controller('admin/generations')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminGenerationController {
  constructor(@Inject(GenerationService) private readonly service: GenerationService) {}
  @Get('reconciliation') pending(@Query() query: unknown) {
    return this.service.pending(query);
  }
  @Post(':id/reconcile') reconcile(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.reconcile(req, uuid(id), body);
  }
}
