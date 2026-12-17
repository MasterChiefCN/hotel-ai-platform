import {
  Body,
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
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  SUPPLIER_IMAGE_MAX_BYTES,
  SUPPLIER_MAX_IMAGES,
  SUPPLIER_MAX_PRODUCTS,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import {
  CsrfGuard,
  PlatformGuard,
  SessionGuard,
  type AuthRequest,
} from '../identity/security.service';
import { uuid } from '../validation';
import { HotelSuppliersService } from './hotel-suppliers.service';

const maxFiles = SUPPLIER_MAX_PRODUCTS * SUPPLIER_MAX_IMAGES;

@Controller('public/hotel-suppliers')
export class PublicHotelSuppliersController {
  constructor(@Inject(HotelSuppliersService) private readonly suppliers: HotelSuppliersService) {}

  @Get() list(@Query() query: unknown) {
    return this.suppliers.listProducts(query);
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

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  detail(@Param('id') id: string) {
    return this.suppliers.detail(uuid(id));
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
    FilesInterceptor('files', maxFiles, {
      limits: {
        files: maxFiles,
        fileSize: SUPPLIER_IMAGE_MAX_BYTES,
        fields: 1,
        fieldSize: 32 * 1024,
        parts: maxFiles + 2,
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
