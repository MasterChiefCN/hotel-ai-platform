import type { Asset, PrismaClient } from '@prisma/client';
import type { Environment } from '../../config/src';
import { CosObjectStore, type ObjectStore } from './index';
import { LocalObjectStore } from './local';
import { cosConfiguration, cosFieldsSchema } from './settings';
import { defaultCosEndpoint } from './domains';

// 每次写入读取数据库开关，API/Worker 无需重启；素材始终保存自己的实际位置。
export class StorageManager {
  readonly local: LocalObjectStore;
  constructor(
    private readonly database: PrismaClient,
    private readonly env: Environment,
  ) {
    this.local = new LocalObjectStore(env.STORAGE_LOCAL_DIR, env.CHANNEL_ENCRYPTION_KEY);
  }
  async forWrite(): Promise<{
    driver: 'local' | 'cos';
    bucket: string;
    region: string;
    prefix: string;
    store: ObjectStore;
  }> {
    const settings = await this.database.storageSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    if (!settings.enabled)
      return {
        driver: 'local',
        bucket: 'local',
        region: 'local',
        prefix: 'hotel-ai',
        store: this.local,
      };
    const config = cosConfiguration(settings, this.env.CHANNEL_ENCRYPTION_KEY);
    return {
      driver: 'cos',
      bucket: config.bucket,
      region: config.region,
      prefix: config.prefix,
      store: new CosObjectStore(config),
    };
  }
  async forAsset(
    asset: Pick<Asset, 'storageDriver' | 'bucket' | 'region' | 'objectKey'>,
  ): Promise<ObjectStore> {
    if (asset.storageDriver === 'local') return this.local;
    if (asset.storageDriver !== 'cos') throw new Error('未知存储类型');
    const settings = await this.database.storageSettings.findUniqueOrThrow({
      where: { id: 'default' },
    });
    const config = cosConfiguration(settings, this.env.CHANNEL_ENCRYPTION_KEY);
    // 关闭 COS 不影响原素材；按素材保存的桶位置访问，不跟随当前写入桶。
    const sameBucket = config.bucket === asset.bucket && config.region === asset.region;
    const location = cosFieldsSchema.parse({
      ...config,
      bucket: asset.bucket,
      region: asset.region,
      // 当前域名仅绑定当前桶，换桶后不能把历史文件导向另一个桶/CDN。
      endpoint: sameBucket ? config.endpoint : defaultCosEndpoint(asset.bucket, asset.region),
      cdnDomain: sameBucket ? config.cdnDomain : null,
      prefix: asset.objectKey.split('/')[0],
    });
    return new CosObjectStore({ ...config, ...location });
  }
}
