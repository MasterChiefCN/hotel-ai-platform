# 架构

## 决策

模块化单体；API 与 Worker 共享 TypeScript 代码，通过进程拆分耗时任务。前端仅通过 HTTP 调用 API。COS 使用腾讯云 Node SDK，只存在于服务端。首期不引入微服务、工作流平台或向量数据库。

```mermaid
flowchart TB
  web[Next.js 用户端] --> api[NestJS API]
  admin[React / Ant Design 后台] --> api
  api --> db[(PostgreSQL)]
  api --> outbox[事务 Outbox]
  outbox --> queue[Redis / BullMQ]
  queue --> worker[Worker]
  worker --> db
  api --> storage[本地持久化存储 / 可选 COS 私有桶]
  worker --> storage
  api --> llm[模型渠道：文本 SSE / 图片生成]
  worker --> llm
  api --> wx[微信支付 API v3 Native]
  worker --> wx
  wx --> notify[原文签名回调]
  notify --> api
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
packages/storage   ObjectStore、持久化本地存储、COS、动态选择与测试内存适配器
packages/providers OpenAI 兼容传输、SSRF 与协议响应校验
packages/billing   个人账户锁、30 天订阅、冻结/结算/到期共用核心
packages/generation 请求幂等、价格快照、单次执行、素材和恢复/核对共用核心
packages/operations 六场景运营模板、常用资料、创作版本及配图衔接
prisma             56 张表、十九份基线/追加迁移及数据库约束
tests              unit / api / integration / e2e
docs               数据库、计费、COS、实施状态
```

## 模块顺序

identity → providers/models → plans/subscriptions → billing → generation → audit/operations → hotel-tools。
API 模块放 apps/api/src/modules。identity、platform、mail、channels、billing、storage、generation、announcements 和 health 已实现；billing 提供套餐/个人余额/订单与人工收款，Worker 复用账务核心进行每分钟到期维护。channels 提供目录、路由、价格版本和受限连接测试；generation 接入用户文本 SSE、图片任务、实际用量收费和人工核对。规则见 docs/GENERATION.md、docs/BILLING.md、docs/CHANNELS.md 和 docs/IDENTITY.md。

## 接口规则

前缀 /api/v1；开发环境提供 OpenAPI。认证使用 HttpOnly Cookie，会话凭证只存哈希；服务端只区分 USER/ADMIN，个人业务数据按 userId 校验归属。默认用户名密码，SMTP 开启后仅注册增加邮箱验证，账号密码和已关联微信登录均无需邮箱验证码；网页初始化保护首次管理员。BigInt 对外传字符串。文本输出采用 SSE，图片通过异步任务获取结果。

## 外部调用与一致性

订阅、订单、发放/回收、支付事件与审计在个人账户锁内同事务提交；可用周期不依赖异步队列，暂停维护也不能消费过期或未来积分。BullMQ 固定调度每分钟清理到期账目，多 Worker 重复运行幂等。图片请求、预算及 Outbox 同事务创建，Worker 提交后派发并在数据库抢占执行，不能将队列去重视为计费正确性的唯一保证。网络调用始终在事务外，结束后事务内提交实际用量、结算和状态；超时/进程中断保留冻结待人工核对。

## 运行与可观测性

微信 Native 使用 packages/payments 共享签名/解密/订单核对和账单比对，API 提供后台配置、个人支付与公开签名回调，Worker 周期查单和执行异步交易对账。收款事件、正常开通、周期和积分共享 packages/billing 的个人账户事务；到账但权益异常则保留收据待核对。账单只记录差异，不能触发未验证的发放。详见 WECHAT-PAY.md。

开发/默认部署端口只绑定 127.0.0.1；API 只允许配置的前端来源，写操作校验 Origin、JSON 和会话绑定 CSRF。存活、就绪分离，开发 OpenAPI 在生产禁用；认证已有限流与敏感字段脱敏。Bash 部署、备份及 GHCR 已实现。后续增加 requestId、用量对账、告警与更细的流量治理。

## 参考

- [OpenAI：AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)
- [腾讯云 COS Node.js SDK](https://cloud.tencent.com/document/product/436/8629)
- [NestJS 队列](https://docs.nestjs.com/techniques/queues)
- [PostgreSQL 行级安全](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
