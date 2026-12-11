import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  listingSchema,
  listingMaterialIds,
  listingOptimizationForm,
  applyListingOptimization,
  otaFormSchema,
  otaOutputSchema,
  otaConfigSchema,
  otaRuleConfigSchema,
  readOtaRuleConfig,
  type ListingForm,
} from '../../packages/contracts/src/ota';
import { renderListing } from '../../packages/ota/src/renderer';
import { inspectImage } from '../../packages/materials/src/images';
import { compileOtaPrompt, defaultPrompts, parseOtaOutput } from '../../packages/ota/src/prompts';

describe('OTA业务边界与原版三风格排版', () => {
  it('只接受规则原文；读取旧快照忽略解读，完整6000字原文进入模型', () => {
    const content = '原文条件'.repeat(1500);
    const legacy = { title: '规则', content, guidance: '旧解读不应进入模型' };
    expect(otaRuleConfigSchema.safeParse(legacy).success).toBe(false);
    const config = readOtaRuleConfig(legacy);
    expect(config).not.toHaveProperty('guidance');
    expect(otaRuleConfigSchema.safeParse({ ...config, content: content + '超' }).success).toBe(
      false,
    );
    const prompt = compileOtaPrompt(
      'review',
      otaConfigSchema.parse({ name: '差评', description: '', prompt: defaultPrompts.review }),
      otaFormSchema.parse({ templateVersionId: randomUUID() }),
      [
        {
          id: randomUUID(),
          versionId: randomUUID(),
          version: 1,
          platform: 'ctrip',
          kind: 'APPEAL',
          config,
        },
      ],
    );
    expect(prompt).toContain(content);
    expect(prompt).not.toContain(legacy.guidance);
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
  it('差评无规则、分类未收录或同义改写均保留模型建议和申诉内容', () => {
    const form = otaFormSchema.parse({ templateVersionId: randomUUID() }),
      advice = {
        publicReply: '感谢反馈。',
        appealStatus: '建议申诉',
        category: '评价与记录不符',
        appealContent: '请结合已提供的订单沟通记录复核相关评价。',
        basis: '一般申诉方向，未引用平台具体规定。',
        evidence: ['请准备订单沟通记录'],
      },
      raw = JSON.stringify(advice);
    expect(parseOtaOutput(raw, 'review', form, [])).toMatchObject(advice);
    const rule = {
      id: randomUUID(),
      versionId: randomUUID(),
      version: 1,
      platform: 'ctrip' as const,
      kind: 'APPEAL',
      config: otaRuleConfigSchema.parse({
        title: '规则',
        content: '真实条件',
        categories: ['不实评价'],
      }),
    };
    expect(parseOtaOutput(raw, 'review', form, [rule])).toMatchObject(advice);
    expect(
      parseOtaOutput(raw.replace('评价与记录不符', '不实评价'), 'review', form, [rule]),
    ).toMatchObject({ ...advice, category: '不实评价' });
  });
  it('材料不足保留不建议原因与补充材料；缺少结论不会被自动判断为不建议', () => {
    const form = otaFormSchema.parse({ templateVersionId: randomUUID() }),
      advice = {
        publicReply: '感谢反馈。',
        appealStatus: '暂不建议申诉',
        basis: '现有资料不足以判断评价是否失实，请先补充订单沟通记录。',
        evidence: ['补充订单沟通记录'],
        risks: ['尚未提供完整评价截图'],
      };
    expect(parseOtaOutput(JSON.stringify(advice), 'review', form, [])).toMatchObject(advice);
    for (const appealStatus of [undefined, '待核实', '其他结论']) {
      expect(
        parseOtaOutput(JSON.stringify({ ...advice, appealStatus }), 'review', form, []),
      ).toBeNull();
    }
    expect(otaOutputSchema.safeParse({ appealStatus: '待核实' }).success).toBe(false);
    expect(otaOutputSchema.parse({ summary: '事件分析' }).appealStatus).toBeUndefined();
    expect(parseOtaOutput(JSON.stringify({ ...advice, basis: '' }), 'review', form, [])).toBeNull();
    expect(
      parseOtaOutput(JSON.stringify({ ...advice, appealStatus: '建议申诉' }), 'review', form, []),
    ).toBeNull();
  });
  it('差评统一约定支持无规则分析，管理员自定义模板也使用两种结论', () => {
    const form = otaFormSchema.parse({ templateVersionId: randomUUID() }),
      config = otaConfigSchema.parse({ name: '差评', description: '', prompt: '使用温和语气。' });
    const prompt = compileOtaPrompt('review', config, form, []);
    expect(prompt).toContain('使用温和语气。');
    expect(prompt).toContain(defaultPrompts.review);
    expect(prompt).toContain('同平台申诉参考规则：[]');
    expect(prompt).toContain('appealStatus(建议申诉/暂不建议申诉，仅差评必填)');
    expect(prompt).not.toContain('待核实');
  });
  it('异常报备继续按所选平台校验分类', () => {
    const form = otaFormSchema.parse({ templateVersionId: randomUUID() });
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
  it('单板块优化只提供当前板块及已勾选的对应照片，不携带其他板块或历史整页建议', () => {
    const hero = randomUUID(),
      room = randomUUID(),
      dining = randomUUID();
    const form = otaFormSchema.parse({
      templateVersionId: randomUUID(),
      materialIds: [hero, room, dining],
      listing: {
        title: '真实酒店',
        description: '酒店背景',
        heroId: hero,
        sections: [
          { type: 'accommodation', title: '住宿', description: '', materialIds: [room] },
          {
            type: 'dining',
            title: '餐饮',
            description: '另一板块的专属事实',
            materialIds: [dining],
          },
        ],
      },
    });
    const scoped = listingOptimizationForm(form, 'accommodation');
    expect(scoped.materialIds).toEqual([room]);
    expect(scoped.listing?.heroId).toBeNull();
    expect(scoped.listing?.sections.map((s) => s.type)).toEqual(['accommodation']);
    const prompt = compileOtaPrompt(
      'listing',
      otaConfigSchema.parse({
        name: '长图',
        description: '',
        prompt: defaultPrompts.listing,
      }),
      form,
      [],
      '更有氛围感',
      '不应进入局部请求的历史整页原文',
      'accommodation',
    );
    expect(prompt).toContain('本次仅优化酒店住宿');
    expect(prompt).toContain('更有氛围感');
    for (const omitted of [hero, dining, '另一板块的专属事实', '不应进入局部请求的历史整页原文']) {
      expect(prompt).not.toContain(omitted);
    }
    expect(form.materialIds).toEqual([hero, room, dining]);
    expect(
      listingOptimizationForm({ ...form, materialIds: [hero] }, 'accommodation').materialIds,
    ).toEqual([]);
    expect(listingOptimizationForm(form, 'description').materialIds).toEqual([hero]);
  });
  it('采用局部建议保留其他手改文字、新选图和风格，不重新添加已移除板块', () => {
    const photo = randomUUID(),
      replacement = randomUUID();
    const original = listingSchema.parse({
      title: '原酒店',
      description: '原介绍',
      heroId: photo,
      sections: [
        { type: 'accommodation', title: '住宿', description: '原住宿', materialIds: [photo] },
        { type: 'dining', title: '餐饮', description: '原餐饮' },
      ],
    });
    const advice = structuredClone(original);
    advice.title = '模型改写酒店';
    advice.description = '模型改写介绍';
    advice.sections[0] = {
      ...advice.sections[0]!,
      title: '停驻时光',
      description: '新住宿文案',
      highlights: ['大床客房'],
    };
    advice.sections[1]!.description = '不应被采用的餐饮改写';
    const current = structuredClone(original);
    current.title = '用户手改酒店';
    current.description = '用户手改介绍';
    current.style = 'couple';
    current.heroId = replacement;
    current.sections[0]!.materialIds = [replacement];
    current.sections[1]!.description = '用户手改餐饮';
    const applied = applyListingOptimization(current, advice, 'accommodation');
    expect(applied).toMatchObject({
      title: current.title,
      description: current.description,
      style: 'couple',
      heroId: replacement,
    });
    expect(applied.sections[0]).toEqual({ ...advice.sections[0], materialIds: [replacement] });
    expect(applied.sections[1]).toEqual(current.sections[1]);
    expect(applyListingOptimization(current, advice, 'title')).toEqual({
      ...current,
      title: advice.title,
    });
    expect(applyListingOptimization(current, advice, 'description')).toEqual({
      ...current,
      description: advice.description,
    });
    const removed = { ...current, sections: [current.sections[1]!] };
    expect(applyListingOptimization(removed, advice, 'accommodation')).toEqual(removed);
    expect(applyListingOptimization(current, advice).sections[0]?.materialIds).toEqual([
      replacement,
    ]);
  });
  it('局部新结果与历史整页格式都可读取，越界改图继续拒绝', () => {
    const room = randomUUID();
    const form = otaFormSchema.parse({
      templateVersionId: randomUUID(),
      listing: {
        title: '酒店',
        description: '酒店介绍',
        sections: [
          { type: 'accommodation', title: '住宿', description: '', materialIds: [room] },
          { type: 'dining', title: '餐饮', description: '餐饮原文' },
        ],
      },
    });
    const scoped = listingOptimizationForm(form, 'accommodation').listing!;
    const result = {
      listing: {
        ...scoped,
        sections: [
          { ...scoped.sections[0]!, description: '润色后的住宿', highlights: ['实际房型'] },
        ],
      },
    };
    expect(
      parseOtaOutput(JSON.stringify(result), 'listing', form, [], 'accommodation')?.listing
        ?.sections,
    ).toHaveLength(1);
    expect(
      parseOtaOutput(
        JSON.stringify({ listing: form.listing }),
        'listing',
        form,
        [],
        'accommodation',
      ),
    ).not.toBeNull();
    result.listing.sections[0]!.materialIds = [randomUUID()];
    expect(parseOtaOutput(JSON.stringify(result), 'listing', form, [], 'accommodation')).toBeNull();
    expect(parseOtaOutput(JSON.stringify({ listing: scoped }), 'listing', form, [])).toBeNull();
  });
  it('新文案要求适用于默认和自定义模板：根据材料补空字段、明确文风并约束示例事实', () => {
    const form = otaFormSchema.parse({
      templateVersionId: randomUUID(),
      listing: { title: '酒店', description: '真实介绍' },
    });
    for (const templatePrompt of [defaultPrompts.listing, '沿用品牌口吻。']) {
      const prompt = compileOtaPrompt(
        'listing',
        otaConfigSchema.parse({ name: '长图', description: '', prompt: templatePrompt }),
        form,
        [],
      );
      expect(prompt).toContain('精致、有画面感、有感染力');
      expect(prompt).toContain('不因字段为空而跳过');
      expect(prompt).toContain('没有这些事实时不得套用示例');
      expect(prompt).toContain('本次整体优化酒店标题、酒店介绍和全部已启用板块');
    }
    expect(defaultPrompts.listing).not.toContain('未提供内容的模块不新增');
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
  it('三套版式的0–3图模块随长文案增高，版式可正常导出', async () => {
    const photo = await sharp({
      create: { width: 80, height: 60, channels: 3, background: '#d5c8b6' },
    })
      .png()
      .toBuffer();
    for (const style of ['business', 'couple', 'fashion'] as const) {
      const form = listingSchema.parse({
        style,
        title: '住'.repeat(25),
        description: '真'.repeat(110),
        sections: ['accommodation', 'dining', 'meetings', 'leisure'].map((type, count) => ({
          type,
          title: '可俯瞰街景的角房及不同规格的宴会空间'.repeat(2).slice(0, 25),
          description: '实景照片和设施信息以入住房型为准，夜间可从大堂入口直接去往休息区。'
            .repeat(4)
            .slice(0, 110),
          highlights: ['房'.repeat(16), '景'.repeat(16), '物'.repeat(16)],
          materialIds: Array.from({ length: count }, () => randomUUID()),
        })),
      });
      const short = {
        ...form,
        sections: form.sections.map((section) => ({
          ...section,
          title: '实景与设施',
          description: '大堂可通往休息区。',
          highlights: ['实景照片', '休息区'],
        })),
      };
      const shortOutput = await renderListing(short, 'jpg', async () => photo);
      const seen: string[] = [];
      const output = await renderListing(form, 'jpg', async (id) => {
        seen.push(id);
        return photo;
      });
      const originalHeight = (await sharp(shortOutput).metadata()).height;
      const height = (await sharp(output).metadata()).height;
      expect(seen).toEqual(form.sections.flatMap((section) => section.materialIds));
      expect(height).toBeGreaterThan(originalHeight);
      expect(height).toBeLessThan(9000);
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
