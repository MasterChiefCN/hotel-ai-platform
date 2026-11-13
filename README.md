# 智宿AI

生成参数现由管理员在「渠道与模型 → 全平台模型」统一设置，每项Token、字符数和历史截断参数均可选择「不限制」。新任务锁定参数快照，用户端自动读取对应字数上限；助手对话输入框不显示计数。升级追加第46份迁移 `202611120004_generation_limits` 并同步更新API、Worker和两端，详见 [管理员生成参数](docs/GENERATION-LIMITS.md)。

全平台现共用一个文本模型和一个图片模型，用户端隐藏模型选择及技术参数。升级追加迁移 `202611120003_global_generation_models` 并同步更新API、Worker和两端，管理员在「渠道与模型 → 全平台模型」设置两个模型后生效；不自动推断旧配置，历史任务保留原快照。详见 [统一模型配置](docs/CHANNELS.md#全平台统一模型2026-11-12)。

智能助手支持对话内创作建议：用户描述目标后，助手可主动提出一张配图或改图方案，用户可调整方向、批准生成或跳过，也可直接回复“可以”。批准按已保存参数调用原生成与计费链，刷新和重复点击不会重复生图。升级追加第44份迁移 `202611120002_agent_action_proposals`，同步更新 API、Worker 和用户端，详见 [主动建议与批准](docs/AGENT.md#主动建议与批准)。

助手首次使用必须完成三步酒店资料与偏好设置，基础资料保存成功后自动用于所有Agent任务。日常资料改为分区管理，Logo选填；旧资料完整保留供核对。升级追加迁移 202611120001_agent_structured_memory，并同步更新 API、Worker 和用户端，详见 [智能助手资料](docs/AGENT.md)。

系统公告与OTA平台信息共用Tiptap富文本编辑器，支持文字格式、链接、图片上传/粘贴/拖入、等比缩放、说明和电脑/手机预览。系统公告新增全文阅读；图片复用当前本地或腾讯云COS配置。升级追加第三十八份迁移`202611090006_announcement_rich_text`，保留旧文字、图文顺序与文件引用，共81张表；同步更新API及两端，详见[公告图文说明](docs/ANNOUNCEMENTS.md)。

OTA规则统一按普通管理员规则管理：六份初始规则移除标题后缀和内置来源入口，发布统一核验来源与日期。OTA平台信息支持文字/图片交错编辑、上传或粘贴、排序、替换和预览；每篇最多20张、单张10MiB，图片访问跟随文章展示状态。升级追加第三十六、三十七份迁移（`202611090004_ota_rule_standardization`、`202611090005_announcement_images`），共81张表；先停旧API/Worker、迁移，再同步更新服务端及两端，详见[OTA说明](docs/OTA.md)。

面向酒店管理者与从业者的 AI SaaS。已完成基础工程、账号/会话、普通用户/管理员权限和可选 SMTP；渠道/模型目录、路由与价格版本；30 天套餐、人工/微信 Native 收款、按订阅起点计时的积分、余额与流水；文本流式生成、图片异步任务、私有素材及超时核对；微信后台配置、扫码回调开通、查单及交易日账单对账，以及 OTA 差评、异常报备与详情页长图。

## 先看哪里

- [Codex 开发约定](AGENTS.md)
- [架构与模块边界](docs/ARCHITECTURE.md)
- [数据库与 ER 图](docs/DATABASE.md)
- [账号、权限分级与可选邮件验证](docs/IDENTITY.md)
- [品牌邮件、模板预览与投递兼容](docs/MAIL.md)
- [微信登录与账号关联](docs/WECHAT-LOGIN.md)
- [积分与订阅规则](docs/BILLING.md)
- [微信 Native 支付与对账](docs/WECHAT-PAY.md)
- [渠道、模型与连接测试](docs/CHANNELS.md)
- [文本、图片生成及超时核对](docs/GENERATION.md)
- [COS 接入](docs/COS.md)
- [素材库、个人容量与图片复用](docs/MATERIALS.md)
- [视图工厂、场景模板与版本创作](docs/VISUAL-FACTORY.md)
- [运营策划、文案与方案版本](docs/OPERATIONS.md)
- [OTA 运营、平台规则与免费长图排版](docs/OTA.md)
- [智能助手、酒店记忆与跨模块任务](docs/AGENT.md)
- [实施顺序和验收](docs/ROADMAP.md)
- [当前验证结果](docs/STATUS.md)
- [用户端页面与订阅交互](docs/USER-UI.md)
- [管理后台界面规范](docs/ADMIN-UI.md)
- [系统公告、平台信息与富文本图片](docs/ANNOUNCEMENTS.md)
- [CI 检查流程与覆盖范围](docs/CI.md)
- [Docker Compose 运行与 GHCR 镜像](docs/DOCKER.md)
- [Bash 一键部署到 Linux](docs/DEPLOY.md)

**本版本仅支持全新环境部署。数据库基线已重建，不兼容此前工作空间/酒店版本；不能对旧安装执行 update 或复用旧数据库、Docker 数据卷。**

智能助手的酒店资料与偏好仅用于助手，运营常用资料独立保存，独立视图工厂只使用当前创作输入。升级第二十五份资料隔离迁移时，旧共享资料保留在助手内；这些账号的运营常用资料从空开始，可单独填写。先停止旧 API/Worker，应用迁移后统一更新服务端，详见 [助手资料隔离](docs/AGENT.md)。

助手酒店资料支持上传或选择真实 Logo，宣传生图直接作为参考图交给模型，传输方式遵循后台配置，仅用于助手。多轮任务携带有长度限制的最近六轮用户与助手回复；新 Logo 迁移不改写旧记忆和图片，详见 [智能助手](docs/AGENT.md)。

智能助手联网搜索与网页抓取现使用 DeepSeek Search/Fetch。全新部署后在后台「智能助手 → 联网搜索」填写 DeepSeek API Key 并启用，同时开放并发布助手搜索/阅读工具；用户开启联网后按需检索。成功搜索按配置积分收费，抓取正文包含在搜索费用内，模型分析另计。本次直接替换开发环境接入，无旧搜索供应商配置兼容，也无需新增数据库迁移，详见 [联网搜索](docs/AGENT.md#联网搜索与来源)。

模型网络/超时/生成异常现在自动失败且免收，用户可以主动重试；助手不再因核对记录锁住账号。升级须先停旧 API/Worker 并应用第二十七份迁移，再同步更新；旧未知/失败请求由 Worker 分批恢复或结束，旧冻结和错误扣款自动处理。

积分定价支持免费及两位小数，内部最小单位为 0.01 积分；余额、流水与用量统一显示两位小数。有效订阅用户用完余额后仍可使用免费模型/搜索，收费项目继续要求正余额；文本单次汇总后向上取到 0.01。此轮须重建空开发数据库，执行全部 32 份迁移后 seed，再同步更新 API、Worker 和两端；不能直接沿用原整数积分数据。详见 [积分精度与免费](docs/BILLING.md)。

## Linux 服务器一键部署

AI规则库现支持直接删除规则，移除规则解读字段和历史版本入口；AI完整使用规则原文（最多6000字）。升级追加第三十五份迁移`202611090003_ota_rule_simplification`，移除旧版四条待核验申诉规则，保留六套内置v1及历史分析引用。需先停止旧API/Worker，应用迁移后同步更新API、Worker及两端，详见[OTA说明](docs/OTA.md)。

差评表单新增四个平台的上传截图示例，支持平台切换和放大查看，无订阅也可阅读。用户提供的两份第一版资料随第三十四份迁移`202611090002_ota_builtin_rules`内置为六套AI业务规则：对应平台尚无启用规则时直接生效，保留既有管理员配置及历史版本。原始资料仅管理员读取，标明内置v1，不声称为当前官方政策；同步更新API、Worker及两端，详见[OTA说明](docs/OTA.md)。

OTA工作台的「OTA平台信息」由管理员在后台添加和发布，复用公告服务并与系统公告分栏，支持草稿、置顶、展示窗口、来源与原文链接。AI规则库仅后台维护和服务端读取，用户接口不返回规则原文、解读或截图，历史关联保留。升级追加第三十三份迁移`202611090001_ota_platform_information`，旧公告归入SYSTEM，不自动发布旧规则资讯；同步更新API、Worker和两端，详见[OTA说明](docs/OTA.md)。

OTA运营位于控制台独立入口，后台可管理模板、平台规则与版本。参考图数量可配置至30张，已有模型配置和新模型默认9张保持；实际能力需按上游确认。长图最多22张实景照片，模板排版免费，AI文案沿用原模型计费，成品自动进入素材库。升级追加第三十、三十一份迁移；已完成十进制积分基线的环境无需重建。先停止旧API/Worker，应用迁移后同步更新两端和服务端；server镜像包含原版式、字体和fontconfig。六套内置资料按平台和用途启用，管理员新增规则经核验后发布，详见 [OTA说明](docs/OTA.md)。

差评分析已简化为“建议申诉 / 暂不建议申诉”。规则及分类仅供参考，无规则或分类未收录也正常提供建议。此次追加第三十二份迁移更新内置差评模板；已有31份迁移的环境只需追加此份，再同步更新服务端和两端，详见 [差评分析](docs/OTA.md)。

下载根目录 deploy.sh，上传到安装了 Docker/Compose 的 Linux amd64 服务器，执行：

```sh
bash deploy.sh
```

脚本交互配置、自动生成密码与运行文件、拉取镜像并检查服务；以后用 status、logs、stop、update 管理。服务器无需源码、Git 或 Node.js。目录、后台存储配置、更新备份和非交互参数见 [一键部署说明](docs/DEPLOY.md)。

## Docker Compose 快速运行

只需 Docker 和 Compose v2.24+，在仓库根目录执行：

```sh
docker compose --profile tools run --rm configure
docker compose up -d --build --wait
```

这会创建本地配置、构建镜像并启动用户端（3000）、后台（3001）、API（4000）、Worker、PostgreSQL 和 Redis，数据库迁移先于应用启动。所有端口默认仅绑定本机；默认使用开发环境和本地持久化存储，无需 COS 凭据。镜像拉取运行、配置和升级见 [Docker 说明](docs/DOCKER.md)。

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

`pnpm run setup` 是项目脚本；请保留 `run`，以区别 pnpm 自带的 setup 命令。该脚本只在缺失时创建 .env 并生成随机加密密钥。默认使用本地 .dev-data/storage，无需云账号即可开发；腾讯云 COS 在管理员后台配置并启用。不要把此 .env 用作生产配置。

| 入口         | 地址                                      |
| ------------ | ----------------------------------------- |
| 用户端       | http://localhost:3000                     |
| 本地后台     | http://localhost:3001                     |
| API 存活     | http://localhost:4000/api/v1/health/live  |
| API 就绪     | http://localhost:4000/api/v1/health/ready |
| 开发 OpenAPI | http://localhost:4000/api/docs            |

首次访问用户端 `/setup`，仅设置用户名和密码创建平台管理员，初始化后该入口自动关闭。默认注册登录仅需用户名和密码，SMTP 为后台可选配置；开启后仅注册需要邮件验证码，账号密码和微信登录均直接进入控制台。部署向导可填写用户端和后台的实际域名/IP 入口（含协议、端口），后续可通过 `bash deploy.sh configure` 修改。完整规则见 [账号与权限说明](docs/IDENTITY.md) 和 [反代配置](docs/DEPLOY.md)。存活接口不依赖基础设施，就绪接口检查 PostgreSQL 和 Redis。

用户端和后台登录页均提供「忘记密码？」。配置有效 SMTP 后，已绑定并验证邮箱的账号可通过邮件验证码重置密码，无需开启注册邮箱验证。重置后全部设备退出，须用新密码正常登录；邮件由 Worker 异步投递，未绑定验证邮箱或不能收信时需联系管理员。详见 [密码找回](docs/IDENTITY.md#找回密码)。

## 常用命令

管理后台操作直接使用已登录管理员会话，配置保存/启停、权限调整、测试与核对无需重复输入密码或二次确认。金额、备注、配置版本、会话/权限、CSRF 与审计校验继续执行。取消后台二次确认不增加数据库字段，更新时需同时更新 API 和管理后台。

用户端支持可选微信扫码登录。在后台“第三方登录”保存网站应用 AppID/AppSecret，完成真实扫码配置验证后启用；关联原平台账号只需本次微信授权及平台用户名/邮箱和密码，不补绑邮箱、不额外验证邮箱。注册并关联仍遵循邮件验证规则，已关联账号扫码直接登录；订阅、积分沿用原账号。微信关联为永久关系，无解绑或换绑功能，用户端无额外确认提示。使用配置好的 HTTPS 公网回调域名；微信登录与微信 Native 支付配置独立。当前升级需应用全部三十一份迁移，包含 COS 自定义 Endpoint 支持；取消登录验证码不增加数据库字段。见 [接入说明](docs/WECHAT-LOGIN.md)。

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

应用已有迁移使用 `pnpm db:migrate`。修改前先阅读 docs/DATABASE.md；自定义 CHECK、部分唯一索引及不可变触发器不能丢失。`db:seed` 可重复执行，只创建下架的入门（¥15/30 天、100 积分）和进阶（¥30/30 天、1000 积分）模板，不创建默认管理员。后台可审核上架或新增套餐。

套餐从成功开通起每期有效 30 天（720 小时），积分期满作废，可预购同套餐下一期。有效期内允许全价升级到价格更高且积分更多的套餐，旧剩余积分作废，完整发放新积分并重新计满 30 天；已付下期保留原价/额度并顺延，不退款。降级须等当前套餐到期。配置并启用微信 Native 后可扫码付款、确认到账自动开通；也可由管理员确认线下收款，不自动续扣。详细操作与账务边界见 [套餐与积分说明](docs/BILLING.md)、[微信支付说明](docs/WECHAT-PAY.md)。

此次订阅规则重构追加 `202611050001_rolling_subscriptions`。开发环境请使用新的空数据库执行完整迁移及 seed，再同步启动 API、Worker 和两端；不转换旧自然月开发记录。

## 构建后运行

COS 在后台「文件存储」配置：Endpoint 为必填桶源站域名，公开 CDN 加速域名可选；上传和删除始终使用 Endpoint，配置 CDN 后查看/下载使用无签名的 CDN 公开链接，未配置则使用 Endpoint 签名链接。已有桶配置通过新增迁移自动补齐 Endpoint。详见 [COS 接入](docs/COS.md)。

用户端文本/图片生成支持参考图：JPEG/PNG/WebP、单张 10 MiB、每次最多九张。后台启用图片输入后，文本模型支持看图问答；文本与图片直接开始生成，完成后按实际用量扣费，最多扣完可用余额，超出部分免收且不追扣下月；无前置预算、冻结或勾选确认；图片模型按成功生成张数乘单价计费，文生图和参考图同价。输出只开放十种 1K 比例，可配置支持的固定比例，默认使用自动挡位；支持 CDN URL、Base64 与图片编辑 multipart。上传和生成图片自动进入素材库，长期保留，由用户主动删除；默认每人 1 GiB，后台可配置默认与个人容量。生图内部预留约 16.25 MiB，实际保存后释放差额；空间不足不调用模型、不扣积分。删除会异步移除原图及派生文件，确认后释放容量，CDN 缓存自然过期。升级须应用全部三十一份迁移，并为尚未迁移价格的既有图片模型保存按张单价；旧价格和任务快照保留。详见 [素材库说明](docs/MATERIALS.md)。升级先停止旧 API/Worker 及前端，再应用迁移并统一更新，防止旧到期任务继续删除。

```sh
node --env-file=.env dist/apps/api/src/main.js
node --env-file=.env dist/apps/worker/src/main.js
pnpm --filter @hotel/web start
```

后台静态产物位于 apps/admin/dist。Compose 包含完整运行环境；公开服务建议 HTTPS，配置正确的 WEB_ORIGIN/ADMIN_ORIGIN、生产密钥和存储备份（默认本地，COS 可在后台按需启用）。Cookie 按外部入口协议设置 Secure，兼容反代 HTTPS 和内网 HTTP，不能把外部 HTTPS 地址错填成容器内 HTTP。

## 从 Codex 继续开发

把此目录作为 Codex 项目打开。建议第一条任务：

> 阅读 AGENTS.md、docs/STATUS.md、docs/ROADMAP.md、docs/BILLING.md、docs/WECHAT-PAY.md 和 docs/GENERATION.md，继续 Phase 5 上线运营或 Phase 6 业务工具；微信 Native 与交易对账已接通，后续复用既有订单、积分、支付事件和审计的幂等保护。

若本机没有 Docker，仍可执行 `pnpm test`、`pnpm test:integration`、`pnpm build` 和前端开发；API 就绪与 Worker 需要真实 PostgreSQL/Redis。
