# Bash 一键部署

Linux 服务器只需上传 `deploy.sh`，首次配置后由脚本生成 Compose 和环境文件，拉取 GHCR 镜像并启动整个平台。无需 Git、Node.js、pnpm、源码或 Dockerfile。

## 前提和下载

- Linux amd64 的 Docker 主机、Docker Compose v2.24+、Bash 4+。
- Bash、coreutils 和 flock（主流 Linux 通常已提供）；脚本检测缺少项并退出，不自动改系统。
- 同一 Linux 用户有 Docker 和目标目录权限。默认 /opt/hotel-ai，不可写时可指定 --dir。

从私有仓库的 deploy.sh 页面下载脚本并上传服务器，或从成功 CI 的 hotel-ai-deploy-script artifact 下载。匿名 curl 无法下载私有仓库文件。脚本首次运行可放在目标空目录，初始只允许存在 deploy.sh。

```sh
bash deploy.sh
```

默认选择 preview，自动生成随机数据库密码和 64 位渠道加密密钥；现有配置不重新生成。若 GHCR 拉取失败，提示输入用户名与 PAT (classic)，令牌需 read:packages 和相应镜像访问权限。输入隐藏，经 stdin 交给 docker login，不写入项目 .env 或日志。Docker 自身的凭据存储仍由该用户的 Docker 配置管理。

部署成功后打开用户端 `/setup` 网页，填写安装码、用户名和密码创建首位平台管理员。安装码在安装目录 `setup-code.txt`，可通过 SFTP 读取，权限 600，不打印到日志。无需执行管理员创建命令。默认 SMTP 关闭，用户只需用户名密码注册登录；后台可选邮件验证见 [账号与权限说明](IDENTITY.md)。

脚本确认 Docker、权限、架构与端口；生成运行文件；拉取并校验三类镜像属于同一提交；固定为 sha-<完整提交> 本地标签；启动 PostgreSQL/Redis、执行迁移、启动 API/Worker/前端；验证页面资源、后台 API 代理和 Worker 心跳。不会调用真实 LLM。

## 目录与权限

```text
/opt/hotel-ai/
├── compose.yaml          # 脚本内嵌模板生成，无源码路径和 build
├── .env                  # 私密配置，权限 600
├── setup-code.txt        # 首次网页初始化安装码，权限 600
├── deployed-version      # 成功版本、时间和三个镜像 ID
├── backups/              # 更新时的数据库、配置和版本备份
├── .hotel-ai-deploy       # 目录管理标记
└── .deploy.lock          # 并发操作锁
```

目录权限 700。数据库/Redis 使用 Docker 命名卷。部署路径和 Compose 项目名共同决定管理目标，后续命令保持同一 --dir；不要混用不同账号的 docker / sudo docker 登录信息。

默认项目名 hotel-ai-managed，与源码开发栈分开。发现未受管理的配置或目标项目已有 Docker 资源时拒绝覆盖。已有部署丢失 .env 时需恢复原配置，不生成新密码冒险接管旧数据库。

## 常用命令

```sh
bash deploy.sh --dir /opt/hotel-ai
bash deploy.sh status --dir /opt/hotel-ai
bash deploy.sh logs --dir /opt/hotel-ai
bash deploy.sh logs --no-follow --dir /opt/hotel-ai
bash deploy.sh stop --dir /opt/hotel-ai
bash deploy.sh update --dir /opt/hotel-ai
bash deploy.sh update --tag sha-完整提交SHA --dir /opt/hotel-ai
```

重复 deploy 保持成功部署的固定版本；不会因为 latest 更新而自动升级。update 默认查找 latest，也可显式 --tag 固定目标。已有成功部署切换版本必须用 update。stop 停止全部服务，保留配置、容器和数据卷；再次 deploy 启动原版本。status/logs 可与部署操作并行，写操作通过 flock 互斥。

镜像必须具有同一有效 org.opencontainers.image.revision 标签。工作流已为三类镜像加入该标签；早期没有标签的镜像会被拒绝。即使部署 latest，也在启动前解析并固定到同一提交，拒绝发布期间出现的混合版本。

## 更新和失败处理

升级账号模块前，先下载仓库最新版 `deploy.sh` 覆盖原入口，再执行 update。脚本会为不含 SETUP_TOKEN 的旧配置补充网页安装码，并更新内嵌 Compose；已有数据库密码、渠道加密密钥和数据保持不变。不要仅用旧版脚本拉取新镜像。

更新先拉取并检查镜像与端口，然后停止应用写入，使用数据库容器里的 pg_dump 创建 custom 格式备份，并用 pg_restore --list 校验；保存旧 .env、Compose 和 deployed-version。之后执行迁移、启动与验证。成功后才提交新的 .env 和版本记录。

备份保存在 backups/<UTC时间-随机后缀>/database.dump，均限制访问权限。更新期间会有短暂停机。数据库备份失败则终止更新；应用可能已停止，请先诊断，不要删除配置或卷。

迁移/启动后失败时保留 .env.pending、备份和 .failed-version，成功版本记录不变；不会自动降级数据库或启动旧应用。排查日志后使用失败版本明确重试，例如已有部署执行：

```sh
bash deploy.sh status --dir /opt/hotel-ai
bash deploy.sh logs --no-follow --dir /opt/hotel-ai
bash deploy.sh update --tag sha-失败版本SHA --dir /opt/hotel-ai
```

首次安装失败则用 deploy --tag sha-失败版本SHA 重试。脚本不提供自动数据库恢复/删除卷命令。手动恢复需结合迁移情况选择匹配镜像与备份，避免 schema 与应用不兼容。

## 预览与 COS

首次交互可选择 preview 或 cos。preview 使用 development/memory，无需云账号；Next.js 始终运行编译好的 production 产物。cos 模式引导填写地域、含 APPID 的桶名、SecretId、SecretKey 和可选 SecurityToken，服务端设置 production/cos。

密钥输入隐藏；配置不作为 shell 脚本 source。配置值用单引号保存，拒绝换行、单引号和反斜杠等不支持字符，避免读取配置时执行代码。生产 COS 的真实上传仍需另行验证。账号、管理员鉴权和酒店成员授权已实现。

非交互首次部署示例：

```sh
DEPLOY_MODE=preview bash deploy.sh --dir /opt/hotel-ai --non-interactive
```

COS 模式通过 DEPLOY_MODE=cos 与 COS_* 环境变量提供配置；GitHub 登录可用 GHCR_USERNAME/GHCR_TOKEN 环境变量。敏感变量在安全的部署环境中注入，不直接写进 shell 命令历史。

首次也可设置 WEB_PORT、ADMIN_PORT、API_PUBLISH_PORT、WEB_ORIGIN、ADMIN_ORIGIN、IMAGE_PREFIX、IMAGE_TAG。后续以保存的 .env 为准，脚本清除 Compose 进程中的同名外部变量，防止临时环境覆盖已有凭据。--project-name 只在首次配置时指定。--skip-pull 使用已存在的本地应用镜像，用于离线/CI；PostgreSQL/Redis 镜像仍须存在或可拉取。

## 访问

默认绑定服务器 127.0.0.1：用户端 3000、后台 3001、API 4000。后台仅平台管理员可访问，本地预览远程访问使用 SSH 隧道：

```sh
ssh -N -L 3000:127.0.0.1:3000 -L 3001:127.0.0.1:3001 用户名@服务器IP
```

在本机浏览器打开 http://localhost:3000 或 http://localhost:3001。域名/TLS 的反向代理属于后续正式上线配置。

## CI 验证

运行 ShellCheck 和 Bash 语法检查。容器作业在空目录只复制 deploy.sh，真实验证首次部署、重复部署、停止/启动、凭据不变、数据库行保留、缺失/混合镜像拒绝、更新备份及实际恢复到临时测试库、迁移故障后的禁止降级和同版本重试、缺失 COS 配置与端口冲突拒绝。故障注入镜像仅存在于临时 runner，不发布。

验证成功后才发布正常的三个镜像和可下载的 deploy.sh artifact。工作流不会部署到你的服务器。
