import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { HomeCase } from '@prisma/client';
import sharp from 'sharp';
import { z } from 'zod';
import {
  HOME_CASE_IMAGE_MAX_BYTES,
  type AdminHomeCaseView,
  type HomeCaseView,
} from '../../../../../packages/contracts/src/home-cases';
import { paymentActor } from '../../../../../packages/payments/src/engine';
import { InfrastructureService } from '../../infrastructure.service';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { parse, uuid } from '../validation';

const caseFields = {
  id: true,
  title: true,
  description: true,
  sortOrder: true,
  revision: true,
  presetImage: true,
} as const;
type CaseMetadata = Pick<HomeCase, keyof typeof caseFields>;

function caseView(row: CaseMetadata): HomeCaseView {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    imageUrl:
      row.presetImage ?? '/api/v1/public/home-cases/' + row.id + '/image?revision=' + row.revision,
  };
}

function adminView(row: CaseMetadata, webOrigin: string): AdminHomeCaseView {
  const view = caseView(row);
  return {
    ...view,
    imageUrl: row.presetImage ? new URL(row.presetImage, webOrigin).href : view.imageUrl,
    sortOrder: row.sortOrder,
    revision: row.revision,
  };
}

const caseRevision = z.coerce.number().int().min(1).max(2_147_483_646);
const caseForm = z
  .object({
    id: z.uuid().optional(),
    revision: caseRevision.optional(),
    title: z.string().trim().min(1).max(60),
    description: z.string().trim().max(240).default(''),
    sortOrder: z.coerce.number().int().min(0).max(9999),
  })
  .strict()
  .refine((value) => Boolean(value.id) === Boolean(value.revision), '编辑案例时需要提供版本');

async function prepareImage(bytes: Buffer) {
  try {
    const image = sharp(bytes, { limitInputPixels: 16_777_216, failOn: 'warning', animated: true });
    const { format, pages } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format ?? '') || (pages ?? 1) !== 1) throw new Error();
    return await image
      .rotate()
      .resize(900, 1280, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer();
  } catch {
    throw new BadRequestException('请上传有效的静态 JPG、PNG 或 WebP 图片');
  }
}

@Controller()
export class HomeCasesController {
  constructor(@Inject(InfrastructureService) private readonly infra: InfrastructureService) {}

  private orderedCases() {
    return this.infra.database.homeCase.findMany({
      select: caseFields,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
  }

  @Get('public/home-cases')
  @Header('Cache-Control', 'no-store')
  async publicList() {
    return (await this.orderedCases()).map(caseView);
  }

  @Get('public/home-cases/:id/image')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async publicImage(@Param('id') id: string) {
    const row = await this.infra.database.homeCase.findUnique({
      where: { id: uuid(id) },
      select: { image: true },
    });
    if (!row?.image) throw new NotFoundException('案例图片不存在');
    return new StreamableFile(Buffer.from(row.image), { type: 'image/webp' });
  }

  @Get('admin/home-cases')
  @UseGuards(SessionGuard, PlatformGuard)
  async adminList() {
    return (await this.orderedCases()).map((row) => adminView(row, this.infra.env.WEB_ORIGIN));
  }

  @Post('admin/home-cases')
  @UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: HOME_CASE_IMAGE_MAX_BYTES,
        fieldSize: 2048,
        files: 1,
        fields: 5,
        parts: 7,
      },
    }),
  )
  async save(
    @Req() req: AuthRequest,
    @Body() input: unknown,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    const { id, revision, ...fields } = parse(caseForm, input);
    const image = file ? await prepareImage(file.buffer) : undefined;
    if (!id && !image) throw new BadRequestException('请选择案例图片');
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, req.identity, true);
      const imageFields = image ? { image: Uint8Array.from(image), presetImage: null } : {};
      const row = id
        ? (
            await tx.homeCase.updateManyAndReturn({
              where: { id, revision },
              data: { ...fields, ...imageFields, revision: { increment: 1 } },
              select: caseFields,
            })
          )[0]
        : await tx.homeCase.create({ data: { ...fields, ...imageFields }, select: caseFields });
      if (!row) throw new ConflictException('案例已更新，请刷新后重试');
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: id ? 'home-case.update' : 'home-case.create',
          targetType: 'HomeCase',
          targetId: row.id,
          detail: { revision: row.revision, title: row.title },
        },
      });
      return adminView(row, this.infra.env.WEB_ORIGIN);
    });
  }

  @Delete('admin/home-cases/:id')
  @UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
  async delete(
    @Req() req: AuthRequest,
    @Param('id') rawId: string,
    @Query('revision') rawRevision: string,
  ) {
    const id = uuid(rawId);
    const revision = parse(caseRevision, rawRevision);
    await this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, req.identity, true);
      const result = await tx.homeCase.deleteMany({ where: { id, revision } });
      if (!result.count) throw new ConflictException('案例已更新，请刷新后重试');
      await tx.auditLog.create({
        data: {
          actorId: req.identity.user.id,
          action: 'home-case.delete',
          targetType: 'HomeCase',
          targetId: id,
          detail: { revision },
        },
      });
    });
    return { message: '案例已删除' };
  }
}
