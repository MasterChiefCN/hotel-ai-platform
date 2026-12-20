import {
  Body,
  BadRequestException,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFiles,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import {
  SUPPLIER_IMAGE_MAX_BYTES,
  SUPPLIER_UPLOAD_MAX_IMAGES,
  SUPPLIER_WORKBOOK_MAX_BYTES,
  findSupplyCategory,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { uuid } from '../validation';
import { HotelSuppliersService } from './hotel-suppliers.service';
import { readSupplierWorkbook, supplierWorkbookTemplate } from './supplier-workbook';

@Controller('public/hotel-suppliers')
export class PublicHotelSuppliersController {
  constructor(@Inject(HotelSuppliersService) private readonly suppliers: HotelSuppliersService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Query() query: unknown) {
    return this.suppliers.listProducts(query);
  }

  @Get('categories')
  @Header('Cache-Control', 'no-store')
  categories(@Query() query: unknown) {
    return this.suppliers.listCategories(query);
  }

  @Get('categories/:key')
  @Header('Cache-Control', 'no-store')
  category(@Param('key') key: string) {
    return this.suppliers.categoryDetail(key);
  }

  @Get('category-covers/:id')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async categoryCover(@Param('id') id: string) {
    const bytes = await this.suppliers.categoryCover(uuid(id));
    return new StreamableFile(bytes, { type: 'image/webp', disposition: 'inline' });
  }

  @Get('images/:id')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async image(@Param('id') id: string) {
    const bytes = await this.suppliers.image(uuid(id), 'cover');
    return new StreamableFile(bytes, { type: 'image/webp', disposition: 'inline' });
  }
}

@Controller('hotel-suppliers')
@UseGuards(SessionGuard)
export class HotelSuppliersController {
  constructor(@Inject(HotelSuppliersService) private readonly suppliers: HotelSuppliersService) {}

  @Get('categories/:key')
  @Header('Cache-Control', 'private, no-store')
  category(@Param('key') key: string) {
    return this.suppliers.categoryDetail(key, true);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  detail(
    @Param('id') id: string,
    @Query('category') category?: string,
    @Query('product') product?: string,
    @Query('view') view?: string,
  ) {
    if (category !== undefined && !findSupplyCategory(category))
      throw new BadRequestException('品类无效');
    return this.suppliers.detail(uuid(id), {
      category,
      productId: product === undefined ? undefined : uuid(product),
      contactOnly: view === 'contact',
    });
  }

  @Get('images/:id')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async image(@Param('id') id: string) {
    const bytes = await this.suppliers.image(uuid(id), 'detail');
    return new StreamableFile(bytes, { type: 'image/webp', disposition: 'inline' });
  }
}

@Controller('admin/hotel-suppliers')
@UseGuards(CsrfGuard, SessionGuard, PlatformGuard)
export class AdminHotelSuppliersController {
  constructor(@Inject(HotelSuppliersService) private readonly suppliers: HotelSuppliersService) {}

  @Get() list(@Query() query: unknown) {
    return this.suppliers.adminList(query);
  }

  @Get('template')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async template() {
    return new StreamableFile(new Uint8Array(await supplierWorkbookTemplate()), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="hotel-supply-template.xlsx"; filename*=UTF-8''${encodeURIComponent('酒店供应链导入模板.xlsx')}`,
    });
  }

  @Post('import')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: SUPPLIER_WORKBOOK_MAX_BYTES, files: 1, fields: 0 },
    }),
  )
  importWorkbook(@UploadedFile() file?: { originalname: string; buffer: Buffer }) {
    if (!file?.originalname.toLowerCase().endsWith('.xlsx'))
      throw new BadRequestException('请上传 .xlsx 格式的 Excel 模板');
    return readSupplierWorkbook(file.buffer);
  }

  @Get('category-covers/:id')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async categoryCover(@Param('id') id: string) {
    const bytes = await this.suppliers.categoryCover(uuid(id), true);
    return new StreamableFile(bytes, { type: 'image/webp', disposition: 'inline' });
  }

  @Get('images/:id')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async image(@Param('id') id: string) {
    const bytes = await this.suppliers.image(uuid(id), 'admin');
    return new StreamableFile(bytes, { type: 'image/webp', disposition: 'inline' });
  }

  @Get(':id') detail(@Param('id') id: string) {
    return this.suppliers.adminDetail(uuid(id));
  }

  @Post('save')
  @HttpCode(200)
  @UseInterceptors(
    FilesInterceptor('files', SUPPLIER_UPLOAD_MAX_IMAGES, {
      limits: {
        files: SUPPLIER_UPLOAD_MAX_IMAGES,
        fileSize: SUPPLIER_IMAGE_MAX_BYTES,
        fields: 1,
        fieldSize: 8 * 1024 * 1024,
        parts: SUPPLIER_UPLOAD_MAX_IMAGES + 2,
      },
    }),
  )
  save(
    @Req() req: AuthRequest,
    @Body('data') data: unknown,
    @UploadedFiles() files: { buffer: Buffer }[] = [],
  ) {
    return this.suppliers.save(req.identity, data, files);
  }

  @Patch(':id/visibility')
  visibility(@Req() req: AuthRequest, @Param('id') id: string, @Body() input: unknown) {
    return this.suppliers.visibility(req.identity, uuid(id), input);
  }
}
