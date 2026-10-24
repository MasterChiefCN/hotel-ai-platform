# 渠道与模型

Phase 2 已实现。平台管理员登录后台后，在“渠道与模型”配置上游渠道、审核模型目录、设置平台模型、路由和价格版本。普通用户无权访问这些管理接口。Phase 4 已接入用户生成、套餐/积分扣费、SSE 和私有图片素材，见 GENERATION.md。

## 配置流程

1. 新增渠道，填写名称、API 地址和密钥。仅支持 OpenAI 兼容协议；默认渠道关闭，请按需启用。
2. 根地址如 `https://api.example.com` 自动变为 `/v1`；也可填写 `https://api.example.com/gateway/v1` 等完整 API 前缀。不填 `/models` 或 `/chat/completions`。所有上游请求仅由服务端发送。
3. 后台保存新渠道或轮换密钥/地址后自动调用拉取接口。拉取失败时保留已保存渠道、原目录和当前待审核内容，可手动重试；修改渠道配置会主动使旧预览失效。拉取与确认是分开的 API，其他 API 调用方需要自行依次执行。
4. 检查新增、移除和重新出现的模型，点击“确认同步差异”。不自动从模型名称猜测能力，新增模型默认为“待配置”且禁用。
5. 为上游模型选择 Chat Completions 文本或 Images 图片生成协议，按需启用。目录未列出的别名可手动添加，例如 `auto`；它不会因上游列表未包含而自动停用。
6. 新建平台模型，如 `hotel-text`，选择文本或图片能力。配置相同能力的上游路由及优先级，追加价格版本后才可启用平台模型。

每个上游模型仅配置一种输出能力。参考图输入独立配置：imageInput（none/auto/base64/multipart）、maxReferenceImages（1–4）、imageTokenBudget（0–1000000）；文本看图必须配置正数图片 Token 预算，multipart 仅允许图片生成。默认 none，不从名称推断。图片有参考图时调用 edits，需另配规格的 editCredits，见 [参考图说明](REFERENCE-IMAGES.md)。Responses、遮罩编辑、视频、音频及自动故障切换尚未实现。当前没有周期性同步任务，后续调整目录请点击“拉取模型”审核差异。

## 同步与历史

`GET /models` 必须返回完整的 `data: [{id: string}]`，最多 5000 个不同标识，重复 ID 去重；声明 `has_more: true`、无效 ID、HTML 或无效响应会失败，不将错误响应当作空目录。合法空目录会明确预览所有同步模型的移除，必须人工确认。

确认同步保留原模型 ID、能力、路由关联和历史调用。上游消失的同步模型标记不可用并停用，其路由一并停用；重新出现只恢复可用性，不自动恢复启用。手动添加的模型不因缺失而停用。归档渠道会停用该渠道、全部上游模型和路由，保留历史，不能继续调用或修改。

渠道配置、模型编辑和同步使用 configurationVersion 校验。拉取在数据库事务外执行，返回后重新检查管理员会话、权限与版本；期间轮换密钥、编辑目录、归档或停用管理员，旧结果不能覆盖新配置。同步审核后原预览作废，不允许重复确认或确认过期版本。

## 密钥和出站保护

- 密钥使用 AES-256-GCM，独立随机 IV，用途绑定渠道 UUID；密文和 encryptionKeyVersion 入库，当前版本为 1，使用部署中的 CHANNEL_ENCRYPTION_KEY。后台不返回明文、密文或密钥尾部；留空保留旧密钥，填写新值即轮换。
- API 地址仅允许 HTTPS，不接受账号密码、查询参数、片段、私网/回环等特殊地址；根路径自动补 `/v1`。配置时做语法和字面地址校验，每次出站请求重新检查全部 DNS 结果。
- DNS 任一结果不安全则整次拒绝；连接固定到已校验的 IP，TLS 校验和 SNI/Host 仍使用原域名，避免检查后再次解析带来的 DNS 重绑定。禁止 HTTP 重定向，不提供绕过私网或 TLS 校验的生产开关。
- 总超时覆盖 DNS、连接和读取；模型/文本响应限制 2 MiB，图片 JSON 限制 24 MiB。上游错误仅返回 HTTP 状态或固定错误码，不暴露正文、密钥、提示词或生成内容。
- 生产网络仍应配合出站防火墙。当前仅配置管理和受限连接测试，未实现主加密密钥的在线批量迁移工具，更新部署须保留原加密密钥。

## 连接测试及费用

连接测试须勾选费用确认并输入当前管理员密码，每管理员每小时最多 10 次。文本请求固定提示词、最多 16 个输出 Token；图片请求固定提示词、1 张 1024×1024、low 质量。渠道超时可配置为 1000–180000 毫秒，图片建议留足时间。

费用归渠道账户，本阶段不会扣用户积分。调用前追加 `channel.test-started` 审计，结束追加 `channel.test-finished`，关联测试 ID、模型、状态和耗时。超时/网络失败可能已产生费用，不自动重试；进程中断可能只留下 started，需要人工核对上游。响应内容不入库、不下发浏览器，图片 URL 不自动下载；此功能校验协议响应，不代表图片资产链路已完成。

## 价格版本

所有积分费率为非负整数字符串，最多 24 位，禁止浮点数。文本按每百万输入、缓存输入、输出 Token 分别配置；缓存输入是输入子集，后续计费按 BILLING.md 执行。图片价格是尺寸/质量组合的完整快照，同一组合不可重复。

每次追加生成递增版本，生效时间须晚于前一版本，不能回溯修改已产生的用量。允许安排未来价格；启用模型前须至少存在一个已生效版本及可用路由。数据库不可变触发器禁止改写/删除历史价格。生成时锁定当前价格版本，按实际文本用量或图片规格结算，详见 BILLING.md 和 GENERATION.md。积分费率不代表供应商货币成本，未核实成本仍保留 NULL。

## 管理 API

统一前缀 `/api/v1/admin`，全部使用 Session + 平台 ADMIN 守卫，写操作还需 Origin、JSON 和 CSRF。

| 路径                                                           | 行为                                                   |
| -------------------------------------------------------------- | ------------------------------------------------------ |
| GET /channels、GET /channels/:id                               | 渠道及脱敏详情、模型、待确认差异                       |
| POST /channels、PATCH /channels/:id                            | 创建、更新/轮换密钥                                    |
| DELETE /channels/:id                                           | 归档；body 传 configurationVersion                     |
| POST /channels/:id/sync、/sync/apply                           | 拉取预览、确认差异；传 configurationVersion            |
| POST /channels/:id/models、PATCH /channels/:id/models/:modelId | 手动添加/编辑；传 configurationVersion 和 model        |
| POST /channels/:id/test                                        | providerModelId、currentPassword、acknowledgeCost=true |
| GET /models、POST /models、PATCH /models/:id                   | 平台模型目录、创建、名称/启用状态                      |
| POST /models/:id/routes、DELETE /models/:id/routes/:routeId    | 保存/移除路由                                          |
| POST /models/:id/prices                                        | 追加类型化 creditRates 和 effectiveAt                  |

所有管理变更追加 AuditLog。返回只包含安全投影；模型 ID 和平台 slug 固定，变更上游标识须新建。已绑定路由的模型能力不能直接修改，请先移除路由。

## 测试

普通 CI 使用本机 HTTP 测试上游，通过 Nest 测试依赖注入替换传输边界；没有生产私网开关，不依赖真实渠道。覆盖密钥认证加密、拒绝越权、预览确认、消失/恢复、失败不覆盖、配置与会话竞态、能力匹配、文本/图片端点、费用确认、版本并发和不可变价格。出站传输另测混合 DNS、IP 固定、重定向、HTML、超大响应、超时。浏览器验证保存后自动同步到启用平台模型的完整流程。

显式真实测试：在安全环境注入 LIVE_CHANNEL_BASE_URL、LIVE_CHANNEL_API_KEY、LIVE_CHANNEL_ACK_COST=yes，运行 `pnpm test:live:channel`。可通过 LIVE_CHANNEL_TEXT_MODEL、LIVE_CHANNEL_IMAGE_MODEL 选择测试模型，默认 auto 和 gpt-image-2。脚本创建独立临时数据库/管理员/加密渠道，执行模型同步和各一次连接测试，最后清理；不写入实际部署，不打印凭据或图片。不得把真实密钥写进仓库、普通 CI 或命令历史。

2026-10-23 已使用用户明确授权的开发渠道验证：列出 12 个模型，auto 文本及 gpt-image-2 图片响应均通过。未保存真实密钥或生成素材，未验证用户计费及 COS 素材流程。供应商行为以实际测试为准。

协议参考：[OpenAI 模型列表](https://developers.openai.com/api/reference/resources/models/methods/list)、[Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)、[Images](https://developers.openai.com/api/reference/resources/images/methods/generate)。
