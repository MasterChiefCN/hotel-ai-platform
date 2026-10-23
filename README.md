# Hotel AI Platform

面向酒店管理者与从业者的 AI SaaS 基础工程。此仓库交付 Phase 0：可构建的四个应用、数据库迁移、COS 适配器、测试与开发约定。账号、模型网关和积分业务将在后续阶段实现。

## 先看哪里

- [Codex 开发约定](AGENTS.md)
- [架构与模块边界](docs/ARCHITECTURE.md)
- [数据库与 ER 图](docs/DATABASE.md)
- [积分与订阅规则](docs/BILLING.md)
- [COS 接入](docs/COS.md)
- [实施顺序和验收](docs/ROADMAP.md)
- [当前验证结果](docs/STATUS.md)
- [CI 检查流程与覆盖范围](docs/CI.md)
- [Docker Compose 运行与 GHCR 镜像](docs/DOCKER.md)
- [Bash 一键部署到 Linux](docs/DEPLOY.md)

## Linux 服务器一键部署

下载根目录 deploy.sh，上传到安装了 Docker/Compose 的 Linux amd64 服务器，执行：

```sh
bash deploy.sh
```

脚本交互配置、自动生成密码与运行文件、拉取镜像并检查服务；以后用 status、logs、stop、update 管理。服务器无需源码、Git 或 Node.js。目录、COS、更新备份和非交互参数见 [一键部署说明](docs/DEPLOY.md)。

## Docker Compose 快速运行

只需 Docker 和 Compose v2.24+，在仓库根目录执行：

```sh
docker compose --profile tools run --rm configure
docker compose up -d --build --wait
```

这会创建本地配置、构建镜像并启动用户端（3000）、后台（3001）、API（4000）、Worker、PostgreSQL 和 Redis，数据库迁移先于应用启动。所有端口默认仅绑定本机；默认使用开发环境和内存存储，无需 COS 凭据。镜像拉取运行、配置和升级见 [Docker 说明](docs/DOCKER.md)。

## 环境

Node.js 24 LTS、pnpm 11.25.0、Docker Desktop（启用 Compose）。Windows、macOS 和 Linux 使用相同 pnpm 命令。此项目锁定 Prisma 6.19.3 与 NestJS 11 等稳定基线，后续升级作为独立任务处理。

```sh
pnpm install
pnpm run setup
pnpm run doctor
pnpm infra:up
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm dev
```

`pnpm run setup` 是项目脚本；请保留 `run`，以区别 pnpm 自带的 setup 命令。该脚本只在缺失时创建 .env 并生成随机加密密钥。默认 STORAGE_DRIVER=memory，无需云账号即可开发。不要把此 .env 用作生产配置。

| 入口         | 地址                                      |
| ------------ | ----------------------------------------- |
| 用户端       | http://localhost:3000                     |
| 本地后台     | http://localhost:3001                     |
| API 存活     | http://localhost:4000/api/v1/health/live  |
| API 就绪     | http://localhost:4000/api/v1/health/ready |
| 开发 OpenAPI | http://localhost:4000/api/docs            |

用户端登录/注册按钮暂时禁用；后台只展示模块入口，不提供管理员会话或业务操作。存活接口不依赖基础设施，就绪接口检查 PostgreSQL 和 Redis；COS 按需接入，不阻塞平台登录。

## 常用命令

```sh
pnpm dev:api
pnpm dev:worker
pnpm dev:web
pnpm dev:admin
pnpm check
pnpm exec playwright install chromium
pnpm test:e2e
pnpm format:check
```

`pnpm check` 包含模型校验、ESLint、类型检查、单元/API/数据库测试与生产构建。数据库测试默认在内存 PostgreSQL（PGlite）执行完整迁移；设置 TEST_DATABASE_URL 后使用真实 PostgreSQL 的随机独立 schema，测试结束仅删除该 schema。真实数据库账号需要建 schema 权限，请使用专用测试数据库。

## 数据库修改

```sh
pnpm db:migrate:dev --name describe_change
pnpm db:generate
pnpm test:integration
```

应用已有迁移使用 `pnpm db:migrate`。修改前先阅读 docs/DATABASE.md；自定义 CHECK、部分唯一索引及不可变触发器不能丢失。`db:seed` 可重复执行，只创建禁用的套餐模板，不创建默认管理员。

## 构建后运行

```sh
node --env-file=.env dist/apps/api/src/main.js
node --env-file=.env dist/apps/worker/src/main.js
pnpm --filter @hotel/web start
```

后台静态产物位于 apps/admin/dist。Compose 现在包含完整应用运行环境；对外部署前仍需先完成身份与权限模块，配置 TLS、生产密钥、私有 COS 和备份。

## 从 Codex 继续开发

把此目录作为 Codex 项目打开。建议第一条任务：

> 阅读 AGENTS.md、docs/STATUS.md、docs/ROADMAP.md，实施 Phase 1 账号与权限模块，完成邮箱密码注册、登录、登出、会话吊销、自动创建个人工作空间、管理员接口守卫；接通现有用户页面，运行规定测试并更新状态文档。

若本机没有 Docker，仍可执行 `pnpm test`、`pnpm test:integration`、`pnpm build` 和前端开发；API 就绪与 Worker 需要真实 PostgreSQL/Redis。
