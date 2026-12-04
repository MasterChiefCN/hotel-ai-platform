import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpException,
  Inject,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { InfrastructureService } from '../../infrastructure.service';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { parse } from '../validation';
import { StorageService } from './storage.service';
import { InvalidVideoRange } from '../../../../../packages/storage/src/local';

@Controller('admin/storage')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class StorageController {
  constructor(@Inject(StorageService) private readonly service: StorageService) {}
  @Get() settings() {
    return this.service.view();
  }
  @Post() save(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.save(req.identity, body);
  }
  @Post('test') test(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.test(req.identity, body);
  }
}

@Controller('storage')
export class LocalDownloadController {
  constructor(@Inject(InfrastructureService) private readonly infra: InfrastructureService) {}
  // 只接受服务端签发的短期能力链接，不开放任意 key 签名或静态根目录。
  @Get('local-download')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async download(
    @Query() query: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { key, expires, signature } = parse(
      z
        .object({
          key: z.string().max(1000),
          expires: z.string().max(12),
          signature: z.string().max(100),
        })
        .strict(),
      query,
    );
    if (!this.infra.storage.local.verifyDownload(key, expires, signature))
      throw new ForbiddenException('下载链接无效或已过期');
    try {
      const result = await this.infra.storage.local.read(key, req.get('range'));
      if (result.contentType === 'video/mp4') res.setHeader('Accept-Ranges', 'bytes');
      if (result.range) {
        res.status(206);
        res.setHeader(
          'Content-Range',
          `bytes ${result.range.start}-${result.range.end}/${result.sizeBytes}`,
        );
      }
      return new StreamableFile(result.stream, {
        type: result.contentType,
        length: result.range ? result.range.end - result.range.start + 1 : result.sizeBytes,
        disposition: result.contentType === 'video/mp4' ? 'inline' : 'attachment',
      });
    } catch (error) {
      if (error instanceof InvalidVideoRange) {
        res.setHeader('Content-Range', `bytes */${error.size}`);
        throw new HttpException('无效的视频播放范围', 416);
      }
      throw new NotFoundException('素材不存在或无法读取');
    }
  }
}
