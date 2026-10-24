import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { loadEnvironment } from '../../../packages/config/src';
import { HttpErrorFilter } from './http-error.filter';

export async function createApp() {
  const env = loadEnvironment();
  const app = await NestFactory.create(AppModule, { rawBody: true });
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
    const options = new DocumentBuilder().setTitle('Hotel AI Platform').setVersion('0.1.0').build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, options));
  }
  return app;
}
