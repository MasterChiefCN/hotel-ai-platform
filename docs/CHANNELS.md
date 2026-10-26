# 渠道与模型

Phase 2 已实现。平台管理员登录后台后，在“渠道与模型”配置上游渠道、审核模型目录、设置平台模型、路由和价格版本。普通用户无权访问这些管理接口。Phase 4 已接入用户生成、套餐/积分扣费、SSE 和私有图片素材，见 GENERATION.md。

## 配置流程

1. 新增渠道，填写名称、API 地址和密钥。仅支持 OpenAI 兼容协议；默认渠道关闭，请按需启用。
2. 根地址如 `https://api.example.com` 自动变为 `/v1`；也可填写 `https://api.example.com/gateway/v1` 等完整 API 前缀。不填 `/models` 或 `/chat/completions`。所有上游请求仅由服务端发送。
3. 保存渠道或轮换密钥/地址仅保存配置，不自动拉取。选择渠道后点击“拉取模型”，弹出约 1080px、自适应窄屏的选择窗口，展示完整上游目录。拉取失败保留原目录与待审核内容；修改配置使旧预览失效。
4. 每次打开默认全部不勾选，支持搜索、每页十项、全选及取消全选。全选覆盖当前搜索结果的全部可添加模型（包含其他页），取消全选清空所有选择，搜索及翻页保留选择；底部显示总选择数。已添加项不可勾选，零选择时禁止提交。点击“确定添加”只创建所选项，取消/关闭不添加；新增默认为“待配置”且禁用，不从名称猜测能力。“查看已拉取列表”可重新打开尚有效的列表并继续添加，无需重复请求上游。
5. 为上游模型选择 Chat Completions 文本或 Images 图片生成协议，按需启用。目录未列出的别名可手动添加，例如 `auto`；它不会因上游列表未包含而自动停用。
6. 新建平台模型，如 `hotel-text`，选择文本或图片能力。配置相同能力的上游路由及优先级，追加价格版本后才可启用平台模型。

每个上游模型仅配置一种输出能力。图片输入独立配置：imageInput（none/auto/base64/multipart）、maxReferenceImages（1–9，默认 9）；文本 Chat Completions 可开启看图问答，无需填写每张参考图 Token 预算，multipart 仅允许图片生成。默认 none，不从名称推断。图片有参考图时调用 edits，与文生图使用相同的每张单价，见 [参考图说明](REFERENCE-IMAGES.md)。Responses、遮罩编辑、视频、音频及自动故障切换尚未实现。当前没有周期性同步任务，后续调整目录请点击“拉取模型”审核差异。

图片输出能力与价格分开：上游模型配置支持的 1K 固定比例（至少一种），用户和后台工作台另有“自动”挡位并始终默认选中。自动直接以 size=auto 交给模型，不再回退为 1:1 或首个比例。固定映射为：1:1=1024×1024、16:9=1824×1024、9:16=1024×1824、4:3=1360×1024、3:4=1024×1360、3:2=1536×1024、2:3=1024×1536、4:5=1024×1280、5:4=1280×1024、21:9=2048×878。暂不开放 2K/4K、自定义像素；API 和 SQL 同时限制固定比例、重复和默认自动值。

## 同步与历史

`GET /models` 必须返回完整的 `data: [{id: string}]`，最多 5000 个不同标识，重复 ID 去重；声明 `has_more: true`、无效 ID、HTML 或无效响应会失败，不将错误响应当作空目录。合法空目录会明确预览所有同步模型的移除，必须人工确认。

选择性添加不改变已有模型的 ID、能力、启用、可用性、路由或历史，也不将未勾选项视为移除。完整预览中已有模型的缺失/恢复另显示为“已有模型的可用性变化”，管理员点击“更新已有模型可用状态”才应用：上游消失的同步模型标记不可用并停用，其路由一并停用；重新出现只恢复可用性，不自动恢复启用。此操作不创建新模型，手动别名不因缺失而停用。归档渠道仍停用该渠道、全部上游模型及路由并保留历史。

渠道配置、模型编辑和拉取/导入均使用 configurationVersion 校验。拉取在事务外执行，返回后重新检查管理员会话、权限与版本；期间轮换密钥、编辑目录、归档或停用管理员，旧结果不能覆盖新配置。每次导入增加版本并保留完整预览，便于继续选择；版本过期或所选模型已经存在返回 409，不重复创建。应用已有模型可用状态后清除预览，继续添加须重新拉取。选择项非法、重复、为空或省略时均拒绝，不兼容旧客户端省略选择后全量导入的行为。

导入请求为 `{ configurationVersion, selectedIndexes }`。索引为 `syncPreview.models` 完整数组中的零起始位置，不能使用搜索/分页后的行号；服务端在渠道锁内复核版本、索引范围及模型未添加。最多 5000 个选择用数字索引发送，即使模型标识很长也不突破 JSON 64 KiB 请求体上限。更新时须同步更新 API 和管理后台，无数据库迁移。

## 密钥和出站保护

- 密钥使用 AES-256-GCM，独立随机 IV，用途绑定渠道 UUID；密文和 encryptionKeyVersion 入库，当前版本为 1，使用部署中的 CHANNEL_ENCRYPTION_KEY。后台不返回明文、密文或密钥尾部；留空保留旧密钥，填写新值即轮换。
- API 地址仅允许 HTTPS，不接受账号密码、查询参数、片段、私网/回环等特殊地址；根路径自动补 `/v1`。配置时做语法和字面地址校验，每次出站请求重新检查全部 DNS 结果。
- DNS 任一结果不安全则整次拒绝；连接固定到已校验的 IP，TLS 校验和 SNI/Host 仍使用原域名，避免检查后再次解析带来的 DNS 重绑定。禁止 HTTP 重定向，不提供绕过私网或 TLS 校验的生产开关。
- 总超时覆盖 DNS、连接和读取；模型/文本响应限制 2 MiB，图片 JSON 限制 24 MiB。上游错误仅返回 HTTP 状态或固定错误码，不暴露正文、密钥、提示词或生成内容。
- 生产网络仍应配合出站防火墙。当前仅配置管理和受限连接测试，未实现主加密密钥的在线批量迁移工具，更新部署须保留原加密密钥。

## 连接测试及费用

连接测试使用当前管理员登录会话，点击后直接执行，无需重复密码或勾选确认，每管理员每小时最多 10 次。文本请求固定提示词、最多 16 个输出 Token；图片请求固定提示词、1 张 1024×1024、low 质量。渠道超时可配置为 1000–180000 毫秒，图片建议留足时间。

费用归渠道账户，本阶段不会扣用户积分。调用前追加 `channel.test-started` 审计，结束追加 `channel.test-finished`，关联测试 ID、模型、状态和耗时。超时/网络失败可能已产生费用，不自动重试；进程中断可能只留下 started，需要人工核对上游。响应内容不入库、不下发浏览器，图片 URL 不自动下载；此功能校验协议响应，不代表图片资产链路已完成。

## 价格版本

所有积分费率为非负整数字符串，最多 24 位，禁止浮点数。文本按每百万输入、缓存输入、输出 Token 分别配置；缓存输入是输入子集，后续计费按 BILLING.md 执行。新图片价格使用 schemaVersion=2、creditsPerImage，一张图片一个固定积分单价；不再配置尺寸/质量矩阵或独立参考图价格。当前每次生成一张，成功按实际图片张数乘单价结算。文本价格保持 schemaVersion=1。

每次追加生成递增版本，生效时间须晚于前一版本，不能回溯修改已产生的用量。允许安排未来价格；启用模型前须至少存在一个已生效版本及可用路由。数据库不可变触发器禁止改写/删除历史价格。生成时锁定当前价格版本，按实际文本用量或图片张数结算，详见 BILLING.md 和 GENERATION.md。积分费率不代表供应商货币成本，未核实成本仍保留 NULL。

旧图片 schemaVersion=1 仅供历史读取和已锁价任务执行，管理 API 拒绝再追加该结构。升级后须手动为旧图片模型保存新的按张单价；未配置新生效单价的模型不接受新生成请求，也不出现在用户可用目录。历史价格不改写、不猜测换算。API、Worker、两个前端需同步更新，并应用全部十四份迁移（含 202610260001_image_model_options 与 202610260002_postpaid_generation）。

## 管理 API

统一前缀 `/api/v1/admin`，全部使用 Session + 平台 ADMIN 守卫，写操作还需 Origin、JSON 和 CSRF。

| 路径                                                           | 行为                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------- |
| GET /channels、GET /channels/:id                               | 渠道及脱敏详情、模型、待确认差异                         |
| POST /channels、PATCH /channels/:id                            | 创建、更新/轮换密钥                                      |
| DELETE /channels/:id                                           | 归档；body 传 configurationVersion                       |
| POST /channels/:id/sync                                        | 拉取完整预览；传 configurationVersion                    |
| POST /channels/:id/sync/apply                                  | 只添加所选模型；传 configurationVersion、selectedIndexes |
| POST /channels/:id/sync/availability                           | 仅更新已有模型可用状态，不新增；传 configurationVersion  |
| POST /channels/:id/models、PATCH /channels/:id/models/:modelId | 手动添加/编辑；传 configurationVersion 和 model          |
| POST /channels/:id/test                                        | providerModelId；使用管理员会话                          |
| GET /models、POST /models、PATCH /models/:id                   | 平台模型目录、创建、名称/启用状态                        |
| POST /models/:id/routes、DELETE /models/:id/routes/:routeId    | 保存/移除路由                                            |
| POST /models/:id/prices                                        | 追加类型化 creditRates 和 effectiveAt                    |

所有管理变更追加 AuditLog。返回只包含安全投影；模型 ID 和平台 slug 固定，变更上游标识须新建。已绑定路由的模型能力不能直接修改，请先移除路由。

## 测试

普通 CI 使用本机 HTTP 测试上游，通过 Nest 测试依赖注入替换传输边界；没有生产私网开关，不依赖真实渠道。覆盖加密与越权、显式选择/仅添加所选、非法与重复索引、并发不重复、已有模型/路由不变、独立缺失/恢复、失败不覆盖、配置与会话竞态、能力匹配、文本/图片端点和不可变价格。批量验证包含 50 个长标识；5000 个长标识的最大批量项仅在 TEST_DATABASE_URL 指向真实 PostgreSQL 时运行（PGlite Socket 无完整 TCP 大帧重组）。出站另测混合 DNS、IP 固定、重定向、HTML、超大响应、超时。浏览器验证不自动拉取、默认零选择、搜索/跨页全选/清空、取消无写入、重新打开重置、已有项置灰、选择性添加、桌面/手机弹窗及后续启用平台模型流程。另覆盖九张图片输入、第十张拒绝、十种 1K 参数透传、同价结算、旧任务锁价及迁移兼容。

显式真实测试：在安全环境注入 LIVE_CHANNEL_BASE_URL、LIVE_CHANNEL_API_KEY、LIVE_CHANNEL_ACK_COST=yes，运行 `pnpm test:live:channel`。可通过 LIVE_CHANNEL_TEXT_MODEL、LIVE_CHANNEL_IMAGE_MODEL 选择测试模型，默认 auto 和 gpt-image-2。脚本创建独立临时数据库/管理员/加密渠道，执行模型同步和各一次连接测试，最后清理；不写入实际部署，不打印凭据或图片。不得把真实密钥写进仓库、普通 CI 或命令历史。

2026-10-23 已使用用户明确授权的开发渠道验证：列出 12 个模型，auto 文本及 gpt-image-2 图片响应均通过。未保存真实密钥或生成素材，未验证用户计费及 COS 素材流程。供应商行为以实际测试为准。

协议参考：[OpenAI 模型列表](https://developers.openai.com/api/reference/resources/models/methods/list)、[Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)、[Images](https://developers.openai.com/api/reference/resources/images/methods/generate)。
