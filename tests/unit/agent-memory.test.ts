import { describe, expect, it } from 'vitest';
import {
  emptyCreativePreferences,
  emptyHotelProfile,
  hotelProfileFacts,
  hotelProfileSchema,
  hotelProfileTypeLabel,
  missingMemoryFields,
} from '../../packages/contracts/src/agent-memory';

describe('酒店类型与星级档次', () => {
  it('多种酒店类型和单一档次分别进入助手事实，留空档次不影响必填', () => {
    const p = hotelProfileSchema.parse({
      ...emptyHotelProfile(),
      name: '示例酒店',
      city: '杭州市',
      district: '西湖区',
      types: ['商务酒店', '酒店公寓', '度假酒店'],
      sellingPoints: ['提供家庭房'],
      audiences: ['亲子家庭'],
    });
    expect(missingMemoryFields(p, emptyCreativePreferences())).toEqual([]);
    expect(hotelProfileTypeLabel(p)).toBe('商务酒店、酒店公寓、度假酒店');
    expect(hotelProfileFacts(p)).toContain('酒店类型：商务酒店、酒店公寓、度假酒店');
    expect(hotelProfileFacts(p)).not.toContain('星级档次');
    expect(hotelProfileFacts({ ...p, starRating: '舒适型' })).toContain('星级档次：舒适型');
  });

  it.each(['商务酒店', '度假酒店', '精品酒店', '民宿/客栈', '公寓酒店', '其他', ''])(
    '旧版单选类型 %s 无需迁移即可读取，保持原始分类和自定义说明',
    (type) => {
      const legacy = { ...emptyHotelProfile(), types: undefined, starRating: undefined };
      const p = hotelProfileSchema.parse({ ...legacy, type, customType: '温泉旅馆' });
      expect(p.types).toEqual(type ? [type] : []);
      expect(p.starRating).toBe('');
      expect(p).not.toHaveProperty('type');
      expect(hotelProfileSchema.parse(p)).toEqual(p);
      if (type === '其他') expect(hotelProfileFacts(p)).toContain('酒店类型：温泉旅馆');
    },
  );

  it('未选择类型仍是缺项，重复或未知类型、多个或未知档次不能保存', () => {
    const p = emptyHotelProfile();
    expect(missingMemoryFields(p, emptyCreativePreferences())).toContain('type');
    for (const invalid of [
      { types: ['商务酒店', '商务酒店'] },
      { types: ['未知类型'] },
      { starRating: ['豪华型', '舒适型'] },
      { starRating: '自称五星' },
    ]) {
      expect(hotelProfileSchema.safeParse({ ...p, ...invalid }).success).toBe(false);
    }
  });
});
