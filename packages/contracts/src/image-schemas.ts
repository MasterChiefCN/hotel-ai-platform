import { z } from 'zod';
import { IMAGE_SIZES } from './images';

export const imageSizeSchema = z.enum(IMAGE_SIZES.map((item) => item.size));
export const imageSizesSchema = z
  .array(imageSizeSchema)
  .min(1)
  .max(10)
  .refine((sizes) => new Set(sizes).size === sizes.length, '图片比例不能重复');
