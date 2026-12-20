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
  SUPPLIER_MINIMUM_PATTERN,
  SUPPLIER_PAGE_SIZE,
  SUPPLIER_PHONE_PATTERN,
  SUPPLIER_PRICE_PATTERN,
  findSupplyCategory,
  SUPPLY_CATEGORIES,
  SUPPLIER_UPLOAD_MAX_IMAGES,
  type AdminSupplierDetail,
  type AdminSupplierListItem,
  type PublicSupplyProduct,
  type SupplyCategoryCard,
  type SupplyCategoryDetail,
  type SupplierDetail,
  type SupplierPage,
  type SupplierSave,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import { paymentActor } from '../../../../../packages/payments/src/engine';
import { InfrastructureService } from '../../infrastructure.service';
import type { AuthRequest } from '../identity/security.service';
import { parse, uuidSchema } from '../validation';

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
const categoryKey = z.string().refine((value) => findSupplyCategory(value), '请选择有效的品类');
const imageReference = z.union([
  uuidSchema,
  z
    .number()
    .int()
    .min(0)
    .max(SUPPLIER_UPLOAD_MAX_IMAGES - 1),
]);

export const supplierProductMetadataSchema = z
  .object({
    category: categoryKey.nullish(),
    series: z.string().trim().max(120).optional(),
    name: text(120),
    spec: text(160),
    supplyPrice: price,
    supplyUnit: text(24),
    retailPrice: price,
    retailUnit: text(24),
    minimum,
    minimumUnit: text(24),
  })
  .strict();

const productSchema = supplierProductMetadataSchema
  .extend({
    id: uuidSchema.optional(),
    images: z
      .array(imageReference)
      .min(1, '每款产品至少需要一张图')
      .max(SUPPLIER_MAX_IMAGES)
      .refine((items) => new Set(items).size === items.length, '产品图片不能重复'),
  })
  .strict();

export const supplierCompanySchema = z
  .object({
    name: text(120),
    contactName: text(60),
    contactPhone: text(40)
      .regex(SUPPLIER_PHONE_PATTERN, '请输入有效的联系电话')
      .refine((value) => value.replace(/\D/g, '').length >= 6, '请输入有效的联系电话'),
    categories: tags(1),
    terms: tags(0),
    partners: z.string().trim().max(1000),
    notes: z.string().trim().max(2000),
  })
  .strict();

const saveSchema = supplierCompanySchema
  .extend({
    id: uuidSchema.optional(),
    revision: z.union([z.literal(0), revision]),
    published: z.boolean().optional(),
    categoryCovers: z.array(z.object({ category: categoryKey, image: imageReference })).optional(),
    products: z.array(productSchema).min(1),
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
  category: true,
  series: true,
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
const publicProductFields = {
  id: true,
  supplierId: true,
  name: true,
  retailUnit: true,
  images: { where: { position: 0 }, select: { id: true } },
} as const satisfies Prisma.HotelSupplyProductSelect;

function publicProductView({
  images,
  id,
  supplierId,
  name,
  retailUnit,
}: Prisma.HotelSupplyProductGetPayload<{
  select: typeof publicProductFields;
}>): PublicSupplyProduct {
  return { id, supplierId, name, retailUnit, coverImageId: images[0]?.id ?? null };
}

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
    select: { ...productFields, position: true, images: { select: { id: true, position: true } } },
  });
  const productsById = new Map(existing.map((product) => [product.id, product]));
  const keptProducts = new Set(products.map(({ id }) => id));
  const removed = existing.filter(({ id }) => !keptProducts.has(id)).map(({ id }) => id);
  if (removed.length) await tx.hotelSupplyProduct.deleteMany({ where: { id: { in: removed } } });

  for (const [position, { id, images, ...data }] of products.entries()) {
    const current = id ? productsById.get(id) : undefined;
    if (id && !current) throw new BadRequestException('产品不属于当前供应商');
    const retained = images.filter((image): image is string => typeof image === 'string');
    if (retained.some((image) => !current?.images.some(({ id }) => id === image)))
      throw new BadRequestException('图片不属于当前产品');

    const product =
      current ??
      (await tx.hotelSupplyProduct.create({
        data: { supplierId, ...data, position },
        select: { id: true },
      }));
    if (
      current &&
      (current.position !== position ||
        Object.entries(data).some(([key, value]) => {
          const previous = current[key as keyof typeof data];
          if (value === undefined) return false;
          return previous !== null && typeof previous === 'object'
            ? !previous.equals(value as string)
            : previous !== value;
        }))
    ) {
      await tx.hotelSupplyProduct.update({
        where: { id: current.id },
        data: { ...data, position },
        select: { id: true },
      });
    }
    if (current && current.images.some(({ id }) => !retained.includes(id))) {
      await tx.hotelSupplyImage.deleteMany({
        where: { productId: product.id, id: { notIn: retained } },
      });
    }
    for (const [imagePosition, image] of images.entries()) {
      if (typeof image === 'string') {
        if (current?.images.some(({ id, position }) => id === image && position === imagePosition))
          continue;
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

async function syncCategoryListings(
  tx: Prisma.TransactionClient,
  supplierId: string,
  published: boolean,
) {
  const categories = published
    ? await tx.hotelSupplyProduct.groupBy({
        by: ['category'],
        where: { supplierId, category: { not: null } },
      })
    : [];
  const keys = categories.flatMap(({ category }) => (category ? [category] : [])).sort();
  await tx.hotelSupplyCategoryListing.deleteMany({
    where: { supplierId, category: { notIn: keys } },
  });
  if (!keys.length) return;
  await tx.hotelSupplyCategoryListing.createMany({
    data: keys.map((category) => ({ category, supplierId })),
    skipDuplicates: true,
  });
  const owned = await tx.hotelSupplyCategoryListing.findMany({
    where: { supplierId },
    select: { category: true },
  });
  const ownedKeys = new Set(owned.map(({ category }) => category));
  const conflicts = keys.filter((key) => !ownedKeys.has(key));
  if (conflicts.length)
    throw new ConflictException(
      `以下品类已有上架供应商：${conflicts.map((key) => findSupplyCategory(key)?.name ?? key).join('、')}`,
    );
}

async function saveCategoryCovers(
  tx: Prisma.TransactionClient,
  supplierId: string,
  covers: NonNullable<SupplierSave['categoryCovers']>,
  photos: Buffer[],
) {
  const categories = covers.map(({ category }) => category);
  if (new Set(categories).size !== covers.length)
    throw new BadRequestException('每个品类只能上传一张封面');
  await tx.hotelSupplyCategoryCover.deleteMany({
    where: { supplierId, category: { notIn: categories } },
  });
  for (const { category, image } of covers) {
    const where = { supplierId_category: { supplierId, category } };
    if (typeof image === 'string') {
      const cover = await tx.hotelSupplyCategoryCover.findUnique({ where, select: { id: true } });
      if (cover?.id !== image) throw new BadRequestException('封面不属于当前供应商和品类');
    } else {
      // 更换封面时换用图片标识，避免同一个地址在浏览器里显示旧图。
      await tx.hotelSupplyCategoryCover.deleteMany({ where: { supplierId, category } });
      await tx.hotelSupplyCategoryCover.create({
        data: { supplierId, category, webp: Uint8Array.from(photos[image]!) },
      });
    }
  }
}

@Injectable()
export class HotelSuppliersService {
  constructor(@Inject(InfrastructureService) private readonly infra: InfrastructureService) {}

  async listCategories(query: unknown): Promise<SupplyCategoryCard[]> {
    const { q } = parse(listSchema, query);
    const listings = await this.infra.database.hotelSupplyCategoryListing.findMany({
      where: { supplier: { published: true } },
      select: {
        category: true,
        supplier: {
          select: {
            id: true,
            name: true,
            categoryCovers: { select: { category: true, id: true } },
          },
        },
      },
    });
    const suppliersByCategory = new Map(
      listings.map(({ category, supplier }) => [category, supplier]),
    );
    const term = q.toLowerCase();
    const cards = await Promise.all(
      SUPPLY_CATEGORIES.map(async ({ key, name, group }) => {
        const supplier = suppliersByCategory.get(key);
        if (!supplier) return null;
        const searchProducts =
          term && ![name, group, supplier.name].some((text) => text.toLowerCase().includes(term));
        const product = await this.infra.database.hotelSupplyProduct.findFirst({
          where: {
            supplierId: supplier.id,
            supplier: { published: true, listings: { some: { category: key } } },
            category: key,
            ...(searchProducts && {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { series: { contains: q, mode: 'insensitive' } },
              ],
            }),
          },
          select: { id: true },
        });
        if (!product) return null;
        const coverImageId =
          supplier.categoryCovers.find(({ category }) => category === key)?.id ?? null;
        return { key, supplierName: supplier.name, coverImageId };
      }),
    );
    return cards.filter((card) => card !== null);
  }

  async categoryDetail(key: string, includePrices = false): Promise<SupplyCategoryDetail> {
    const listing = await this.infra.database.hotelSupplyCategoryListing.findUnique({
      where: { category: key, supplier: { published: true } },
      select: {
        supplier: {
          select: {
            id: true,
            name: true,
            products: {
              where: { category: key },
              orderBy: positionOrder,
              select: {
                ...publicProductFields,
                series: true,
                retailPrice: includePrices,
              },
            },
          },
        },
      },
    });
    if (!listing?.supplier.products.length) throw new NotFoundException('该品类暂无上架商品');
    const { id, name, products } = listing.supplier;
    return {
      supplierId: id,
      supplierName: name,
      products: products.map((product) => ({
        ...publicProductView(product),
        series: product.series,
        ...(includePrices && {
          retailPrice: product.retailPrice.toFixed(2),
        }),
      })),
    };
  }

  async listProducts(query: unknown): Promise<SupplierPage<PublicSupplyProduct>> {
    const { page, q } = parse(listSchema, query);
    const where: Prisma.HotelSupplyProductWhereInput = {
      supplier: { published: true },
      ...(q && { name: { contains: q, mode: 'insensitive' } }),
    };
    const [items, total] = await this.infra.database.$transaction([
      this.infra.database.hotelSupplyProduct.findMany({
        where,
        select: publicProductFields,
        orderBy: [{ supplier: { updatedAt: 'desc' } }, positionOrder, { id: 'asc' }],
        skip: (page - 1) * SUPPLIER_PAGE_SIZE,
        take: SUPPLIER_PAGE_SIZE,
      }),
      this.infra.database.hotelSupplyProduct.count({ where }),
    ]);
    return {
      total,
      items: items.map(publicProductView),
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

  async detail(
    id: string,
    {
      category,
      productId,
      contactOnly,
    }: { category?: string; productId?: string; contactOnly: boolean },
  ): Promise<SupplierDetail> {
    const row = await this.infra.database.hotelSupplier.findUnique({
      where: {
        id,
        published: true,
        ...(category && { listings: { some: { category } } }),
      },
      select: {
        ...supplierFields,
        products: {
          where: { category, id: productId },
          take: !productId && contactOnly ? 0 : undefined,
          orderBy: positionOrder,
          select: productFields,
        },
      },
    });
    if (!row) throw new NotFoundException('供应商不存在或已下架');
    if (productId && !row.products.length) throw new NotFoundException('商品不存在或已下架');
    return { ...row, products: row.products.map(productView) };
  }

  async adminDetail(id: string): Promise<AdminSupplierDetail> {
    const row = await this.infra.database.hotelSupplier.findUnique({
      where: { id },
      select: {
        ...supplierFields,
        revision: true,
        published: true,
        categoryCovers: { select: { id: true, category: true } },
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

  async categoryCover(id: string, admin = false) {
    const cover = await this.infra.database.hotelSupplyCategoryCover.findUnique({
      where: { id, ...(!admin && { supplier: { published: true } }) },
      select: { category: true, supplierId: true, webp: true },
    });
    if (
      !cover ||
      (!admin &&
        !(await this.infra.database.hotelSupplyCategoryListing.findUnique({
          where: { category: cover.category, supplierId: cover.supplierId },
          select: { category: true },
        })))
    )
      throw new NotFoundException('品类封面不存在或已下架');
    return cover.webp;
  }

  async save(actor: AuthRequest['identity'], metadata: unknown, files: { buffer: Buffer }[]) {
    const { id, revision, products, categoryCovers, ...fields } = decodeSave(metadata);
    const images = [
      ...products.flatMap(({ images }) => images),
      ...(categoryCovers ?? []).map(({ image }) => image),
    ];
    const indices = images.filter((image): image is number => typeof image === 'number');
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
        if (categoryCovers) await saveCategoryCovers(tx, supplier.id, categoryCovers, photos);
        await syncCategoryListings(tx, supplier.id, supplier.published);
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
      { timeout: 30000 },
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
      await syncCategoryListings(tx, supplier.id, supplier.published);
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
