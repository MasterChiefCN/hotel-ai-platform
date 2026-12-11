import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import sharp from 'sharp';
import { z } from 'zod';
import {
  CUSTOMER_SUPPORT_DESCRIPTION_MAX_LENGTH,
  USAGE_GUIDE_URL_MAX_LENGTH,
  type CustomerSupportView,
  type UsageGuideView,
} from '../../../../../packages/contracts/src/customer-support';
import { paymentActor } from '../../../../../packages/payments/src/engine';
import { InfrastructureService } from '../../infrastructure.service';
import type { AuthRequest } from '../identity/security.service';
import { parse } from '../validation';

const settingsId = 'default';
const guideFields = { guideRevision: true, guideUrl: true, guideEnabled: true } as const;
const settingsFields = {
  revision: true,
  description: true,
  enabled: true,
  ...guideFields,
} as const;
const revisionSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,9})$/)
  .transform(Number)
  .pipe(z.number().int().max(2_147_483_647));
const settingsSchema = z
  .object({
    revision: revisionSchema.refine((revision) => revision < 2_147_483_647),
    description: z.string().trim().max(CUSTOMER_SUPPORT_DESCRIPTION_MAX_LENGTH).default(''),
  })
  .strict();
const visibilitySchema = z
  .object({ revision: z.number().int().min(1).max(2_147_483_646), enabled: z.boolean() })
  .strict();
const guideRevisionSchema = z.number().int().min(0).max(2_147_483_646);
const guideUrlSchema = z
  .string()
  .trim()
  .max(USAGE_GUIDE_URL_MAX_LENGTH)
  .pipe(
    z.union([
      z.literal(''),
      z.url({ protocol: /^https$/ }).pipe(
        z.string().refine((value) => {
          const link = new URL(value);
          return Boolean(link.hostname) && !link.username && !link.password;
        }),
      ),
    ]),
  );
const guideSchema = z.union([
  z.object({ guideRevision: guideRevisionSchema, guideUrl: guideUrlSchema }).strict(),
  z.object({ guideRevision: guideRevisionSchema, guideEnabled: z.boolean() }).strict(),
]);

async function prepareQr(bytes: Buffer) {
  try {
    const image = sharp(bytes, { limitInputPixels: 16_777_216, failOn: 'warning', animated: true });
    const { format, pages } = await image.metadata();
    if (!['png', 'jpeg', 'webp'].includes(format ?? '') || (pages ?? 1) !== 1) throw new Error();
    return await image
      .rotate()
      .resize(512, 512, { fit: 'inside', withoutEnlargement: true, kernel: 'nearest' })
      .flatten({ background: '#fff' })
      .toColourspace('srgb')
      .png()
      .toBuffer();
  } catch {
    throw new BadRequestException('请上传有效的静态 PNG、JPG 或 WebP 图片');
  }
}

@Injectable()
export class CustomerSupportService {
  constructor(@Inject(InfrastructureService) private readonly infra: InfrastructureService) {}

  async settings(admin = false): Promise<CustomerSupportView> {
    const settings = await this.infra.database.customerSupportSettings.findUniqueOrThrow({
      where: { id: settingsId },
      select: settingsFields,
    });
    if (admin) return settings;
    return {
      ...settings,
      ...(settings.enabled ? {} : { revision: 0, description: '' }),
      guideUrl: settings.guideEnabled ? settings.guideUrl : '',
    };
  }

  saveGuide(actor: AuthRequest['identity'], input: unknown): Promise<UsageGuideView> {
    const { guideRevision, ...data } = parse(guideSchema, input);
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, actor, true);
      const [changed] = await tx.customerSupportSettings.updateManyAndReturn({
        where: { id: settingsId, guideRevision },
        data: { guideRevision: { increment: 1 }, ...data },
        select: guideFields,
      });
      if (!changed) throw new ConflictException('教程设置已更新，请刷新后重试');
      const visibility = 'guideEnabled' in data;
      await tx.auditLog.create({
        data: {
          actorId: actor.user.id,
          action: visibility
            ? 'platform.usage-guide.visibility-updated'
            : 'platform.usage-guide.updated',
          targetType: 'CustomerSupportSettings',
          targetId: settingsId,
          detail: visibility
            ? { revision: changed.guideRevision, enabled: changed.guideEnabled }
            : { revision: changed.guideRevision, configured: Boolean(changed.guideUrl) },
        },
      });
      return changed;
    });
  }

  async save(actor: AuthRequest['identity'], input: unknown, file?: Buffer) {
    const { revision, description } = parse(settingsSchema, input);
    if (!revision && !file) throw new BadRequestException('请先选择客服二维码');
    const qrPng = file ? await prepareQr(file) : undefined;
    return this.update(actor, revision, { description, ...(qrPng && { qrPng }) });
  }

  saveVisibility(actor: AuthRequest['identity'], input: unknown) {
    const { revision, enabled } = parse(visibilitySchema, input);
    return this.update(actor, revision, { enabled });
  }

  private update(
    actor: AuthRequest['identity'],
    revision: number,
    data: { description: string; qrPng?: Uint8Array<ArrayBuffer> } | { enabled: boolean },
  ): Promise<CustomerSupportView> {
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, actor, true);
      const [changed] = await tx.customerSupportSettings.updateManyAndReturn({
        where: { id: settingsId, revision },
        data: { revision: { increment: 1 }, ...data },
        select: settingsFields,
      });
      if (!changed) throw new ConflictException('客服设置已更新，请刷新后重试');
      const visibilityChanged = 'enabled' in data;
      await tx.auditLog.create({
        data: {
          actorId: actor.user.id,
          action: visibilityChanged
            ? 'platform.customer-support.visibility-updated'
            : 'platform.customer-support.updated',
          targetType: 'CustomerSupportSettings',
          targetId: settingsId,
          detail: visibilityChanged
            ? { revision: changed.revision, enabled: data.enabled }
            : { revision: changed.revision, replacedImage: Boolean(data.qrPng) },
        },
      });
      return changed;
    });
  }

  async qr(version: string, admin = false) {
    const revision = parse(revisionSchema, version);
    const row = await this.infra.database.customerSupportSettings.findUnique({
      where: { id: settingsId, revision, ...(admin ? {} : { enabled: true }) },
      select: { qrPng: true },
    });
    if (!row?.qrPng) throw new NotFoundException('客服二维码暂不可用');
    return new StreamableFile(row.qrPng, { type: 'image/png', disposition: 'inline' });
  }
}
