import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../apps/api/src/app.module';
import { InfrastructureService } from '../../apps/api/src/infrastructure.service';
import { loadEnvironment } from '../../packages/config/src';
describe('基础健康接口', () => {
  let app: INestApplication;
  const readiness = vi.fn();
  const webOrigin = 'https://hotel.example.test';
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(InfrastructureService)
      .useValue({ readiness, env: loadEnvironment({ ...process.env, WEB_ORIGIN: webOrigin }) })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });
  it('存活检查不依赖外部服务', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/health/live')
      .expect(200)
      .expect(({ body }) => {
        expect(body.status).toBe('ok');
      });
  });
  it('基础设施缺失时不报告就绪', async () => {
    readiness.mockResolvedValue({ database: true, redis: false });
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);
  });
  it('全部依赖可用才报告就绪', async () => {
    readiness.mockResolvedValue({ database: true, redis: true });
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
  });
  it('注册入口拒绝没有 CSRF 凭证的请求', async () => {
    await request(app.getHttpServer()).post('/api/v1/auth/register').send({}).expect(403);
  });
  it('返回控制台固定使用部署配置的用户端地址', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/auth/user-console?returnTo=https://other.example.test/')
      .expect(302)
      .expect('Location', webOrigin + '/dashboard/agent');
  });
});
