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
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { GenerationService, ReferenceUploadGuard } from '../generation/generation.service';
import {
  MATERIAL_FOLDER_NAME_MAX,
  MATERIAL_NAME_MAX,
  UNFILED_MATERIALS,
} from '../../../../../packages/contracts/src/materials';
import { REFERENCE_MAX_BYTES } from '../../../../../packages/contracts/src/references';
import { parse, uuid } from '../validation';
import { MaterialsService } from './materials.service';

@Controller('materials')
@UseGuards(CsrfGuard, SessionGuard)
export class MaterialsController {
  constructor(@Inject(GenerationService) private readonly generation: GenerationService) {}
  @Get('summary') summary(@Req() req: AuthRequest) {
    return this.generation.engine.materials.summary(req.identity.user.id);
  }
  @Get('folders') folders(@Req() req: AuthRequest) {
    return this.generation.engine.materials.listFolders(req.identity.user.id);
  }
  @Post('folders') createFolder(@Req() req: AuthRequest, @Body() body: unknown) {
    const { name } = parse(
      z
        .object({
          name: z
            .string()
            .trim()
            .min(1)
            .max(MATERIAL_FOLDER_NAME_MAX)
            .refine((v) => !/\p{Cc}/u.test(v)),
        })
        .strict(),
      body,
    );
    return this.generation.engine.materials.createFolder(
      req.identity.user.id,
      req.identity.session.id,
      name,
    );
  }
  @Delete('folders/:id') deleteFolder(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.generation.engine.materials.deleteFolder(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
    );
  }
  @Get() list(@Req() req: AuthRequest, @Query() query: unknown) {
    const q = parse(
      z
        .object({
          page: z.coerce.number().int().min(1).max(10000).default(1),
          pageSize: z.coerce
            .number()
            .int()
            .refine((v): v is 20 | 40 | 60 => v === 20 || v === 40 || v === 60, {
              message: '每页条数仅支持 20、40 或 60',
            })
            .default(20),
          source: z.enum(['UPLOAD', 'AIGC', 'OTA_RENDER']).optional(),
          folder: z.union([z.uuid(), z.literal(UNFILED_MATERIALS)]).optional(),
          search: z.string().trim().max(MATERIAL_NAME_MAX).default(''),
          order: z.enum(['asc', 'desc']).default('desc'),
          sort: z.enum(['createdAt', 'size']).default('createdAt'),
          media: z.literal('image').optional(),
        })
        .strict(),
      query,
    );
    return this.generation.engine.materials.list(
      req.identity.user.id,
      q.page,
      q.source,
      q.search,
      q.order,
      q.sort,
      q.pageSize,
      q.folder,
      q.media === 'image',
    );
  }
  @Post()
  @UseGuards(ReferenceUploadGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: REFERENCE_MAX_BYTES, files: 1, fields: 2, fieldSize: 2048, parts: 4 },
    }),
  )
  upload(
    @Req() req: AuthRequest,
    @Body() body: unknown,
    @UploadedFile() file?: { buffer: Buffer; originalname?: string },
  ) {
    if (!file?.buffer) throw new BadRequestException('请选择图片');
    const { name, folderId } = parse(
      z.object({ name: z.string().max(1024).optional(), folderId: z.uuid().optional() }).strict(),
      body,
    );
    return this.generation.engine.materials.upload(
      req.identity.user.id,
      req.identity.session.id,
      file.buffer,
      { name, originalName: file.originalname, folderId },
    );
  }
  @Post('batch-delete') async batchDelete(@Req() req: AuthRequest, @Body() body: unknown) {
    const { ids } = parse(
      z
        .object({
          ids: z
            .array(z.uuid())
            .min(1)
            .max(100)
            .refine((a) => new Set(a).size === a.length),
        })
        .strict(),
      body,
    );
    const items: { id: string; success: boolean; message: string }[] = [];
    for (const id of ids) {
      try {
        const result = await this.generation.engine.materials.remove(
          req.identity.user.id,
          id,
          req.identity.session.id,
        );
        items.push({ id, success: true, message: result.message });
      } catch (e) {
        if (!(e instanceof Error && 'status' in e)) throw e;
        items.push({ id, success: false, message: e.message });
      }
    }
    return { items };
  }
  @Get(':id/download') download(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Query() query: unknown,
  ) {
    const q = parse(z.object({ thumbnail: z.enum(['1']).optional() }).strict(), query);
    return this.generation.engine.materials.download(
      req.identity.user.id,
      uuid(id),
      q.thumbnail === '1',
    );
  }
  @Get(':id') detail(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.generation.engine.materials.detail(req.identity.user.id, uuid(id));
  }
  @Patch('folder') moveToFolder(@Req() req: AuthRequest, @Body() body: unknown) {
    const { ids, folderId, expectedFolderIds } = parse(
      z
        .object({
          ids: z
            .array(z.uuid())
            .min(1)
            .max(100)
            .refine((v) => new Set(v).size === v.length),
          folderId: z.uuid().nullable(),
          expectedFolderIds: z.record(z.uuid(), z.uuid().nullable()).optional(),
        })
        .strict()
        .refine(
          ({ ids, expectedFolderIds }) =>
            !expectedFolderIds ||
            (Object.keys(expectedFolderIds).length === ids.length &&
              ids.every((id) => Object.hasOwn(expectedFolderIds, id))),
          { path: ['expectedFolderIds'], message: '必须提供每张待移动图片的原文件夹' },
        ),
      body,
    );
    return this.generation.engine.materials.moveToFolder(
      req.identity.user.id,
      req.identity.session.id,
      ids,
      folderId,
      expectedFolderIds,
    );
  }
  @Patch(':id') rename(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    const q = parse(
      z.object({ name: z.string().trim().min(1).max(MATERIAL_NAME_MAX) }).strict(),
      body,
    );
    return this.generation.engine.materials.rename(
      req.identity.user.id,
      req.identity.session.id,
      uuid(id),
      q.name,
    );
  }
  @Delete(':id') remove(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.generation.engine.materials.remove(
      req.identity.user.id,
      uuid(id),
      req.identity.session.id,
    );
  }
}

@Controller('admin/materials')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminMaterialsController {
  constructor(@Inject(MaterialsService) private readonly service: MaterialsService) {}
  @Get('settings') settings() {
    return this.service.settings();
  }
  @Post('settings') save(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.save(req, body);
  }
  @Get('usage') usage(@Query() query: unknown) {
    return this.service.usage(query);
  }
  @Post('users/:id/quota') quota(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.quota(req, uuid(id), body);
  }
}
