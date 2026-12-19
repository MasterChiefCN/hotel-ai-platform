import { BadRequestException } from '@nestjs/common';
import { Workbook, type CellValue, type Worksheet } from 'exceljs';
import {
  SUPPLIER_IMAGE_MAX_BYTES,
  SUPPLIER_WORKBOOK_MAX_BYTES,
  SUPPLY_CATEGORIES,
  type SupplierWorkbookImport,
} from '../../../../../packages/contracts/src/hotel-suppliers';
import { supplierCompanySchema, supplierProductMetadataSchema } from './hotel-suppliers.service';

const companyColumns = {
  name: '公司／品牌名称',
  contactName: '联系人',
  contactPhone: '联系电话',
  categories: '主营品类',
  terms: '供货条件',
  partners: '现有合作酒店',
  notes: '补充说明',
} as const;

const productColumns = {
  category: '品类',
  series: '系列名称',
  name: '品名',
  spec: '规格',
  supplyPrice: '供货价',
  supplyUnit: '供货价单位',
  retailPrice: '建议售价',
  retailUnit: '建议售价单位',
  minimum: '起订量',
  minimumUnit: '起订单位',
} as const;

const photoColumns = ['产品图 1', '产品图 2', '产品图 3'];
const companyHeaders = Object.values(companyColumns);
const productHeaders = [...Object.values(productColumns), ...photoColumns];

function addInputSheet(workbook: Workbook, name: string, headers: string[]) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = headers.map((header) => ({ header, width: 19, style: { numFmt: '@' } }));
  const row = sheet.getRow(1);
  row.height = 26;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF26374A' } };
    cell.alignment = { vertical: 'middle' };
  });
  return sheet;
}

export async function supplierWorkbookTemplate() {
  const workbook = new Workbook();
  const products = addInputSheet(workbook, '产品', productHeaders);
  products.getColumn(3).width = 27;
  products.getColumn(4).width = 24;
  addInputSheet(workbook, '供应商', companyHeaders);
  const guide = addInputSheet(workbook, '填写说明', ['填写说明']);
  guide.getColumn(1).width = 105;
  guide.addRows([
    ['「产品」表每行填写一款商品，从第 2 行开始填写，请保留表头和工作表名称。'],
    ['按下方品类表填写品类名称。同品类下，系列名称相同的产品会一起展示；单品可留空。'],
    ['价格填数字或纯数字文本，不带货币符号。单位单独填写，起订量须大于 0。'],
    ['产品图片选填。使用 Excel「插入 → 图片 → 浮于单元格上方」，让左上角位于对应图片列。'],
    ['Excel 中支持 JPG、PNG 图片，每张不超过 4 MB。也可以回填后在后台补传图片。'],
    ['「供应商」从第 2 行填写一家公司，已有内容留空可保留。多个主营品类或供货条件用分号分隔。'],
    ['上传后在后台确认回填，上传品类封面，然后保存或上架。'],
  ]);
  guide.addRow([]);
  guide.addRow(['大类', '品类']);
  for (const category of SUPPLY_CATEGORIES) guide.addRow([category.group, category.name]);
  guide.getColumn(2).width = 23;
  return workbook.xlsx.writeBuffer();
}

function cellText(value: CellValue, location: string): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value === 'object' && 'richText' in value)
    return value.richText
      .map(({ text }) => text)
      .join('')
      .trim();
  throw new BadRequestException(`${location}请填写普通文本或数字，请勿使用公式或日期格式`);
}

function expectSheet(workbook: Workbook, name: string, headers: string[]) {
  const sheet = workbook.getWorksheet(name);
  if (!sheet || headers.some((header, index) => sheet.getCell(1, index + 1).text.trim() !== header))
    throw new BadRequestException(`「${name}」工作表或列名不符合模板，请重新下载模板`);
  return sheet;
}

function readRow<K extends string>(sheet: Worksheet, row: number, columns: Record<K, string>) {
  const entries = Object.entries<string>(columns).map(([key, name], index) => [
    key,
    cellText(sheet.getCell(row, index + 1).value, `「${sheet.name}」第 ${row} 行「${name}」`),
  ]);
  return Object.fromEntries(entries) as Record<K, string>;
}

function readPhotos(workbook: Workbook, sheet: Worksheet) {
  const photos = new Map<number, Map<number, { filename: string; data: string }>>();
  let totalBytes = 0;
  for (const { imageId, range } of sheet.getImages()) {
    const row = range.tl.nativeRow + 1;
    const slot = range.tl.nativeCol - Object.keys(productColumns).length;
    const image = workbook.getImage(Number(imageId));
    const bytes = image?.buffer && Buffer.from(image.buffer);
    if (row < 2 || slot < 0 || slot >= photoColumns.length)
      throw new BadRequestException(`第 ${row} 行图片左上角须位于该行的产品图片列`);
    if (!bytes?.length || !['jpeg', 'png'].includes(image.extension))
      throw new BadRequestException(`第 ${row} 行图片须为嵌入工作表的 JPG 或 PNG`);
    totalBytes += bytes.length;
    if (bytes.length > SUPPLIER_IMAGE_MAX_BYTES || totalBytes > SUPPLIER_WORKBOOK_MAX_BYTES)
      throw new BadRequestException(`第 ${row} 行图片过大，每张最多 4 MB，表内图片合计最多 16 MB`);
    const slots = photos.get(row) ?? new Map();
    if (slots.has(slot)) throw new BadRequestException(`第 ${row} 行的同一图片列只能放一张图`);
    slots.set(slot, {
      filename: `产品${row - 1}-${slot + 1}.${image.extension}`,
      data: bytes.toString('base64'),
    });
    photos.set(row, slots);
  }
  return photos;
}

export async function readSupplierWorkbook(file: Buffer): Promise<SupplierWorkbookImport> {
  const workbook = new Workbook();
  try {
    await workbook.xlsx.load(Uint8Array.from(file).buffer);
  } catch {
    throw new BadRequestException('无法读取此 Excel 文件，请保存为 .xlsx 后再试');
  }
  const company = expectSheet(workbook, '供应商', companyHeaders);
  const sheet = expectSheet(workbook, '产品', productHeaders);
  const { categories, terms, ...fields } = readRow(company, 2, companyColumns);
  const split = (value: string) =>
    value
      .split(/[;；\n]+/)
      .map((part) => part.trim())
      .filter(Boolean);
  const supplier = supplierCompanySchema.partial().safeParse({
    ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value)),
    ...(categories && { categories: split(categories) }),
    ...(terms && { terms: split(terms) }),
  });
  if (!supplier.success) {
    const headers: Record<string, string> = companyColumns;
    throw new BadRequestException(
      `「供应商」第 2 行「${headers[String(supplier.error.issues[0]?.path[0])]}」格式有误`,
    );
  }
  company.eachRow({ includeEmpty: false }, (_row, number) => {
    if (number > 2 && Object.values(readRow(company, number, companyColumns)).some(Boolean))
      throw new BadRequestException('每份模板仅可填写一家供应商，请在「供应商」第 2 行填写');
  });

  const photos = readPhotos(workbook, sheet);
  const products: SupplierWorkbookImport['products'] = [];
  const productRows = new Map<string, number>();
  sheet.eachRow({ includeEmpty: false }, (_row, number) => {
    if (number === 1) return;
    const values = readRow(sheet, number, productColumns);
    if (
      photoColumns.some((_, slot) =>
        sheet.getCell(number, productHeaders.length - 2 + slot).text.trim(),
      )
    )
      throw new BadRequestException(`第 ${number} 行图片列仅用于放置图片，不能填写网址或文件名`);
    if (!Object.values(values).some(Boolean)) return;
    const category = SUPPLY_CATEGORIES.find(({ name }) => name === values.category);
    if (!category)
      throw new BadRequestException(`「产品」第 ${number} 行「品类」请使用填写说明中的名称`);
    const product = supplierProductMetadataSchema.safeParse({ ...values, category: category.key });
    if (!product.success) {
      const headers: Record<string, string> = productColumns;
      const issue = product.error.issues[0];
      throw new BadRequestException(
        `「产品」第 ${number} 行「${headers[String(issue?.path[0])]}」${issue?.message}`,
      );
    }
    const key = JSON.stringify([category.key, values.series, values.name, values.spec]);
    const previous = productRows.get(key);
    if (previous)
      throw new BadRequestException(
        `「产品」第 ${number} 行与第 ${previous} 行的品类、系列、品名和规格重复`,
      );
    productRows.set(key, number);
    const rowPhotos = [...(photos.get(number) ?? [])].sort(([a], [b]) => a - b);
    products.push({ ...product.data, photos: rowPhotos.map(([, photo]) => photo) });
    photos.delete(number);
  });
  if (photos.size)
    throw new BadRequestException(
      `「产品」第 ${photos.keys().next().value} 行有图片，但未填写产品资料`,
    );
  if (!products.length && !Object.keys(supplier.data).length)
    throw new BadRequestException('表格为空，请填写供应商资料或产品后再上传');
  return { supplier: supplier.data, products };
}
