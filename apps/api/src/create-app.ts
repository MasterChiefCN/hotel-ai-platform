import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { loadEnvironment } from '../../../packages/config/src';
import { HttpErrorFilter } from './http-error.filter';

export async function createApp() {
  const env = loadEnvironment();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  app.useBodyParser('json', { limit: Number.MAX_SAFE_INTEGER });
  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  app.useGlobalFilters(new HttpErrorFilter());
  app.use(
    (_req: unknown, res: { setHeader(name: string, value: string): void }, next: () => void) => {
      res.setHeader('Cache-Control', 'no-store');
      next();
    },
  );
  app.enableCors({ origin: [env.WEB_ORIGIN, env.ADMIN_ORIGIN], credentials: true });
  app.enableShutdownHooks();
  if (env.API_DOCS_ENABLED && env.NODE_ENV !== 'production') {
    const options = new DocumentBuilder().setTitle('智宿AI 平台').setVersion('0.1.0').build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, options));
  }
  return app;
}
