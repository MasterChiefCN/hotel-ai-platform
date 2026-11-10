import { GenerationEngine } from '../../generation/src/engine';
import { HotelProfile } from '../../agent/src/memory';
// 旧运营资料接口只作为共享酒店资料的兼容入口，不再读写 OperationsProfile。
export async function readOperationsProfile(engine: GenerationEngine, userId: string) {
  const memory = await new HotelProfile(engine).read(userId);
  return { facts: memory.facts, revision: memory.profileRevision };
}
