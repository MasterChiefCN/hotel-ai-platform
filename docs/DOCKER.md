# Docker Compose 与 GHCR

当前版本使用202611170001_initial全新开发安装基线。重新部署须使用新的安装目录、空数据库和新任务队列；从README的全新安装流程开始。

创作记录删除版本新增第十八份迁移、仍为 50 张业务表；只增加删除标记和索引，素材、任务及账务保留。按既有更新顺序停止旧应用，迁移后统一更新 API/Worker/两个前端；用户端镜像已有 public 拷贝步骤，包含四张入口 WebP 配图。无新增基础服务或环境变量，见 VISUAL-FACTORY.md。

**仅支持全新环境部署：本版本重建了数据库基线，旧版工作空间/酒店数据库及数据卷不可复用；不要对旧安装执行 update。后续更新命令仅适用于本基线创建的新安装。**

Linux 服务器可只上传根目录 deploy.sh，由脚本生成运行配置并管理启动、备份更新。详见 [Bash 一键部署](DEPLOY.md)。下文为已有源码目录的直接 Compose 操作。

## 只安装 Docker 即可运行

需要 Docker Engine / Docker Desktop，Compose v2.24 或更新版本。无需在宿主机安装 Node.js、pnpm、PostgreSQL 或 Redis。

在仓库根目录运行：

```sh
docker compose --profile tools run --rm configure
docker compose up -d --build --wait
```

第一条命令使用 Node 容器执行配置脚本，缺少 .env 时创建并生成随机渠道加密密钥，已有文件保留不动。配置容器默认以 UID/GID 1000 运行；Linux 使用其他用户 ID 时，通过 LOCAL_UID、LOCAL_GID 环境变量设置为当前用户的 ID。第二条命令构建并运行全部应用。

默认本地地址：用户端 http://localhost:3000；后台 http://localhost:3001；API 就绪检查 http://localhost:4000/api/v1/health/ready。后台 /api/ 请求通过 Nginx、用户端通过 Next.js 运行时代理转发到 API。首次在用户端 /setup 设置用户名和密码创建平台管理员；默认用户名密码登录注册，后台可选 SMTP 邮件验证。反代时在 .env 设置 WEB_ORIGIN/ADMIN_ORIGIN 为浏览器的完整入口；使用部署脚本时可在向导或 configure 中设置，见 docs/DEPLOY.md。

## 服务和镜像

| 服务     | 镜像 target / GHCR 包             | 作用                               |
| -------- | --------------------------------- | ---------------------------------- |
| postgres | postgres:17.6-alpine              | 持久化数据库                       |
| redis    | redis:7.4.6-alpine                | 缓存和队列                         |
| migrate  | server / hotel-ai-platform-server | 启动前应用 Prisma 迁移，成功后退出 |
| api      | server / hotel-ai-platform-server | NestJS API                         |
| worker   | server / hotel-ai-platform-server | BullMQ Worker                      |
| web      | web / hotel-ai-platform-web       | Next.js standalone                 |
| admin    | admin / hotel-ai-platform-admin   | 非 root Nginx 静态后台和 API 代理  |

PostgreSQL 健康后执行迁移；API、Worker 等待迁移成功及 Redis 健康；两个前端等待 API 就绪。Worker 运行状态不等于业务可用，CI 另外通过真实心跳任务验证消费。启动不会自动执行 seed，也不会调用真实 LLM。

Dockerfile 使用多阶段构建，服务端生产依赖包含 Prisma CLI 以支持迁移；不复制测试工具到服务端运行层。API、Worker 和 Next.js 使用非 root 用户。本地文件在 API/Worker 共享的 storage_data 命名卷（/app/data/storage）；停止/重建容器保留文件，备份时须同时保存该卷与数据库。Next.js 仅在 DOCKER_BUILD=true 的构建中启用 standalone，避免本地 Windows 目录链接权限影响常规开发。

## 使用 GHCR 镜像，免本地构建

main 通过所有测试和 Compose 验证后发布三个镜像，标签为 latest 和 sha-<完整提交 SHA>：

```text
ghcr.io/masterchiefcn/hotel-ai-platform-server:latest
ghcr.io/masterchiefcn/hotel-ai-platform-web:latest
ghcr.io/masterchiefcn/hotel-ai-platform-admin:latest
```

仓库当前私有，镜像默认私有。宿主机先用有 read:packages 权限的 GitHub 凭据登录；令牌经交互密码提示输入，不要写进命令历史或 .env：

```sh
docker login ghcr.io -u MasterChiefCN
docker compose --profile tools run --rm configure
docker compose pull
docker compose up -d --no-build --wait
```

IMAGE_PREFIX 默认 ghcr.io/masterchiefcn/hotel-ai-platform；IMAGE_TAG 默认 latest。为了固定部署版本，在 .env 将 IMAGE_TAG 改为 sha-<完整提交 SHA>，三个包保持同一提交。现阶段镜像平台为 linux/amd64，尚未提供原生 arm64 镜像。

## 配置边界

- .env 用作 Compose 插值；只把明确列出的服务端配置传给 API/Worker，前端不接收 COS 密钥；COS 凭据只从数据库加密配置读取。
- 源码 Compose 默认 APP_ENV=development，存储为本地持久化磁盘。运行的是编译产物；Next.js 自身始终使用 production 模式。
- 生产服务端设 APP_ENV=production 和 CHANNEL_ENCRYPTION_KEY 即可使用本地存储；无需 COS 凭据。COS 在后台保存、测试并启用。
- POSTGRES_PASSWORD 同时用于数据库容器和应用连接串，使用 URL 安全字符，例如随机十六进制串。已有数据库卷不会因为修改此值而自动修改数据库密码。
- WEB_PORT、ADMIN_PORT、API_PUBLISH_PORT 修改对外端口；同时更新 WEB_ORIGIN、ADMIN_ORIGIN。数据库与 Redis 内部地址固定为服务名，覆盖宿主机 .env 中的 localhost 连接串。
- 默认所有宿主机端口绑定 127.0.0.1。后台有平台管理员鉴权；远程预览可用 SSH 隧道，对外部署配置域名和正确的 WEB_ORIGIN/ADMIN_ORIGIN，建议 HTTPS。Cookie 依据外部入口协议设置 Secure，不依据容器内的 HTTP 跳转或 COS 模式推测。
- .dockerignore 排除 .env、密钥配置、Git、node_modules、构建与测试产物；构建和 GHCR 发布都不需要真实 COS 凭据。

## 日常操作

```sh
docker compose ps
docker compose logs -f --tail=100
docker compose exec -T api node scripts/smoke-compose.mjs
docker compose run --rm --no-deps migrate node dist/prisma/seed.js
docker compose down
```

最后一条停止服务并保留命名数据卷。升级前备份数据库；重新 pull/up 会先应用仓库已有迁移，不自动回滚数据库。种子数据命令只建立禁用的套餐模板，可重复运行。

本地编写代码仍可使用 `pnpm infra:up` 仅启动数据库/Redis，再运行 `pnpm dev`；完整 Compose 应用与本地开发进程不要同时占用相同端口。

## 发布流程

CI 的 `verify`、`browser` 与 `containers` 并行执行，覆盖范围见 [CI 检查流程](CI.md)。`containers` 构建并加载三个镜像，单独拉取缺失的 PostgreSQL/Redis 镜像（最多四次，失败间隔 5/10/15 秒），成功后通过 `--pull never` 启动完整 Compose。持续拉取失败仍中止，启动/迁移不会自动重试。执行编译后的 seed 两次，验证页面/JS/CSS、本地文件签名下载、API 就绪、Nginx 代理、宿主机端口以及 Redis→BullMQ→Worker 心跳往返。三个作业都成功后，`publish` 校验 Compose 实测镜像的 ID 和提交 revision，并在 main 发布这些镜像。

所有分支和 PR 都做构建/验证；仅 main 的 push 或 main 上手动触发成功后发布 GHCR。使用 GITHUB_TOKEN 和 packages:write，不额外要求保存 PAT。推送的正是已验证镜像。latest 会随 main 前进，SHA 标签用于定位版本；不会自动更新任何线上服务器。

参考：[Docker 启动顺序](https://docs.docker.com/compose/how-tos/startup-order/)、[GitHub GHCR 发布](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images)。

## 素材库版本升级

第十六份迁移将历史参考图与生成图片统一纳入素材库。升级前先停止旧 API、Worker、用户端和后台，等待旧到期清理/写入退出，再备份、应用迁移并同步更新全部组件。deploy.sh update 已先停止应用；手动/1Panel 更新也须遵循该顺序，不能让旧 Worker 与迁移并行。素材默认 1 GiB，超额不删旧图；检查并取消云端对正常素材前缀的按天强制删除生命周期。公开 CDN 仍不自动刷新。详见 [素材库](MATERIALS.md)。
