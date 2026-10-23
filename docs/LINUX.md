# Linux 服务器：仅一份 Compose 文件启动

服务器只需要 Docker Engine 和 Compose v2.24+，本版镜像为 linux/amd64。无需 Git、Node.js、pnpm、源码、Dockerfile、挂载目录或 .env 文件。部署清单为仓库根目录 `compose.ghcr.yaml`；现有 `compose.yaml` 用于有源码的构建/开发。

## 1. 准备文件和登录

在自己的浏览器中打开仓库的 compose.ghcr.yaml，下载后上传到服务器一个空目录，重命名为 compose.yaml。私有仓库的 raw 地址不能匿名 curl 下载；可以通过浏览器下载后 scp 上传。目录名示例：hotel-ai。

使用有 Docker 权限的同一 Linux 用户执行：

```sh
cd hotel-ai
docker compose version
docker login ghcr.io -u MasterChiefCN
```

GHCR 密码提示处填写有 read:packages 权限且能访问这些镜像的 GitHub PAT (classic)，不是 GitHub 登录密码。登录信息保存到该用户的 Docker 配置中。不要交替使用 docker 与 sudo docker，否则可能读取不同用户的登录信息。

## 2. 在 Compose 文件里填写配置

用容器生成两组随机值，不依赖宿主机 openssl 或 Node.js：

```sh
docker run --rm node:24-bookworm-slim node -e 'const c=require("node:crypto");console.log("POSTGRES_PASSWORD="+c.randomBytes(24).toString("hex"));console.log("CHANNEL_ENCRYPTION_KEY="+c.randomBytes(32).toString("hex"));'
```

编辑 compose.yaml 头部两个字段，保留 YAML 锚点名，将整个插值表达式替换为生成的值。例如：

```yaml
x-postgres-password: &postgres-password '粘贴生成的48位十六进制密码'
x-channel-encryption-key: &channel-encryption-key '粘贴生成的64位十六进制密钥'
```

中文说明必须替换为真实随机值。密码选择十六进制字符，避免连接串转义问题。锚点自动将密码与密钥传给相应服务，无需修改多个位置，也无需 .env。

```sh
chmod 600 compose.yaml
docker compose config --quiet
docker compose pull
docker compose up -d --wait --wait-timeout 180
docker compose ps -a
```

PostgreSQL 和 Redis 就绪、迁移成功后启动 API、Worker、用户端和后台。migrate 显示 Exited (0) 是正常结果。数据保存在 Docker 命名卷。不要分享不带 --quiet 的 config 输出，渲染后的配置包含秘密值。

## 3. 访问

默认端口只绑定服务器 127.0.0.1。服务器本机检查：

```sh
curl -fsS http://127.0.0.1:4000/api/v1/health/ready
docker compose exec -T api node scripts/smoke-compose.mjs
```

在自己的电脑建立 SSH 隧道：

```sh
ssh -N -L 3000:127.0.0.1:3000 -L 3001:127.0.0.1:3001 用户名@服务器IP
```

再从自己电脑访问 http://localhost:3000（用户端）和 http://localhost:3001（后台）。当前后台尚未接入管理员认证，默认使用隧道访问，不是直接通过公网 IP 访问。

## 配置和版本

默认仍是预览模式：NODE_ENV=development、STORAGE_DRIVER=memory。Next.js 使用已构建的 production 产物；预览服务端无需真实 COS 账户。生产服务端应在 x-app-environment 中填写 NODE_ENV: production、STORAGE_DRIVER: cos，以及 COS 凭据、桶和地域；无需重建镜像。

默认拉取 latest。固定版本时，在文件中三个镜像引用处使用相同的 sha-<完整提交 SHA> 标签，或设置 shell 环境变量 IMAGE_TAG。配置不包含 build 和宿主机路径。与源码 Compose 使用同一默认项目名 hotel-ai；同一服务器运行多套时，用各自不同的 `docker compose -p 名称`，并调整宿主机端口，后续命令保持同一名称。

## 日常维护

```sh
docker compose logs -f --tail=100
docker compose pull
docker compose up -d --wait --wait-timeout 180
docker compose down
```

down 保留命名卷；加 --volumes 会删除数据库。已有卷使用原数据库密码，单改文件不会修改库内密码。渠道加密密钥应持续保存，后续已加密配置需要原密钥解密。升级会执行镜像内的迁移，升级前备份数据库。

参考：[Docker Compose 插值](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/)、[GHCR 认证](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)。
