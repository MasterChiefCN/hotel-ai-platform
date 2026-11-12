import type { AgentMemoryView } from '../../packages/contracts/src/agent';
import {
  emptyHotelProfile,
  emptyCreativePreferences,
  type HotelProfile,
  type CreativePreferences,
} from '../../packages/contracts/src/agent-memory';
export function readyMemory(
  memory: AgentMemoryView,
  profile: Partial<HotelProfile> = {},
  preferences: Partial<CreativePreferences> = {},
) {
  return {
    ...memory,
    schemaVersion: 2 as const,
    saveMode: 'complete' as const,
    hotelProfile: {
      ...emptyHotelProfile(),
      name: '杭州精品酒店',
      city: '杭州市',
      district: '西湖区',
      type: '精品酒店' as const,
      sellingPoints: ['有庭院'],
      audiences: ['亲子家庭'],
      ...profile,
    },
    creativePreferences: { ...emptyCreativePreferences(), ...preferences },
  };
}
