# CI 自动检查流程

工作流源文件：`.github/workflows/ci.yml`。每次 push、pull_request 或手动触发。先运行 Ubuntu verify，成功后运行 containers；任一步失败即停止发布。main 成功后发布 GHCR 镜像，不自动部署服务器。

## verify

1. 启动临时 PostgreSQL 17 和 Redis 7 服务，等待健康检查。
2. 检出、安装 Node.js 24 / pnpm 11.25.0，以 frozen lockfile 安装依赖。
3. 初始化测试配置与随机密钥，生成 Prisma Client；检查格式、Bash 语法和 ShellCheck。
4. 校验 Prisma 模型、ESLint 和全部应用 TypeScript。
5. `pnpm test`：48 项配置、存储、密码/加密、健康 API、自然月边界和整数金额测试。
6. `pnpm test:integration`：87 项（本机无 TEST_REDIS_URL 时 1 项跳过），执行六份迁移，验证 31 张表、账本与余额约束、真实 Prisma/HTTP 注册登录、SMTP 投递、两种认证模式、会话吊销、后台守卫、普通用户/管理员授权及撤销、公告发布与展示窗口、删除接口不可用和跨用户账本关联拒绝。
7. `pnpm build`：编译 API/Worker、Next.js 和 Vite 后台。
8. 通过 Prisma 正式迁移入口应用两份基线与追加计费、存储、公告、生成 SQL 到临时 public schema；连续两次 seed，验证幂等。
9. 安装 Chromium，`pnpm test:e2e` 执行 10 项浏览器纵向流程：网页初始化与后台隔离、公告发布与控制台展示、渠道同步/模型配置/连接测试/路由/价格、设备会话退出、套餐上架/申请/收款/余额流水/支付占位、用户端官网/公开价格/功能占位/手机导航与确认窗口、后台导航/模块地址/响应式与弹窗、本地/COS 配置测试开关、后台 SMTP 配置及邮件注册登录。

CI 共 145 项测试；本机无 Redis 时为 144 项通过、1 项跳过。集成测试和浏览器测试各自使用随机独立 schema；结束只删除本次 schema。未配置 TEST_DATABASE_URL 时，本地使用 PGlite（身份测试通过 PGlite Socket 连接真实 Prisma）。浏览器测试启动独立 API、本机 SMTP 收件箱和两个前端，不需要真实邮件服务或 Redis；独立 Redis/BullMQ 集成项由 TEST_REDIS_URL 启用。首次安装测试有依赖顺序，不在同一数据库上自动重试。

浏览器失败时上传 test-results 的截图/trace，保留 7 天，仅含临时账号和本地测试邮件；不上传 `.env` 或真实配置。verify 最长 20 分钟。

浏览器切换账号或前后台入口前，统一等待登出 POST 成功和登录表单可见。公告流程会主动挂起一次真实登出请求，验证等待期间仍停留在原账号且退出按钮禁用，再释放请求继续导航，防止慢响应时请求被跳转中断。

新增渠道覆盖：认证加密与轮换、同步差异确认、模型消失/恢复、过期结果与撤销管理员竞态、能力匹配、文本/图片协议、费用确认、价格并发与不可变历史；本地 HTTP 上游模拟协议，出站单独验证 DNS 固定、内网拦截、重定向、大小、超时与脱敏。真实付费测试仅显式运行 pnpm test:live:channel，不放入普通 CI。

新增反代边界：无安装码并发初始化、生产配置内网 HTTP/IP/端口、HTTPS 在反代终止后的 Secure Cookie、严格来源与伪造转发头拒绝。

新增 21 项计费集成覆盖：套餐不可变版本、订单快照、人工收款与退款幂等、并发冻结防超支、跨批次结算、自然月/闰年/跨年与未来额度隔离、维护停机仍拒绝过期消费、未知结果保留冻结与跨月释放立即作废、退款本期/下期及管理员会话撤销。CI 真实 PostgreSQL 使用多连接验证；本机 PGlite 仅单连接事务。

新增存储覆盖：本地文件跨实例读取、签名篡改/到期、路径和符号链接拒绝；COS 私有 ACL 与读写清理；配置加密、乐观版本、未测试不能启用、管理员撤销及网络期间配置变化；浏览器默认本地、密码确认、COS 测试/启停及窄屏配置。COS 请求全部模拟，不会调用腾讯云。

新增生成覆盖：缓存 Token 计价与取整、SSE 分块、安全下载、真实 HTTP 文本/图片成功、重复提交与并发执行、图片 Outbox 重派发、超时/坏用量/截断/超预算、会话撤销、配置与价格变化、进程恢复、私有素材和模拟 COS、存储故障及密码确认的人工核对。CI 使用独立 Redis 队列运行 Outbox → BullMQ → 执行核心 → 素材/结算流程，队列随机命名并在测试后清理；不启用生产私网绕过开关。

## containers 与 GHCR

verify 成功后构建并加载 server、web、admin 三个 linux/amd64 镜像，标注完整提交 revision，使用 Buildx 缓存。

- 启动全部 Compose 服务，等待 PostgreSQL/Redis、迁移成功和应用健康；编译后的 seed 执行两次。
- `smoke-compose.mjs` 检查页面/静态资源、两个前端 API 代理、本地签名文件字节及安全响应头、未认证请求拒绝、Redis → BullMQ → Worker 心跳。
- `smoke-identity.mjs` 只在临时 Compose 数据库中创建测试管理员和两个普通用户，通过编译后的 API 与两个真实前端代理验证账号权限、渠道目录、月度套餐申请/人工收款幂等/余额流水、微信支付 501 占位及跨用户积分隔离。不调用外部模型或支付；部署脚本不会自动创建测试账号。
- 停止源码栈，从只有 deploy.sh 的空目录运行真实部署生命周期：初始部署、重复部署、停止/重启、配置/凭据/数据持久化、版本一致性、备份和实际恢复、迁移失败/恢复、默认无 COS 启动、文件卷持久化/归档恢复、端口冲突，以及配置外部域名/IP 后通过真实前端代理校验来源与 Cookie。
- 全通过才上传部署脚本 artifact，并以 GITHUB_TOKEN 发布 main 的 sha-完整提交 与 latest 标签。PR/其他分支只构建验证，不推送镜像。没有服务器自动更新。

失败上传容器日志与部署测试输出，保留 7 天；不上传配置/数据库备份。最后始终清理容器。完整运行方式见 docs/DOCKER.md 和 docs/DEPLOY.md。

## 范围

COS 使用模拟 SDK，不访问腾讯云；SMTP 使用本机协议，不投递外部邮箱；普通 CI 不调用真实 LLM、图片或支付渠道。文本/图片生成、实际用量计价、私有素材和超时核对已实现；微信支付、供应商账单自动拉取、OTA、负载测试和覆盖率门槛待实现。

## CI 失败记录

早期运行在容器初始化失败，`unknown shorthand flag: 'U' in -U`。PostgreSQL `options` 健康检查单引号被 GitHub runner 参数解析拆开，测试未运行。已改为折叠 YAML + 双引号参数；不能据该失败判断业务测试有问题。[GitHub PostgreSQL 服务说明](https://docs.github.com/en/actions/tutorials/use-containerized-services/create-postgresql-service-containers)。

2026-10-24 的 [公告提交检查](https://github.com/MasterChiefCN/hotel-ai-platform/actions/runs/40046985290) 在公告浏览器流程超时：点击退出后立即跳转后台，登出未完成，后台仍识别为普通用户，登录表单因此不存在。已统一等待真实登出完成，并补充上述挂起请求的回归场景。
