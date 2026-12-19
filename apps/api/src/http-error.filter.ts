import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { BillingError } from '../../../packages/billing/src/calendar';
import { AgentProfileIncompleteError } from '../../../packages/agent/src/memory';

@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpError');
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof AgentProfileIncompleteError) {
      response
        .status(error.status)
        .json({ message: error.message, code: error.code, missingFields: error.missingFields });
      return;
    }
    if (error instanceof BillingError) {
      response
        .status(error.status)
        .json({ message: error.message, ...(error.code ? { code: error.code } : {}) });
      return;
    }
    if (error instanceof HttpException) {
      response.status(error.getStatus()).json(error.getResponse());
      return;
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        response.status(409).json({ message: '用户名、邮箱或记录已存在' });
        return;
      }
      if (error.code === 'P2025') {
        response.status(404).json({ message: '记录不存在' });
        return;
      }
    }
    // ORM 异常可能包含查询参数，不记录异常正文或堆栈。
    this.logger.error(error instanceof Error ? error.name : 'UnknownError');
    response.status(500).json({ message: '服务暂不可用，请稍后重试' });
  }
}
