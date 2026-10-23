# CI 自动检查流程

工作流源文件：`.github/workflows/ci.yml`。每次 push、pull_request 或手动触发。先运行 Ubuntu `verify` 作业，成功后运行 `containers` 作业；任一步失败则后续常规步骤跳过。main 成功后发布 GHCR 镜像，不自动部署服务器。

## 运行顺序

| 顺序 | 检查                                      | 作用                                                   |
| ---- | ----------------------------------------- | ------------------------------------------------------ |
| 1    | 启动 PostgreSQL 17 服务容器，等待健康检查 | 提供临时真实数据库；服务启动失败时尚未检出代码         |
| 2    | 检出代码、安装 Node.js 24 与 pnpm 11.25.0 | 使用项目规定工具链                                     |
| 3    | `pnpm install --frozen-lockfile`          | 按锁文件安装，依赖声明与锁文件不一致则失败             |
| 4    | `pnpm run setup`、`pnpm db:generate`      | 生成本次作业的本地配置与随机密钥，生成 Prisma Client   |
| 5    | `pnpm format:check`、`pnpm db:validate`   | 格式与数据库模型语法检查                               |
| 6    | `pnpm lint`、`pnpm typecheck`             | ESLint 和全部应用 TypeScript 检查                      |
| 7    | `pnpm test`                               | 12 项配置、存储适配器与 API 测试                       |
| 8    | `pnpm test:integration`                   | 7 项真实 PostgreSQL 迁移/约束测试，使用随机独立 schema |
| 9    | `pnpm build`                              | 编译 API/Worker，构建 Next.js 用户端及 Vite 管理后台   |
| 10   | `pnpm db:migrate`                         | 通过 Prisma 正式迁移入口应用两份 SQL 到临时测试库      |
| 11   | 连续两次 `pnpm db:seed`                   | 验证初始化成功且重复执行不报错                         |
| 12   | 安装 Chromium，`pnpm test:e2e`            | 2 项真实浏览器导航测试，启动本地用户端与后台           |

各检查步骤独立命名，便于在 Actions 页面定位。作业最长 20 分钟；浏览器失败时上传 test-results 中的截图/trace，保留 7 天。配置脚本创建的 .env 不上传。

## 当前 21 项测试的含义

- 配置 5 项：开发默认值、COS 必填配置、生产禁用内存存储、错误不泄密、数据库协议。
- 存储 3 项：对象键与路径、内存适配器、模拟 COS SDK 上传及签名参数。
- API 4 项：存活、依赖失败时不就绪、依赖正常时就绪、未实现接口返回 404。此层模拟基础设施服务。
- 数据库 7 项：28 张表、重复发放、负余额/超额冻结、跨租户关联、账本不可改写、流水类型约束、邮箱归一化。
- 浏览器 2 项：首页→注册→登录、后台模块导航。

CI 数据库测试通过 TEST_DATABASE_URL 连接真实 PostgreSQL；本地缺少此变量时改用 PGlite。测试完成只删除自己创建的随机 schema。seed 在独立临时测试数据库 public schema 中验证，不接触生产数据库。

## 暂未覆盖

verify 作业不启动 Redis；后续 containers 作业启动完整 Compose，验证真实 API 就绪、页面与静态资源、后台 API 代理、宿主机端口和 Worker 实际消费心跳，并重复执行编译后的 seed。通过后 main 发布三个 linux/amd64 镜像到 GHCR，附 latest 和完整 SHA 标签；PR 只构建验证。

COS 仍使用模拟 SDK，不访问腾讯云。没有真实 LLM 调用、付费、认证、积分扣费事务或酒店业务测试。登录注册尚为禁用的页面骨架，浏览器测试通过只证明界面流程可导航。没有覆盖率门槛、负载测试或自动部署。完整容器过程见 docs/DOCKER.md。

## Bash 部署入口验证

verify 运行 Bash 语法与 ShellCheck。containers 在原 Compose 冒烟后停止该栈，再从仅有 deploy.sh 的空目录运行 tests/deploy/lifecycle.sh，测试真实部署、重复执行、停止/重启、凭据和数据保持、版本一致性、备份及实际恢复、迁移失败保护与重试、COS 配置和端口冲突。镜像加入 revision 标签用于同版本校验，全部检查完成才发布 GHCR 和部署脚本 artifact。详情见 docs/DEPLOY.md。

## 首次失败的原因与修复

首次运行在 Initialize containers 步骤失败，错误为 `unknown shorthand flag: 'U' in -U`。`services.postgres.options` 原本使用单引号包裹多参数健康检查命令；GitHub runner 的进程参数处理没有按预期将其组成一个参数。现改为折叠 YAML 字符串并使用双引号包裹命令，保留用户和数据库检查。不能据首次失败判断测试代码有问题，因为当时测试全部被跳过。

参考：[GitHub 官方 PostgreSQL 服务容器说明](https://docs.github.com/en/actions/tutorials/use-containerized-services/create-postgresql-service-containers)。
