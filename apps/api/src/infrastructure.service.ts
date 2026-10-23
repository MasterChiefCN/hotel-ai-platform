import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import Redis from 'ioredis';
import { loadEnvironment } from '../../../packages/config/src';
import { createDatabase } from '../../../packages/database/src';
import { StorageManager } from '../../../packages/storage/src/manager';

@Injectable()
export class InfrastructureService implements OnApplicationShutdown {
  readonly env = loadEnvironment();
  readonly database = createDatabase(this.env.DATABASE_URL);
  readonly storage = new StorageManager(this.database, this.env);
  readonly redis = new Redis(this.env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 1500,
    retryStrategy: () => null,
  });
  constructor() {
    this.redis.on('error', () => {
      /* readiness 返回通用错误，不记录连接密钥 */
    });
  }
  async readiness(): Promise<{ database: boolean; redis: boolean }> {
    const [database, redis] = await Promise.allSettled([
      this.database.$queryRaw`SELECT 1`,
      (async () => {
        if (this.redis.status === 'wait' || this.redis.status === 'end') await this.redis.connect();
        return this.redis.ping();
      })(),
    ]);
    return { database: database.status === 'fulfilled', redis: redis.status === 'fulfilled' };
  }
  async onApplicationShutdown(): Promise<void> {
    this.redis.disconnect();
    await this.database.$disconnect();
  }
}
