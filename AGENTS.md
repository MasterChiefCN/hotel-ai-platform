# Hotel AI Platform 开发约定

## 项目目标与当前阶段

面向酒店管理者和从业者的 AI SaaS。技术基线：TypeScript、Next.js 用户端、React/Vite/Ant Design 后台、NestJS API、BullMQ Worker、PostgreSQL、Redis、腾讯云 COS。
当前为 Phase 0 基础工程。后续范围与验收见 `docs/ROADMAP.md`；完成情况和已验证命令见 `docs/STATUS.md`。用户当次指令优先于本文件。

## 开始工作

- 先读 README.md、docs/STATUS.md、目标模块代码；涉及数据库或计费时读 docs/DATABASE.md、docs/BILLING.md。
- 在既定模块范围内推进，完成可验收的纵向流程；未实现功能明确标记，不用模拟成功响应冒充业务功能。
- 例行本地编辑、测试、迁移文件生成无需再次确认。不得自动运行生产迁移或使用真实付费接口；除非用户授权这些操作。
- 默认单代理工作；只有用户明确要求时再委派子代理。
- 新增依赖先确认已有工具是否足够，采用稳定版本并更新锁文件。不要因存在新主版本就进行无关升级。

## 目录与依赖

- apps/web：用户界面；apps/admin：平台后台。两者不能直接连接数据库、Redis、COS 或模型供应商。
- apps/api：唯一业务 API 入口，认证和授权以服务端为准。模块放在 src/modules/<name>。
- apps/worker：异步任务执行器，复用业务服务，不复制扣费规则。
- packages：共享配置、数据库工厂、存储适配器、协议类型。禁止前端导入包含秘密值的服务端包。
- prisma：模型和有序迁移；SQL 约束/触发器也是设计的一部分。
- 文档用中文，代码与标识用英文。启用 TypeScript strict，避免 any、隐式金额转换。

## 数据、租户与计费约束

- 每个业务操作校验 workspaceId 和当前成员权限，跨租户 ID 必须拒绝。COS 前缀不是授权边界。
- 积分以 BigInt 最小单位保存；外部 JSON 中序列化成十进制字符串。金额用整数最小货币单位或 Decimal，禁止浮点金额。
- CreditGrant.remaining 包含 held；可用额度 = remaining-held，仅 validFrom <= now < expiresAt 的批次可用。
- 冻结/结算必须短事务、行锁/条件更新、幂等键；网络调用不得放进数据库事务。
- 账本、审计、价格版本、套餐版本不可改写。修正用新版本或补偿分录。不得删除触发器以绕过失败测试。
- 模型业务请求与上游尝试分开，超时未知不能盲目重试。缺失 usage 不等于免费。
- 订阅按原始锚定日每月发放，到期余额失效；年付也按月发放。取消续费与立即终止分开。
- 禁止用 prisma db push 替代迁移。新增迁移同时补数据库约束测试，不改写已发布迁移。
- 初期使用应用层租户权限和复合外键，尚未启用 RLS，不能将数据库模型当作完整权限系统。

## 安全与外部服务

- 秘密值只在服务端环境变量或密钥服务中。禁止提交 .env、渠道明文 Key、Cookie、住客个人信息。
- 渠道 Key 使用带认证加密并存储密钥版本；禁止明文落表。Base URL 需要 SSRF 防护。
- COS 使用私有桶，访问前校验素材归属后发放短期签名 URL；永久密钥不下发浏览器。
- 默认测试使用内存适配器或模拟 SDK。真实 COS/LLM 冒烟测试单独显式触发，不放入普通测试。
- 默认不记录完整提示词、生成内容或支付原始报文；日志必须脱敏。
- 未接入管理员认证前，后台仅在回环地址本地运行。
- Docker 运行与发布规则见 docs/DOCKER.md；镜像构建不得包含 .env 或真实云密钥。保留启动迁移依赖和健康检查；main 仅在全部测试及 Compose 冒烟通过后发布 GHCR。API/Worker 共用 server 镜像，frontend 镜像不能包含服务端配置。

## 验证与交付

- 首次：pnpm install、pnpm run setup、pnpm db:generate。
- 标准：pnpm check。界面修改再跑 pnpm test:e2e；格式检查 pnpm format:check。
- 数据库测试无 Docker 时使用 PGlite；CI 通过 TEST_DATABASE_URL 使用真实 PostgreSQL 独立 schema。不可对生产库运行测试。
- 认证模块必须覆盖重复注册、密码哈希、会话吊销、越权；计费模块必须覆盖并发冻结、重复回调、周期边界、超时核对和退款。
- 测试用行为和结果验证边界，不写只复制实现的测试。受环境限制未运行的检查必须明确说明。
- 修改设计或范围时更新对应 docs 文件；阶段完成后更新 STATUS.md，区分已实现、已验证和待实现。
