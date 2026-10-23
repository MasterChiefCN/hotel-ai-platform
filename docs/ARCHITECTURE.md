# 架构

## 决策

模块化单体；API 与 Worker 共享 TypeScript 代码，通过进程拆分耗时任务。前端仅通过 HTTP 调用 API。COS 使用腾讯云 Node SDK，只存在于服务端。首期不引入微服务、工作流平台或向量数据库。

```mermaid
flowchart TB
  web[Next.js 用户端] --> api[NestJS API]
  admin[React / Ant Design 后台] --> api
  api --> db[(PostgreSQL)]
  api --> queue[Redis / BullMQ]
  queue --> worker[Worker]
  worker --> db
  worker --> cos[腾讯云 COS 私有桶]
  worker --> llm[模型渠道：后续接入]
```

## 目录

```
apps/api/src       HTTP、健康检查、后续业务模块
apps/worker/src    队列任务进程
apps/web           用户端 Next.js
apps/admin         管理端 React / Vite / Ant Design
packages/config    启动配置校验
packages/contracts 共享协议与模型适配接口
packages/database  Prisma Client 工厂
packages/storage   ObjectStore、COS 与内存适配器
prisma             28 张表、初始迁移与约束迁移
tests              unit / api / integration / e2e
docs               数据库、计费、COS、实施状态
```

## 模块顺序

identity → workspaces → providers/models → plans/subscriptions → billing → generation → audit/operations → hotel-tools。
API 后续模块放 apps/api/src/modules。此时只有 health 模块已接通，模型 contracts 不代表已有网关实现。

## 接口规则

前缀 /api/v1；后续以 OpenAPI 导出接口。真实服务端认证以后使用 HttpOnly Cookie，会话凭证只存哈希；管理员权限在服务端独立校验。BigInt 对外传字符串。文本输出采用 SSE；图片通过创建任务和轮询/事件获取结果。

## 外部调用与一致性

数据库事务内写业务记录与 OutboxEvent，提交后投递队列；Worker 以业务幂等键处理。队列任务可能重复，不能将队列的去重视为计费正确性的唯一保证。外部调用不能处于数据库锁事务中。

## 运行与可观测性

开发端口只绑定 127.0.0.1；API 默认只允许两个开发前端来源。存活、就绪分离。开发 OpenAPI 在生产禁用。后续增加 requestId、结构化脱敏日志、用量对账与告警；尚未实现生产部署、认证与限流。

## 参考

- [OpenAI：AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)
- [腾讯云 COS Node.js SDK](https://cloud.tencent.com/document/product/436/8629)
- [NestJS 队列](https://docs.nestjs.com/techniques/queues)
- [PostgreSQL 行级安全](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
