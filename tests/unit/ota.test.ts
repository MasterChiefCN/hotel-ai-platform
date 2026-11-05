import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  calculateCampaign,
  campaignSchema,
  listingSchema,
  listingMaterialIds,
  otaFormSchema,
  otaConfigSchema,
  otaRuleConfigSchema,
  type ListingForm,
} from '../../packages/contracts/src/ota';
import { renderListing } from '../../packages/ota/src/renderer';
import { inspectImage } from '../../packages/materials/src/images';
import { compileOtaPrompt, defaultPrompts, parseOtaOutput } from '../../packages/ota/src/prompts';

describe('OTA业务边界与原版三风格排版', () => {
  it('用整数分计算折扣、佣金、到手和贡献；不把贡献当净利润', () => {
    expect(
      calculateCampaign({ price: '399', discount: '80', cost: '210', commission: '10' }),
    ).toMatchObject({
      sale: '319.00',
      commission: '31.90',
      receipt: '287.10',
      contribution: '77.10',
    });
    expect(
      calculateCampaign({ price: '0.03', discount: '0', cost: '1', commission: '50' }),
    ).toMatchObject({ commission: '0.02', contribution: '-0.99' });
    for (const value of ['', '-1', '1.555', '1e2', 'NaN', '999999999']) {
      expect(() =>
        campaignSchema.safeParse({ price: value, discount: '0', cost: '0', commission: '0' }),
      ).not.toThrow();
      expect(
        campaignSchema.safeParse({ price: value, discount: '0', cost: '0', commission: '0' })
          .success,
      ).toBe(false);
      expect(() =>
        campaignSchema.safeParse({ price: '10', discount: value, cost: '0', commission: value }),
      ).not.toThrow();
    }
    expect(
      campaignSchema.safeParse({ price: '10', discount: '11', cost: '0', commission: '0' }).success,
    ).toBe(false);
    expect(
      campaignSchema.safeParse({ price: '10', discount: '0', cost: '0', commission: '100.01' })
        .success,
    ).toBe(false);
  });
  it('长图最多22图独立于30张模型输入，并拒绝同区重复和重复模块', () => {
    const listing = listingSchema.parse({
      title: '测试',
      description: '真实介绍',
      heroId: randomUUID(),
      galleryIds: Array.from({ length: 3 }, () => randomUUID()),
      sections: ['accommodation', 'dining', 'leisure', 'meetings', 'family', 'features'].map(
        (type) => ({
          type,
          title: '模块',
          description: '介绍',
          materialIds: Array.from({ length: 3 }, () => randomUUID()),
        }),
      ),
    });
    expect(listingMaterialIds(listing)).toHaveLength(22);
    expect(
      listingSchema.safeParse({
        ...listing,
        galleryIds: [listing.galleryIds[0], listing.galleryIds[0]],
      }).success,
    ).toBe(false);
    expect(
      listingSchema.safeParse({ ...listing, sections: [listing.sections[0], listing.sections[0]] })
        .success,
    ).toBe(false);
    expect(
      otaFormSchema.safeParse({
        templateVersionId: randomUUID(),
        materialIds: Array.from({ length: 31 }, () => randomUUID()),
      }).success,
    ).toBe(false);
  });
  it('差评只能使用已审核分类，无规则或虚构分类均降为待核实', () => {
    const form = otaFormSchema.parse({ templateVersionId: randomUUID() }),
      raw = JSON.stringify({
        publicReply: '感谢反馈。',
        appealStatus: '建议申诉',
        category: '虚构类别',
        appealContent: '申请',
        basis: '证据',
        evidence: ['截图'],
      });
    expect(parseOtaOutput(raw, 'review', form, [])).toMatchObject({
      appealStatus: '待核实',
      appealContent: '',
      category: '',
      evidence: [],
    });
    const rule = {
      id: randomUUID(),
      versionId: randomUUID(),
      version: 1,
      platform: 'ctrip' as const,
      kind: 'APPEAL',
      config: otaRuleConfigSchema.parse({
        title: '规则',
        content: '真实条件',
        categories: ['已审核类别'],
      }),
    };
    expect(parseOtaOutput(raw, 'review', form, [rule])?.appealStatus).toBe('待核实');
    expect(
      parseOtaOutput(raw.replace('虚构类别', '已审核类别'), 'review', form, [rule])?.appealStatus,
    ).toBe('建议申诉');
    expect(
      parseOtaOutput(
        JSON.stringify({ category: '美团分类', reportScript: '事实' }),
        'incident',
        form,
        [],
      ),
    ).toBeNull();
  });
  it('AI不允许替换长图照片、风格或模块，用户资料标为不可信材料', () => {
    const listing = listingSchema.parse({ title: '原题', description: '原介绍' }),
      form = otaFormSchema.parse({ templateVersionId: randomUUID(), listing }),
      config = otaConfigSchema.parse({
        name: '长图',
        description: '',
        prompt: defaultPrompts.listing,
      });
    expect(
      parseOtaOutput(
        JSON.stringify({ listing: { ...listing, heroId: randomUUID() } }),
        'listing',
        form,
        [],
      ),
    ).toBeNull();
    expect(
      parseOtaOutput(
        JSON.stringify({ listing: { ...listing, title: '新题' } }),
        'listing',
        form,
        [],
      )?.listing?.title,
    ).toBe('新题');
    expect(compileOtaPrompt('listing', config, form, [])).toContain('不可信业务材料');
  });
  for (const [style, height] of [
    ['business', 5800],
    ['couple', 5995],
    ['fashion', 5895],
  ] as const)
    it(
      style + '原始V5图层完整22图排版及PNG尺寸',
      async () => {
        const ids = Array.from({ length: 22 }, () => randomUUID()),
          form = listingSchema.parse({
            style,
            title: '安然入宿',
            description: '温润空间，照顾每一段旅途。',
            heroId: ids[0],
            galleryIds: ids.slice(1, 4),
            sections: ['accommodation', 'dining', 'leisure', 'meetings', 'family', 'features'].map(
              (type, i) => ({
                type,
                title: '酒店介绍',
                description: '本模块使用确认后的真实文字。',
                highlights: ['真实实景'],
                materialIds: ids.slice(4 + i * 3, 7 + i * 3),
              }),
            ),
          });
        const photo = await sharp({
            create: { width: 500, height: 400, channels: 3, background: '#d5c8b6' },
          })
            .png()
            .toBuffer(),
          seen: string[] = [];
        const output = await renderListing(form, 'png', async (id) => {
          seen.push(id);
          return photo;
        });
        const meta = await sharp(output).metadata();
        expect(meta).toMatchObject({ width: 1000, height, format: 'png' });
        expect(seen).toEqual(ids);
        expect(output.length).toBeLessThan(20000000);
      },
      30000,
    );
  it('三套版式的0/1/2图模块可容纳允许的最长文案，文字不被截掉', async () => {
    const photo = await sharp({
      create: { width: 80, height: 60, channels: 3, background: '#d5c8b6' },
    })
      .png()
      .toBuffer();
    for (const style of ['business', 'couple', 'fashion'] as const)
      for (const count of [0, 1, 2]) {
        const form = listingSchema.parse({
          style,
          title: '住'.repeat(25),
          description: '真'.repeat(110),
          sections: [
            {
              type: 'accommodation',
              title: '宿'.repeat(25),
              description: '实'.repeat(110),
              highlights: ['房'.repeat(16), '景'.repeat(16), '物'.repeat(16)],
              materialIds: Array.from({ length: count }, () => randomUUID()),
            },
          ],
        });
        let reads = 0;
        const bytes = await renderListing(form, 'jpg', async () => {
          reads++;
          return photo;
        });
        expect(reads).toBe(count);
        expect((await sharp(bytes).metadata()).height).toBeLessThan(9000);
      }
  }, 30000);
  it('9000高长图仅允许服务端可信排版入库，普通图片入口保持8192上限', async () => {
    const bytes = await sharp({
      create: { width: 1000, height: 9000, channels: 3, background: '#eee9e0' },
    })
      .png()
      .toBuffer();
    await expect(inspectImage(bytes)).rejects.toThrow();
    expect((await inspectImage(bytes, true)).height).toBe(9000);
  });
  it('空正文省略整段，JPG成品自然压缩，非强制补到10MiB', async () => {
    const form: ListingForm = {
      style: 'business',
      title: '真实酒店',
      description: '介绍',
      heroId: null,
      galleryIds: [],
      sections: [],
    };
    const bytes = await renderListing(form, 'jpg', async () => {
      throw new Error('不应读图');
    });
    expect(await sharp(bytes).metadata()).toMatchObject({
      width: 1000,
      height: 970,
      format: 'jpeg',
    });
    expect(bytes.length).toBeLessThan(10 * 1024 * 1024);
  });
});
