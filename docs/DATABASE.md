# 数据库设计

模型源为 prisma/schema.prisma。使用 PostgreSQL；本地 Compose 为 PostgreSQL 17。UUID 作为实体 ID，时间使用 timestamptz(3)，保存 UTC。Prisma UUID 由客户端生成，原生 SQL 插入时需要显式提供 ID。

## 实体

| 领域       | 表                                                                                 |
| ---------- | ---------------------------------------------------------------------------------- |
| 身份与酒店 | User、Session、Workspace、Membership、Hotel、HotelMembership、WorkspaceInvitation  |
| 认证配置   | EmailVerification、SmtpSettings、PlatformSettings、AuthRateLimit                   |
| 模型       | Provider、ProviderModel、PlatformModel、ModelRoute、ModelPriceVersion              |
| 套餐与订阅 | Plan、PlanVersion、Subscription、SubscriptionPeriod                                |
| 积分       | CreditAccount、CreditGrant、CreditReservation、ReservationAllocation、CreditLedger |
| 调用与素材 | AiRequest、AiAttempt、UsageRecord、GenerationJob、Asset                            |
| 交易与治理 | Order、PaymentEvent、AuditLog、OutboxEvent                                         |

```mermaid
erDiagram
  User ||--o{ Membership : belongs
  Workspace ||--o{ Membership : contains
  Workspace ||--o{ Hotel : owns
  Workspace ||--o| CreditAccount : funds
  Workspace ||--o{ Subscription : subscribes
  Plan ||--o{ PlanVersion : versions
  PlanVersion ||--o{ Subscription : defines
  Subscription ||--o{ SubscriptionPeriod : divides
  SubscriptionPeriod ||--o| CreditGrant : issues
  CreditAccount ||--o{ CreditGrant : holds
  CreditGrant ||--o{ CreditLedger : records
  CreditGrant ||--o{ ReservationAllocation : allocates
  CreditReservation ||--o{ ReservationAllocation : splits
  AiRequest ||--o| CreditReservation : reserves
  PlatformModel ||--o{ ModelPriceVersion : prices
  PlatformModel ||--o{ ModelRoute : routes
  Provider ||--o{ ProviderModel : exposes
  ProviderModel ||--o{ ModelRoute : serves
  AiRequest ||--o{ AiAttempt : attempts
  AiAttempt ||--o| UsageRecord : measures
  AiRequest ||--o| GenerationJob : schedules
  GenerationJob ||--o{ Asset : produces
```

## 租户边界

Workspace 是计费和业务数据边界，个人注册自动建一个工作空间。酒店属于工作空间；积分共享账户。消费记录同时保留 actorId。跨工作空间关系使用含 workspaceId 的复合外键，例如 CreditLedger→CreditGrant、ReservationAllocation→冻结与批次、UsageRecord→AiAttempt、Asset→GenerationJob。

复合外键保证关联不串租户，不能替代 API 的成员授权。AiRequest.actorId 外键只保证用户存在，发起请求时仍必须校验有效成员。当前未启用 RLS；平台级渠道与套餐为共享配置。历史记录默认 Restrict，不级联删除账目。

## 不变量

- 用户邮箱入库前 trim + lowercase，数据库再次检查。
- 用户名必填且小写唯一，邮箱可为空。一个工作空间至多一位 OWNER（部分唯一索引），所有权移交使用工作空间行锁和事务。HotelMembership 同时引用酒店/租户及租户成员，不能跨组织赋权。
- EmailVerification 保存有用途/密码摘要/策略版本绑定的验证码 HMAC 和尝试次数；SMTP 密码仅保存认证加密密文，所有开关变更递增 PlatformSettings.authPolicyVersion。
- 同一工作空间只允许一个 ACTIVE/PAST_DUE 订阅（部分唯一索引）。
- 一个订阅同一 startsAt 只能产生一个周期，每个周期只能产生一个发放批次。
- CreditGrant.sourceKey、CreditLedger.operationKey、PaymentEvent(provider,eventId)、OutboxEvent.dedupeKey 保证各自操作幂等。
- 请求幂等范围为工作空间；同 key 不同 payloadHash 的冲突由服务层处理。
- remaining 包含 held；必须 0 ≤ held ≤ remaining ≤ amount。跨表分配之和由计费事务维护，尚无计费实现。
- 缓存 Token 是输入 Token 子集，不能重复计算；缺失实际用量或成本保留 NULL。
- 流水只追加，审计只追加，套餐和价格版本只追加。SQL 触发器阻止 UPDATE/DELETE；数据库超级用户仍有绕过能力，生产必须分离迁移角色与应用角色。
- 套餐权限 JSON、模型能力 JSON、价格 JSON 在模块阶段加入版本化 Zod 校验。当前不应据其直接收费。

## 迁移

202610230001_initial：Prisma 生成的表、枚举、索引和外键。
202610230002_integrity：CHECK、部分唯一索引、不可变触发器。

202610230003_identity：可空邮箱、用户名向前兼容回填、酒店成员/邀请、邮箱挑战、SMTP/平台配置、限流；补充唯一 OWNER、邀请角色和跨组织外键约束。现有账号用户名按 UUID 确定回填，不从邮箱猜测；已存在平台管理员时初始化向导自动关闭。

202610230004_channels：渠道配置版本、待审核模型快照、归档、模型来源/可用性；数据库约束保护正数版本、超时范围、不可用模型及归档渠道不得启用。未增加新表。

后续新增迁移，不修改已投产迁移；变更计费字段时设计前向兼容与回填。Prisma schema 不表达全部 SQL 约束，因此禁止 db push。

## 下一阶段还需落实

账号、会话、SMTP 验证及权限策略已实现，见 docs/IDENTITY.md。后续仍需：找回密码、邮箱变更；用户模型网关与完整计费调用；订阅周期重叠检查和月末锚点算法；发放/冻结/结算事务；Outbox 派发；真实账目对账。
