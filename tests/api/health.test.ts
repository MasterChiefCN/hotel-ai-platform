import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../apps/api/src/app.module';
import { InfrastructureService } from '../../apps/api/src/infrastructure.service';
describe('基础健康接口', () => {
  let app: INestApplication;
  const readiness = vi.fn();
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(InfrastructureService)
      .useValue({ readiness })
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
  it('未实现的业务接口返回 404', async () => {
    await request(app.getHttpServer()).post('/api/v1/auth/register').send({}).expect(404);
  });
});
