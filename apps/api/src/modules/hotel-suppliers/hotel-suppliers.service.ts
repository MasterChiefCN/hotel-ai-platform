import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import sharp from 'sharp';
import { z } from 'zod';
import {
  SUPPLIER_MAX_IMAGES,
  SUPPLIER_MAX_PRODUCTS,
  SUPPLIER_MINIMUM_PATTERN,
  SUPPLIER_PAGE_SIZE,
  SUPPLIER_PHONE_PATTERN,
  SUPPLIER_PRICE_PATTERN,
  type AdminSupplierDetail,
  type AdminSupplierListItem,
  type PublicSupplyProduct,
  type SupplierDetail,
  type SupplierPage,
  type SupplierSave,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import { paymentActor } from '../../../../../packages/payments/src/engine';
import { InfrastructureService } from '../../infrastructure.service';
import type { AuthRequest } from '../identity/security.service';
import { parse, uuidSchema } from '../validation';

const MAX_PHOTOS = SUPPLIER_MAX_PRODUCTS * SUPPLIER_MAX_IMAGES;
const text = (limit: number) => z.string().trim().min(1, '请填写内容').max(limit);
const tags = (minimum: number) =>
  z
    .array(text(80))
    .min(minimum)
    .max(20)
    .transform((items) => [...new Set(items)]);
const price = z.string().trim().regex(SUPPLIER_PRICE_PATTERN, '请输入最多两位小数的价格');
const minimum = z
  .string()
  .trim()
  .regex(SUPPLIER_MINIMUM_PATTERN, '请输入最多三位小数的起订量')
  .refine((value) => /[1-9]/.test(value), '起订量必须大于 0');
const revision = z.number().int().min(1).max(2147483646);

const productSchema = z
  .object({
    id: uuidSchema.optional(),
    name: text(120),
    spec: text(160),
    supplyPrice: price,
    supplyUnit: text(24),
    retailPrice: price,
    retailUnit: text(24),
    minimum,
    minimumUnit: text(24),
    images: z
      .array(
        z.union([
          uuidSchema,
          z
            .number()
            .int()
            .min(0)
            .max(MAX_PHOTOS - 1),
        ]),
      )
      .min(1, '每款产品至少需要一张图')
      .max(SUPPLIER_MAX_IMAGES)
      .refine((items) => new Set(items).size === items.length, '产品图片不能重复'),
  })
  .strict();

const saveSchema = z
  .object({
    id: uuidSchema.optional(),
    revision: z.union([z.literal(0), revision]),
    published: z.boolean().optional(),
    name: text(120),
    contactName: text(60),
    contactPhone: text(40)
      .regex(SUPPLIER_PHONE_PATTERN, '请输入有效的联系电话')
      .refine((value) => value.replace(/\D/g, '').length >= 6, '请输入有效的联系电话'),
    categories: tags(1),
    terms: tags(0),
    partners: z.string().trim().max(1000),
    notes: z.string().trim().max(2000),
    products: z.array(productSchema).min(1).max(SUPPLIER_MAX_PRODUCTS),
  })
  .strict();

const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  q: z.string().trim().max(120).default(''),
  status: z.enum(['published', 'hidden']).optional(),
});
const visibilitySchema = z.object({ revision, published: z.boolean() }).strict();

const productFields = {
  id: true,
  name: true,
  spec: true,
  supplyPrice: true,
  supplyUnit: true,
  retailPrice: true,
  retailUnit: true,
  minimum: true,
  minimumUnit: true,
  images: { select: { id: true }, orderBy: { position: 'asc' } },
} as const satisfies Prisma.HotelSupplyProductSelect;

const supplierFields = {
  id: true,
  name: true,
  categories: true,
  terms: true,
  partners: true,
  notes: true,
  contactName: true,
  contactPhone: true,
} as const;

const positionOrder = { position: 'asc' } as const;

function productView(
  product: Prisma.HotelSupplyProductGetPayload<{ select: typeof productFields }>,
) {
  const { images, supplyPrice, retailPrice, minimum, ...fields } = product;
  return {
    ...fields,
    supplyPrice: supplyPrice.toFixed(2),
    retailPrice: retailPrice.toFixed(2),
    minimum: minimum.toString(),
    imageIds: images.map(({ id }) => id),
  };
}

function decodeSave(metadata: unknown): SupplierSave {
  let value: unknown;
  try {
    if (typeof metadata !== 'string') throw new Error();
    value = JSON.parse(metadata);
  } catch {
    throw new BadRequestException('供应商资料格式有误');
  }
  const data = parse(saveSchema, value);
  if (Boolean(data.id) !== (data.revision !== 0))
    throw new BadRequestException('供应商标识与修订号不匹配');
  const products = data.products.flatMap(({ id }) => (id ? [id] : []));
  if (new Set(products).size !== products.length) throw new BadRequestException('产品不能重复');
  return data;
}

async function preparePhoto(bytes: Buffer) {
  try {
    const photo = sharp(bytes, {
      failOn: 'warning',
      limitInputPixels: 24_000_000,
      animated: true,
    });
    const { pages, format } = await photo.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format ?? '') || (pages ?? 1) !== 1) throw new Error();
    const webp = await photo
      .rotate()
      .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    if (!webp.length || webp.length > 1024 * 1024) throw new Error();
    return webp;
  } catch {
    throw new BadRequestException('产品图须为可处理的静态 JPG、PNG 或 WebP，请换用较小的图片');
  }
}

async function saveProducts(
  tx: Prisma.TransactionClient,
  supplierId: string,
  products: SupplierSave['products'],
  photos: Awaited<ReturnType<typeof preparePhoto>>[],
) {
  const existing = await tx.hotelSupplyProduct.findMany({
    where: { supplierId },
    select: { id: true, images: { select: { id: true } } },
  });
  const productsById = new Map(existing.map((product) => [product.id, product]));
  const keptProducts = products.flatMap(({ id }) => (id ? [id] : []));
  await tx.hotelSupplyProduct.deleteMany({ where: { supplierId, id: { notIn: keptProducts } } });

  for (const [position, { id, images, ...data }] of products.entries()) {
    const current = id ? productsById.get(id) : undefined;
    if (id && !current) throw new BadRequestException('产品不属于当前供应商');
    const retained = images.filter((image): image is string => typeof image === 'string');
    if (retained.some((image) => !current?.images.some(({ id }) => id === image)))
      throw new BadRequestException('图片不属于当前产品');

    const product = current
      ? await tx.hotelSupplyProduct.update({
          where: { id: current.id },
          data: { ...data, position },
          select: { id: true },
        })
      : await tx.hotelSupplyProduct.create({
          data: { supplierId, ...data, position },
          select: { id: true },
        });

    if (current) {
      await tx.hotelSupplyImage.deleteMany({
        where: { productId: product.id, id: { notIn: retained } },
      });
    }
    for (const [imagePosition, image] of images.entries()) {
      if (typeof image === 'string') {
        await tx.hotelSupplyImage.update({
          where: { id: image },
          data: { position: imagePosition },
          select: { id: true },
        });
      } else {
        await tx.hotelSupplyImage.create({
          data: { productId: product.id, position: imagePosition, webp: photos[image]! },
          select: { id: true },
        });
      }
    }
  }
}

@Injectable()
export class HotelSuppliersService {
  constructor(@Inject(InfrastructureService) private readonly infra: InfrastructureService) {}

  async listProducts(query: unknown): Promise<SupplierPage<PublicSupplyProduct>> {
    const { page, q } = parse(listSchema, query);
    const where: Prisma.HotelSupplyProductWhereInput = {
      supplier: { published: true },
      ...(q && { name: { contains: q, mode: 'insensitive' } }),
    };
    const [items, total] = await this.infra.database.$transaction([
      this.infra.database.hotelSupplyProduct.findMany({
        where,
        select: {
          id: true,
          supplierId: true,
          name: true,
          retailPrice: true,
          retailUnit: true,
          images: { where: { position: 0 }, select: { id: true } },
        },
        orderBy: [{ supplier: { updatedAt: 'desc' } }, positionOrder, { id: 'asc' }],
        skip: (page - 1) * SUPPLIER_PAGE_SIZE,
        take: SUPPLIER_PAGE_SIZE,
      }),
      this.infra.database.hotelSupplyProduct.count({ where }),
    ]);
    return {
      total,
      items: items.map(({ images, retailPrice, ...item }) => ({
        ...item,
        retailPrice: retailPrice.toFixed(2),
        coverImageId: images[0]?.id ?? null,
      })),
    };
  }

  async adminList(query: unknown): Promise<SupplierPage<AdminSupplierListItem>> {
    const { page, q, status } = parse(listSchema, query);
    const where: Prisma.HotelSupplierWhereInput = {
      ...(status && { published: status === 'published' }),
      ...(q && {
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { categories: { has: q } },
          { products: { some: { name: { contains: q, mode: 'insensitive' } } } },
        ],
      }),
    };
    const [items, total] = await this.infra.database.$transaction([
      this.infra.database.hotelSupplier.findMany({
        where,
        select: {
          id: true,
          name: true,
          categories: true,
          published: true,
          revision: true,
          _count: { select: { products: true } },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * SUPPLIER_PAGE_SIZE,
        take: SUPPLIER_PAGE_SIZE,
      }),
      this.infra.database.hotelSupplier.count({ where }),
    ]);
    return {
      total,
      items: items.map(({ _count, ...item }) => ({ ...item, productCount: _count.products })),
    };
  }

  async detail(id: string): Promise<SupplierDetail> {
    const row = await this.infra.database.hotelSupplier.findUnique({
      where: { id, published: true },
      select: {
        ...supplierFields,
        products: { orderBy: positionOrder, select: productFields },
      },
    });
    if (!row) throw new NotFoundException('供应商不存在或已下架');
    return { ...row, products: row.products.map(productView) };
  }

  async adminDetail(id: string): Promise<AdminSupplierDetail> {
    const row = await this.infra.database.hotelSupplier.findUnique({
      where: { id },
      select: {
        ...supplierFields,
        revision: true,
        published: true,
        products: { orderBy: positionOrder, select: productFields },
      },
    });
    if (!row) throw new NotFoundException('供应商不存在');
    return { ...row, products: row.products.map(productView) };
  }

  async image(id: string, access: 'cover' | 'detail' | 'admin') {
    const photo = await this.infra.database.hotelSupplyImage.findUnique({
      where: {
        id,
        ...(access === 'cover' && { position: 0 }),
        ...(access !== 'admin' && { product: { supplier: { published: true } } }),
      },
      select: { webp: true },
    });
    if (!photo) throw new NotFoundException('产品图片不存在或已下架');
    return photo.webp;
  }

  async save(actor: AuthRequest['identity'], metadata: unknown, files: { buffer: Buffer }[]) {
    const { id, revision, products, ...fields } = decodeSave(metadata);
    const indices = products
      .flatMap(({ images }) => images)
      .filter((image): image is number => typeof image === 'number');
    if (
      indices.length !== files.length ||
      new Set(indices).size !== files.length ||
      indices.some((index) => index >= files.length)
    )
      throw new BadRequestException('上传的图片与产品资料不匹配');

    const photos: Awaited<ReturnType<typeof preparePhoto>>[] = [];
    for (const { buffer } of files) photos.push(await preparePhoto(buffer));

    return this.infra.database.$transaction(
      async (tx) => {
        await paymentActor(tx, actor, true);
        const select = { id: true, revision: true, published: true } as const;
        const [supplier] = id
          ? await tx.hotelSupplier.updateManyAndReturn({
              where: { id, revision },
              data: { ...fields, revision: { increment: 1 } },
              select,
            })
          : [await tx.hotelSupplier.create({ data: fields, select })];
        if (!supplier) throw new ConflictException('供应商资料已更新，请刷新后重试');

        await saveProducts(tx, supplier.id, products, photos);
        await tx.auditLog.create({
          data: {
            actorId: actor.user.id,
            action: id ? 'suppliers.updated' : 'suppliers.created',
            targetType: 'HotelSupplier',
            targetId: supplier.id,
            detail: {
              revision: supplier.revision,
              productCount: products.length,
              published: supplier.published,
            },
          },
        });
        return supplier;
      },
      { timeout: 15000 },
    );
  }

  async visibility(actor: AuthRequest['identity'], id: string, input: unknown) {
    const { revision, published } = parse(visibilitySchema, input);
    return this.infra.database.$transaction(async (tx) => {
      await paymentActor(tx, actor, true);
      const [supplier] = await tx.hotelSupplier.updateManyAndReturn({
        where: { id, revision },
        data: { published, revision: { increment: 1 } },
        select: { id: true, revision: true, published: true },
      });
      if (!supplier) throw new ConflictException('供应商资料已更新，请刷新后重试');
      await tx.auditLog.create({
        data: {
          actorId: actor.user.id,
          action: published ? 'suppliers.published' : 'suppliers.unpublished',
          targetType: 'HotelSupplier',
          targetId: id,
          detail: { revision: supplier.revision },
        },
      });
      return supplier;
    });
  }
}
