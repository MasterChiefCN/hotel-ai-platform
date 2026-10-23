# 当前状态

日期：2026-10-23。阶段：Phase 0 基础工程已建立，下一步 Phase 1 账号与权限。

## 已交付

- pnpm 工作区：用户端 Next.js、后台 React/Vite/Ant Design、NestJS API、BullMQ Worker。
- AGENTS.md、架构、数据库、积分规则、COS 配置、阶段路线与开发说明。
- PostgreSQL 28 张表的 Prisma 模型及两份可执行迁移。跨租户复合外键、非负余额、唯一发放来源、唯一有效订阅、账本与版本不可改写约束。
- 服务端 COS 适配器及无凭据开发用内存适配器，启动时环境变量校验。没有公开存储接口。
- 本地 PostgreSQL/Redis Compose、随机本地密钥初始化脚本、环境检查脚本、Git 忽略规则与编辑器配置。
- Vitest 单元/API 测试、完整 SQL 迁移集成测试、Playwright 浏览器测试、GitHub Actions 配置。
- 多阶段 Dockerfile、完整 Compose、GHCR 构建发布与真实 Worker 心跳冒烟；运行说明见 docs/DOCKER.md。云端构建与发布结果以当前提交的 Actions 为准。
- deploy.sh 一键部署入口：交互配置、GHCR 登录、版本一致性、启动检查、凭据保留、更新备份和失败重试保护。新增 ShellCheck 与真实部署生命周期 CI，见 docs/DEPLOY.md；云端结果以当前提交的 Actions 为准。
- 独立 Git 仓库已初始化；项目仓库为 [MasterChiefCN/hotel-ai-platform](https://github.com/MasterChiefCN/hotel-ai-platform)。

## 本机已验证

| 检查                               | 结果                                       |
| ---------------------------------- | ------------------------------------------ |
| pnpm install                       | 成功，锁文件已生成                         |
| pnpm run setup                     | 成功，创建被 Git 忽略的本地 .env           |
| Prisma Client 生成与 schema 校验   | 通过                                       |
| ESLint、TypeScript                 | 通过                                       |
| 单元/API 测试                      | 12 项通过                                  |
| PGlite 数据库集成测试              | 7 项通过，执行两份迁移，验证全部 28 张表   |
| 用户端、后台、API、Worker 生产构建 | 通过                                       |
| Playwright Chromium                | 2 项通过，检查首页→注册→登录与后台模块导航 |
| 实际 API 启动                      | 通过，存活 200、开发 OpenAPI 200           |
| 无数据库/Redis 时就绪状态          | 正确返回 503                               |

数据库测试覆盖：迁移建表、重复发放拒绝、负余额/超额冻结拒绝、跨工作空间账本关联拒绝、账本禁止更新删除、无效流水变化拒绝、邮箱归一化约束。

## 环境限制与待验证

- 首次 GitHub CI 因 PostgreSQL 健康检查命令引号问题在容器初始化阶段失败，测试尚未执行。已修正命令参数并将各项检查拆为独立步骤；运行结果见 Actions，具体流程见 docs/CI.md。

- 当前机器未检测到 Docker，因此完整容器构建和联调通过云端 containers 作业执行。此前 verify 已通过真实 PostgreSQL、迁移、两次 seed 及浏览器测试；新增 containers 会检查 Redis、Worker、全部应用和 GHCR 发布，结果以 [GitHub Actions](https://github.com/MasterChiefCN/hotel-ai-platform/actions) 为准。
- 未提供腾讯云凭据，COS 已通过模拟 SDK 单元测试，尚未进行真实云上传/签名下载/删除。
- 模型渠道尚未实现，没有调用真实 LLM 或产生上游费用。
- 后台初始包约 651 kB（gzip 约 208 kB），构建给出体积提示；后续模块按路由懒加载。此提示不影响基础构建。

## 业务状态

注册/登录页面为明确禁用的界面骨架；后台模块为导航占位。身份认证、会话守卫、模型同步、价格配置、订阅发放、扣费事务、图片任务、Outbox 派发、支付、邮件与酒店工具均待实现。表设计和适配接口不代表这些功能已经上线。

继续开发请从 docs/ROADMAP.md 的 Phase 1 开始。
