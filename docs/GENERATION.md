# 文本和图片生成

Phase 4 已实现单渠道完整调用链：用户生成页面、管理员测试工作台、文本 SSE、图片异步任务、私有素材下载、价格/路由/用量快照及超时核对。普通 CI 仅调用隔离的模拟上游，不消耗真实渠道额度。

## 使用前提

1. 管理员启用渠道和上游模型，配置同能力的平台路由及已生效积分价格，再启用平台模型。
2. 用户开通本月套餐且有足够可用积分。管理员测试工作台同样使用当前管理员本人的套餐和积分，使用当前登录会话授权并展示费用，无需重复密码或勾选确认；没有免费测试或替其他用户扣费的入口。
3. API、Worker、PostgreSQL、Redis 正常运行。默认图片写本地共享文件卷；启用 COS 后新图片写私有桶，旧素材仍按原存储位置访问。

用户端“运营策划”提供文本创作，“视图工厂”提供图片生成。先选择模型和参数、计算预算，再确认使用积分。生成记录可查看原请求及结果；重试提交使用同一幂等标识。刷新或连接中断后从记录查询原请求，不重新调用上游。

后台 `#generation` 提供测试生成及全平台超时核对；核对列表只返回用户、模型、请求/上游编号和冻结金额，不展示他人的提示词或生成正文。

## 预算和实际结算

- 每个用户的幂等标识唯一；同标识不同参数返回 409。请求、冻结、路由快照、图片任务及 Outbox 同事务落库；余额不足或创建失败全部回滚。
- 创建及执行前检查会话、账号、套餐/额度与模型状态。排队期间会话吊销、渠道配置变化或路由停用会在调用前失败并释放预算。
- 排队跨月时，过期冻结不能再启动新的上游调用；执行前检查原批次有效期，释放后立即作废。月末前已开始的调用仍按原冻结批次完成结算。
- 一次请求固定一个路由和价格版本，不自动切换渠道。每用户最多三个待执行/运行中请求，每小时最多创建 60 次。
- 文本预算采用 UTF-8 输入字节数加 128 封装余量与最大输出 Token；有参考图时，按每张 1024 + ceil(width/512)×ceil(height/512)×256 的内部尺寸估算累加输入（尺寸来自服务端解码，不接受客户端估算值），再按输入/缓存较高费率计算。这是保守预算，不能替代供应商实际分词；实际消费超过预算转人工核对，不额外自动扣款。
- 实际文本积分 = 向上取整 `((input-cached)×inputRate + cached×cacheRate + output×outputRate) / 1000000`；整笔仅取整一次。缓存不能超过输入。图片按锁定的每张单价乘成功生成张数结算，文生图和参考图同价。
- 零费率仍冻结最小 1 积分，成功后实际 0 释放。未使用预算自动释放；跨月释放走已有到期规则，不变成下月可用积分。
- 用量记录保存已知 Token/张数、来源、价格和渠道快照。渠道未提供可核实货币成本时，`costAmount/costCurrency` 和快照 `providerCost` 保留 NULL，不能把积分价格当作供应商成本或把未知当零。

## 文本 SSE

创建请求后，客户端以带 CSRF 的 POST 连接 `/generations/:id/stream`，接收 `delta` 文本和最终 `state`。再次连接已开始/已完成的请求仅查询状态，不重复生成；结果未完成时客户端继续轮询。

上游使用 Chat Completions，`stream=true`、`stream_options.include_usage=true`、`store=false`。解析器支持跨块 UTF-8、CRLF、多行 data 和心跳。必须收到结束标识、完成原因和有效用量才能自动结算；流中断可能收不到最后的用量块，见 [OpenAI 官方接口说明](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)。浏览器断开不会主动重试或把已发出的请求当成免费；API 继续处理原请求。

提示词最多 8000 字符，最大输出 4096 Token，保存的文本最多 200000 字符；上下游均有响应字节限制。提示词和文本结果用用途绑定的 AES-GCM 加密入库，仅本人接口解密；审计不记录完整内容。部署更新必须保留原主加密密钥。

## 图片任务和素材

图片固定每次一张，按 schemaVersion=2 的 creditsPerImage 计费，尺寸和参考图数量不改变单价。支持的比例与默认输出来自上游能力配置，统一为截图对应的十种 1K 尺寸；自动默认在发送前解析为精确像素，参数不能指定 2K/4K。新请求必须有已生效按张单价，旧规格价格仍用于已有任务和历史快照，不重写。参数和接口遵循 [Images 生成协议](https://developers.openai.com/api/reference/resources/images/methods/generate)，支持 Base64 或 HTTPS 图片 URL 响应。

Worker 每五秒派发未确认的图片 Outbox 到 BullMQ，入队成功后才标记派发完成。队列 ID 固定为请求 ID；数据库在账户锁内以 PENDING → RUNNING 抢占执行。重复派发、队列重投或查询都不能再次调用上游；BullMQ 任务不配置调用重试。

下载上游 URL 重新校验所有 DNS 结果并固定连接 IP，拒绝私网、非 HTTPS、凭据和重定向，不携带渠道 Authorization。图片限制 16 MiB，只接收 PNG/JPEG/WebP 并检查文件特征；不把上游 URL 直接当作永久素材链接。

成功写存储后，Asset 保存本人 userId、任务和实际 driver/bucket/region/key。通过 `/generations/assets/:id/download` 先验证归属，再取得下载链接；本地和 COS Endpoint 使用五分钟私有签名（expiresIn=300），配置公开 CDN 后使用无签名的 CDN 链接（expiresIn=NULL），两端图片预览/下载显示对应类型。私有签名链接在有效期内属于持有者凭证，不能公开发布或写入访问日志；公开 CDN 链接持有者可直接访问。上传和删除始终走 Endpoint，域名与历史桶规则见 COS.md。本地下载强制 attachment、nosniff、no-store。存储失败时保留冻结待核对，不猜测上游免费。

若文件已写入但数据库提交结果不明，保留私有文件，避免误删已经提交的付费素材；自动孤立文件回收尚未接入。

## 失败、恢复与人工核对

- 明确的调用前拒绝及上游 HTTP 400/401/403/404/422/429：FAILED，释放预算，保留状态码。
- 网络异常、超时、5xx、坏响应、缺失用量、预算超出或存储失败：UNKNOWN，冻结转 RECONCILIATION，不自动释放或重试。
- 超过十分钟仍未开始的 PENDING 请求可确认未发送，标记失败并释放；RUNNING 执行租约十分钟过期表示进程中断，保留冻结待核对。
- 管理员先用请求/上游编号查账，再填写已核实消费积分、生成结果、核对依据，使用管理员会话提交。确认无消费才能填 0；金额不能超过冻结。没有可用结果时不能标记成功。
- 核对在账户锁内幂等结算并追加审计，历史用量不可改写。重复核对返回 409，账本不重复扣款。

## API

前缀 `/api/v1`，均需会话；POST 还需 Origin/JSON/CSRF。管理路径额外要求 ADMIN。

| 路径                                         | 用途                                                                                                 |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| GET /generations/models                      | 可用模型及用户积分价格，不返回渠道密钥                                                               |
| POST /generations/quote                      | 计算预算和价格版本                                                                                   |
| POST /generations                            | 创建；传 modelId、prompt、maxOutputTokens、size、quality、priceVersionId、maxCredits、idempotencyKey |
| GET /generations?page=1                      | 本人生成记录，每页十条                                                                               |
| GET /generations/:id                         | 本人请求、结果、实际用量及积分                                                                       |
| POST /generations/:id/stream                 | 执行或查询本人文本请求                                                                               |
| GET /generations/assets/:id/download         | 本人私有素材短期链接                                                                                 |
| POST /admin/generations                      | 本人测试；使用有效管理员会话；参数同用户生成                                                         |
| GET /admin/generations/reconciliation?page=1 | 全平台 UNKNOWN 请求，每页二十条                                                                      |
| POST /admin/generations/:id/reconcile        | actualCredits、reason、outcome=succeeded/failed                                                      |

## 验证范围

单元验证 BigInt/缓存/取整、按张图片预算及旧组合快照、SSE 分块以及安全出站；集成使用真实 Prisma/HTTP、本地模拟上游和隔离 schema，覆盖成功、拒绝、超时、截断、坏用量、并发幂等、存储故障、模拟 COS、私有下载、快照约束、撤权、恢复与人工核对。

浏览器验证文本和图片各一次生成、图片预览下载、余额实际变化、管理员本人测试及窄屏页面。设置 `TEST_REDIS_URL` 时另运行真实 Redis/BullMQ 队列测试；CI 已配置，当前 Windows 未运行该条件项和 Docker。没有执行真实渠道或 COS 付费测试。

参考图上传、看图问答和图片编辑已接入。请求新增 `referenceIds`，按归属/期限/模型能力校验；文本图片输入按可信尺寸自动预留并按实际 usage 结算，不再暴露或配置每图 Token 预算；生成图片无论是否带参考图都按同一每张单价计费。自动模式优先公开 CDN，否则 Base64；渠道也可选择 multipart 编辑。参考图生命周期与生成结果独立，详见 [参考图说明](REFERENCE-IMAGES.md)。

当前不含完整多轮会话、遮罩编辑、Responses、自动故障切换和自动供应商账单拉取；分别按后续业务及运营阶段接入。
