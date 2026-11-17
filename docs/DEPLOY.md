# Bash 一键部署

当前版本使用202611170001_initial全新开发安装基线。重新部署须使用新的安装目录、空数据库和新任务队列；从README的全新安装流程开始。

本次创作记录删除更新需要第十八份迁移 202610270001_visual_history_deletion；保留前十七份迁移。升级先停旧 API/Worker 和两个前端，应用全部十八份迁移后统一更新；初始化十个用途模板，保留原请求、图片、价格与账本。入口配图随用户端静态资源发布，不依赖用户侧图片生成调用。详见 VISUAL-FACTORY.md。

**仅支持全新环境部署：本版本重建了数据库基线，旧版工作空间/酒店数据库及数据卷不可复用；不要对旧安装执行 update。后续更新命令仅适用于本基线创建的新安装。**

Linux 服务器只需上传 `deploy.sh`，首次配置后由脚本生成 Compose 和环境文件，拉取 GHCR 镜像并启动整个平台。无需 Git、Node.js、pnpm、源码或 Dockerfile。

## 前提和下载

- Linux amd64 的 Docker 主机、Docker Compose v2.24+、Bash 4+。
- Bash、coreutils 和 flock（主流 Linux 通常已提供）；脚本检测缺少项并退出，不自动改系统。
- 同一 Linux 用户有 Docker 和目标目录权限。默认 /opt/hotel-ai，不可写时可指定 --dir。

从私有仓库的 deploy.sh 页面下载脚本并上传服务器，或从成功 CI 的 hotel-ai-deploy-script artifact 下载。匿名 curl 无法下载私有仓库文件。脚本首次运行可放在目标空目录，初始只允许存在 deploy.sh。

```sh
bash deploy.sh
```

默认使用 production 与本地持久化存储，自动生成随机数据库密码和 64 位渠道加密密钥；现有配置不重新生成。若 GHCR 拉取失败，提示输入用户名与 PAT (classic)，令牌需 read:packages 和相应镜像访问权限。输入隐藏，经 stdin 交给 docker login，不写入项目 .env 或日志。Docker 自身的凭据存储仍由该用户的 Docker 配置管理。

部署时向导会询问用户端、后台的浏览器访问地址，填写实际的协议、域名或 IP、端口。部署后打开用户端 `/setup`，仅设置用户名和密码创建首位平台管理员；初始化完成后入口关闭。默认 SMTP 关闭，后台可选邮件验证见 [账号与权限说明](IDENTITY.md)。

脚本确认 Docker、权限、架构与端口；生成运行文件；拉取并校验三类镜像属于同一提交；固定为 sha-<完整提交> 本地标签；启动 PostgreSQL/Redis、执行迁移、启动 API/Worker/前端；验证页面资源、后台 API 代理和 Worker 心跳。不会调用真实 LLM。

## 目录与权限

```text
/opt/hotel-ai/
├── compose.yaml          # 脚本内嵌模板生成，无源码路径和 build
├── .env                  # 私密配置，权限 600
├── deployed-version      # 成功版本、时间和三个镜像 ID
├── backups/              # 更新时的数据库、本地文件、配置和版本备份
├── .hotel-ai-deploy       # 目录管理标记
└── .deploy.lock          # 并发操作锁
```

目录权限 700。数据库、Redis、本地文件使用 Docker 命名卷；API/Worker 共用 storage_data 文件卷。部署路径和 Compose 项目名共同决定管理目标，后续命令保持同一 --dir；不要混用不同账号的 docker / sudo docker 登录信息。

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

对于本基线创建的新安装，升级前先下载仓库最新版 `deploy.sh` 覆盖原入口，再执行 update；可以同时通过 --web-origin / --admin-origin 修正外部入口。已有数据库密码、加密密钥、账号和数据保留，已初始化的平台不会再次开放管理员创建。

更新先拉取并检查镜像与端口，然后停止应用写入，使用数据库容器里的 pg_dump 创建 custom 格式备份，并用 pg_restore --list 校验；保存旧 .env、Compose 和 deployed-version，并归档已有本地存储卷到 local-storage.tar.gz。卷列表必须完整读取后再判断是否存在 storage_data，查询失败直接终止，不能被当作无文件卷跳过备份。之后执行迁移、启动与验证。成功后才提交新的 .env 和版本记录。

备份保存在 backups/<UTC时间-随机后缀>/database.dump，均限制访问权限。更新期间会有短暂停机。数据库或本地文件备份失败则终止更新；应用可能已停止，请先诊断，不要删除配置或卷。

迁移/启动后失败时保留 .env.pending、备份和 .failed-version，成功版本记录不变；不会自动降级数据库或启动旧应用。排查日志后使用失败版本明确重试，例如已有部署执行：

```sh
bash deploy.sh status --dir /opt/hotel-ai
bash deploy.sh logs --no-follow --dir /opt/hotel-ai
bash deploy.sh update --tag sha-失败版本SHA --dir /opt/hotel-ai
```

首次安装失败则用 deploy --tag sha-失败版本SHA 重试。脚本不提供自动数据库恢复/删除卷命令。手动恢复需结合迁移情况选择匹配镜像与备份，避免 schema 与应用不兼容。

## 默认本地存储与可选 COS

部署时不再选择存储方式，也不填写腾讯云凭据。首次部署默认本地存储，production 模式不依赖 COS；Next.js 始终运行编译好的 production 产物。管理员部署完成后进入「系统设置 → 文件存储」，保存 COS 配置、通过连接测试后开启；关闭即回到本地，已有文件不迁移或删除。见 [存储说明](COS.md)。

非交互首次部署：

```sh
bash deploy.sh --dir /opt/hotel-ai --non-interactive
```

GitHub 登录可用 GHCR_USERNAME/GHCR_TOKEN 注入。配置不作为 shell 脚本 source，拒绝换行、单引号和反斜杠。旧 .env 中的存储模式及 COS 字段在下次保存时移除，不自动导入云凭据；原数据库和加密主密钥保留。

首次也可设置 WEB_PORT、ADMIN_PORT、API_PUBLISH_PORT、WEB_ORIGIN、ADMIN_ORIGIN、IMAGE_PREFIX、IMAGE_TAG。后续以保存的 .env 为准，脚本清除 Compose 进程中的同名外部变量，防止临时环境覆盖已有凭据。--project-name 只在首次配置时指定。--skip-pull 使用已存在的本地应用镜像，用于离线/CI；PostgreSQL/Redis 镜像仍须存在或可拉取。

## 访问

### 部署时配置域名或内网 IP

首次运行 `bash deploy.sh` 会交互询问两个入口；也可以传入参数：

```sh
bash deploy.sh --web-origin https://hotel.example.com --admin-origin https://admin.example.com
```

入口必须与浏览器地址栏一致，只填写 `协议://域名或IP[:端口]`，不要填写 `/setup`、用户名密码、查询参数或通配符。端口是反代对外端口，可能与容器端口不同。例如用户端实际为 `http://192.168.200.200:1000/setup` 时，填写 `http://192.168.200.200:1000`。

已有安装升级并修改入口：

```sh
bash deploy.sh update --dir /opt/hotel-ai --web-origin http://192.168.200.200:1000 --admin-origin https://admin.example.com
```

后台地址替换为你的实际地址。以后只调整域名、协议或端口，不升级镜像时使用：

```sh
bash deploy.sh configure --dir /opt/hotel-ai
# 或者不交互：
bash deploy.sh configure --dir /opt/hotel-ai --non-interactive --web-origin https://hotel.example.com --admin-origin https://admin.example.com
```

configure 保存原配置备份，更新 WEB_ORIGIN/ADMIN_ORIGIN，重建受影响容器并检查健康；保留镜像版本、密码和数据，不执行数据库迁移。若此前升级失败，先处理失败版本再配置入口。初始环境变量仍受支持；已有安装不要只临时 export WEB_ORIGIN，因为后续默认使用保存的 .env。

### 1Panel / Nginx 反代

用户端站点整站反代到 `http://127.0.0.1:3000`，后台站点整站反代到 `http://127.0.0.1:3001`。两个前端自带 `/api/v1` 代理，无需再把 `/api` 单独转到 4000。以用户端为例：

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

后台对应端口为 3001。不要把 Origin 请求头改成 127.0.0.1 或容器域名；保留 Cookie/Set-Cookie，不缓存 `/api/` 响应。TLS 证书及 DNS 解析仍在现有反代/域名服务中配置，部署脚本不修改 DNS。

来源校验比较配置的精确 Origin，与访问者是否来自 127.0.0.1 无关。HTTP 内网入口使用普通 Cookie；HTTPS 入口即使反代到内部 HTTP，仍使用 Secure Cookie。用户端和后台应各自按实际入口配置，不能用容器内部 URL 代替。错误信息会区分入口不在白名单与 CSRF Cookie 缺失；更新后刷新页面，必要时清理旧站点 Cookie。

默认绑定服务器 127.0.0.1：用户端 3000、后台 3001、API 4000。后台仅平台管理员可访问，本地预览远程访问使用 SSH 隧道：

```sh
ssh -N -L 3000:127.0.0.1:3000 -L 3001:127.0.0.1:3001 用户名@服务器IP
```

在本机浏览器打开 http://localhost:3000 或 http://localhost:3001。域名/TLS 的反向代理属于后续正式上线配置。

## CI 验证

运行 ShellCheck 和 Bash 语法检查。容器作业在空目录只复制 deploy.sh，真实验证首次部署、重复部署、停止/启动、凭据不变、数据库行保留、缺失/混合镜像拒绝、更新备份及实际恢复到临时测试库、迁移故障后的禁止降级和同版本重试、无 COS 默认启动、共享文件卷停启/升级持久化、本地文件备份恢复与端口冲突拒绝。故障注入镜像仅存在于临时 runner，不发布。

API 重建后，前端代理可能暂存旧容器 IP。部署验证会最多等待 30 秒，通过两个前端的只读就绪接口确认连接恢复；只对网络错误和 502/503/504 等暂时不可用状态等待，永久错误及超时仍失败。不会重试写操作或模型请求，后续来源、Cookie 与 CSRF 校验保持严格。

验证成功后才发布正常的三个镜像和可下载的 deploy.sh artifact。工作流不会部署到你的服务器。

图片上传：应用与页面限制单张文件为 10 MiB，内置后台 Nginx 对图片上传接口放行 11 MiB 请求体，为 multipart 包装预留空间；普通接口沿用默认上限。外层 1Panel/Nginx/网关也须为实际使用的上传接口放行至少 11 MiB：`POST /api/v1/generations/references`、`POST /api/v1/materials`、`POST /api/v1/admin/announcements/assets`、`POST /api/v1/admin/ota/rule-assets`、`POST /api/v1/admin/visual-factory/templates/:id/covers/:slot`（slot 为 before 或 after）。API/Worker 共用原本地文件卷或 COS；后台启用模型图片输入、配置图片编辑价格，详见 REFERENCE-IMAGES.md。

## 微信登录回调

微信网站应用登录为后台可选配置，与 Native 支付独立。应用第十一份迁移并同步更新 API/用户端/后台后，在“第三方登录”保存凭据、完成真实扫码测试再启用。WEB_ORIGIN 必须为开放平台允许的实际 HTTPS 公网域名；复制只读回调地址并配置开放平台回调域。外层 Nginx/1Panel 应对 /api/v1/auth/wechat/callback 关闭访问日志或去除查询串，避免记录 code/state；不缓存该路径，保留 303 Location 和 Set-Cookie。后台和用户端可使用不同域名，测试通过单次 fragment 票据认领，不能跨域复制正式登录 Cookie。详见 WECHAT-LOGIN.md。

## 素材库版本升级

第十六份迁移将历史参考图与生成图片统一纳入素材库。升级前先停止旧 API、Worker、用户端和后台，等待旧到期清理/写入退出，再备份、应用迁移并同步更新全部组件。deploy.sh update 已先停止应用；手动/1Panel 更新也须遵循该顺序，不能让旧 Worker 与迁移并行。素材默认 1 GiB，超额不删旧图；检查并取消云端对正常素材前缀的按天强制删除生命周期。公开 CDN 仍不自动刷新。详见 [素材库](MATERIALS.md)。
