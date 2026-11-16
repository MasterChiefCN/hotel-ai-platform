# 数据库设计

第48份迁移 `202611150002_operations_live_focus` 将直播模板的已知内置房型/套餐提示词、说明与栏目替换为围绕本次推广对象的用途及好处。发布配置仅追加新版本，草稿只替换相同的旧内容，保留管理员其他设置及历史作品；无旧内容不改动，重复执行不新增。无表结构或计费变更，仍83张业务表，详见[直播介绍与卖点](OPERATIONS.md#直播介绍与卖点2026-11-15)。

第47份迁移 `202611150001_operations_topic_focus` 移除小红书模板当前发布配置与草稿中的遗留酒店/周边固定比例。仅含该旧要求的发布配置追加新版本并切换当前指针，草稿仅删除对应文字并保留其他设置，模板revision同步递增；历史版本不可变、管理员其他配置与作品关联不变，重复执行不新增。无表结构或计费变更，仍83张业务表，详见[运营策划](OPERATIONS.md#用户主题与背景资料2026-11-15)。

第46份迁移 `202611120004_generation_limits` 为PlatformSettings增加generationLimits，为AgentRun增加不可变generationPolicy，仍83张业务表。SQL校验完整参数、正整数/null、输出与窗口关系和配置版本递增；模板仅移除固定提示词长度上限，保留原结构与不可变约束。历史任务不回填或改写，升级及生效方式见 [管理员生成参数](GENERATION-LIMITS.md)。

## 全平台统一模型（2026-11-12）

第45份迁移`202611120003_global_generation_models`为PlatformSettings增加textModelId、imageModelId和非负generationRevision，外键禁止删除在用模型，触发器校验文本/图片种类、阻止在用模型改种类以及改模型不递增revision。AgentRun增加可空modelSnapshot，SQL限定两个UUID/null字段并禁止改写。无新表，仍83张业务表；历史配置、批次、请求、价格、作品与账本不回填。升级先停旧API/Worker，迁移后同步更新两端和服务端，并由管理员明确设置两个全局模型。 统一配置流程见 [渠道与模型](CHANNELS.md#全平台统一模型2026-11-12)。

第44份迁移 `202611120002_agent_action_proposals` 新增 AgentActionProposal，共83张业务表，并扩展 AgentRun 状态 WAITING_APPROVAL（不占活跃名额）。提案绑定同用户任务、来源步骤、批准执行批次及模型价格版本，内容加密保存；SQL约束每对话一份待批准方案、修订递增、价格与归属固定、决定不可逆、执行批次唯一及记录保留。已有记录不改写，API/Worker/用户端需同步更新，见 [主动建议与批准](AGENT.md#主动建议与批准)。

追加第43份迁移 202611120001_agent_structured_memory，AgentMemory 增加可空 encryptedProfile（加密的版本化酒店资料、偏好、确认状态和原有资料参考），SQL拒绝空字符串，仍为82张业务表。原有密文、版本、Logo外键及作品/账务不改写。资料完整性由服务端统一校验，完成状态不能由旧跳过标记代替；所有执行入口及Worker复核。升级需先停止API/Worker，迁移后同步更新，见AGENT.md。

视图工厂追加 `202611110001_visual_food_promo_cards`，初始化餐饮两类10张、营销三类12张细分卡片，并约束发布配置与草稿的可选 `referenceMode` 只可为 primary/compose。未被管理员修改的6张旧种子卡停用，旧版本和自定义配置不改写；客房、自由创作及私有卡片保持。当前共42份迁移、82张业务表，服务端及两端需同步更新。

第三十八份`202611090006_announcement_rich_text`统一两栏目的版本化富文本正文，旧纯文本和图文数组按顺序转换，原content、图片引用、资产位置、展示状态及元数据保留。SQL限定节点/标记/属性、HTTP/HTTPS链接、深度12、总节点2000、文字5000字和图片20张；图片属性仅包含资产ID、宽度10–100%、对齐、说明及替代文字。图片READY触发器支持SYSTEM和OTA，共81张表；正文函数固定search_path，服务端及两端同步更新。详见[公告图文](ANNOUNCEMENTS.md)。

第三十六份`202611090004_ota_rule_standardization`仅为六份默认标题仍未修改的规则追加去后缀的当前快照，并复制截图引用；自定义标题/草稿、旧快照、启停和删除状态保留，重复执行不新增。第三十七份`202611090005_announcement_images`增加Announcement.body和AnnouncementAsset/AnnouncementImage两表，共81张表。body仅允许OTA栏目，SQL约束100个文字/图片块、5000字、20张图片及固定字段；引用要求图片READY，文章删除级联移除引用，文件删除受外键限制。正文存资产ID，content由文字和图片说明生成摘要；旧正文不改写、body保持NULL。

第三十五份`202611090003_ota_rule_simplification`为OtaRule增加`deletedAt`，删除时必须禁用，删除标记及配置不可再改写，已删除规则不能追加发布快照。迁移移除四条旧待核验申诉规则并清理其余草稿的解读字段，六套内置v1、其他管理员规则、不可变发布快照及分析关联保留。后台只读当前发布内容和草稿，不返回历史版本；业务模型只使用规则原文。仍79张表，旧迁移不改写，详见[OTA运营](OTA.md)。

第三十四份`202611090002_ota_builtin_rules`仅初始化六套用户指定的内置规则和不可变第一版配置，复用OtaRule/OtaRuleVersion，仍为79张表。平台/用途已有启用规则时保留原选择，未启用的旧草稿和历史版本均不覆盖；重复执行不会重新启用被撤下条目。案例与规则依据共同锁定到版本，原始来源按文件摘要固定追溯，无新表、账务变化或旧迁移改写，详见[OTA运营](OTA.md)。

第三十三份`202611090001_ota_platform_information`为Announcement增加`channel`（SYSTEM/OTA，旧行默认SYSTEM）、`platform`、`sourceName`、`sourceUrl`，区分系统公告与OTA平台信息。SQL要求OTA信息选择有效平台，SYSTEM不带OTA元数据，来源名称非空且链接限HTTP/HTTPS；原标题、正文、展示窗口和发布状态约束保留。索引增加栏目前缀。仍为79张表，旧规则、版本、记录和账务不修改，不自动转发或发布历史NEWS；API和两端需同步更新，见[OTA运营](OTA.md)。

第三十二份 `202611050005_review_advice` 为使用原内置提示词的差评模板追加新版本并切换当前指针，改为直接给申诉建议及参考分类。名称、默认模型、启停状态、自定义已发布提示词和自定义草稿保留；原模板版本及作品/请求/账务不改写。仅追加配置数据，仍为79张表；升级后同步更新服务端及两端，见 [OTA运营](OTA.md)。

第三十份 `202611050003_reference_limit_30` 扩展模型参考图与请求位置到30张，已有模型配置不自动调整。第三十一份 `202611050004_ota_operations` 增加11张OTA表，共79张表，并为运营版本增加同用户OTA来源外键，Material 增加可信排版来源及9000高的专用约束。模板/规则发布版本、作品版本和引用不可变；队列、容量与现有素材账户共用锁，原价格、请求和账本不改写。已完成二十九份十进制积分迁移的环境可追加升级，API/Worker/两端需同步更新，见 [OTA运营](OTA.md)。

第二十九份迁移 `202611050002_decimal_credits` 将全部内部积分数量统一为 BigInt 百分之一积分（100 = 1.00 积分），公开 JSON 为两位小数字符串；不改变人民币分、Token 或字节单位。模型价格 JSON 和搜索配置仍表达公开积分单价，应用解析为内部单位。搜索 SQL 允许零与两位小数，并校验 SearchRequest.unitCredits = 配置单价×100，零成功凭据合法。账本/版本不可变、账户锁和 epoch 规则保留。按用户要求仅空开发账务初始化；迁移发现已有 PlanVersion、CreditGrant、CreditReservation、CreditLedger 或 SearchRequest 会拒绝执行，不回写旧账务。共 29 份迁移、68 张表；服务端和两端必须同步更新。

第二十八份迁移 `202611050001_rolling_subscriptions` 改为固定 30 天，仅支持空开发库重建，不迁移旧自然月权益。PlanVersion 使用 periodCredits/billingDays=30，Subscription 删除月初锚点；SubscriptionPeriod.terminatedAt 标记升级提前结束；CreditGrant.revokedAt 标记撤销。CreditAccount、批次、模型及搜索请求保存 creditEpoch，升级时隔离旧请求。Order.kind/basePeriodId 锁定购买动作/目标周期，原 startsAt/endsAt 为不可变下单预览；实际排期来自关联周期，顺延追加审计。SQL 校验 720 小时、不重叠、批次与周期一致和请求 epoch 不可改写。表数仍为 68。

第二十七份追加迁移 `202611030002_generation_failure_policy` 增加 AiRequest.failureHandledAt/failureRefundedCredits，记录失败免收及补偿，约束非负、仅失败可关闭且不可复活；原结算凭据、账本及用量不改写。AgentRun.retryStepId 以同用户外键关联原失败步骤，校验同任务/工具范围且不可改写；活跃唯一索引去掉 RECONCILIATION。表数仍为 68，旧请求由更新后 Worker 分批收敛。先停止旧 API/Worker、应用迁移，再统一更新服务端和两端。

第二十六份追加迁移 `202611030001_agent_logo` 为 AgentMemory 增加可空 logoMaterialId，并以 (logoMaterialId,userId) 复合外键关联 Material(id,userId)，阻止跨账号引用，删除/更新源身份受 RESTRICT 保护。仅引用现有文件，不新增表，已有记忆/历史不回填或改写。Logo 更换沿用记忆 revision 及当前账号/素材锁，活跃请求通过 RequestMaterial 保护源文件，解除关联不删文件。当前共二十六份迁移、68 张表，部署前先停旧 API/Worker。

第二十五份追加迁移 `202611020004_agent_memory_scope` 给 AgentMemory 增加 encryptedFacts 与非负 profileRevision，保留事实密文的原认证加密用途。已有助手记忆账号的 OperationsProfile 密文与版本迁入助手并移除旧共享行，防止独立运营再次预填；其余账号的运营资料保留。偏好、记忆版本、引导及旧作品/请求/账本不变，总表数仍为 68。Agent 与运营分别保存资料，仅助手内部工具显式携带记忆上下文；升级先停旧 API/Worker，再迁移并统一更新。详见 AGENT.md。

追加第二十四份迁移 `202611020003_operations_restore_search_path`，将三个运营日期校验函数的 search_path 固定为 pg_catalog 与函数所属 schema，支持 pg_restore 清空会话搜索路径后的数据回填；普通 public 与隔离测试 schema 均适用。只修改函数配置，校验逻辑、不可变标记、节点数据和已发布迁移不改写，表总数仍为 68。函数局部设置见 [PostgreSQL ALTER FUNCTION](https://www.postgresql.org/docs/17/sql-alterfunction.html)。

运营内容更新追加 `202610310001_operations_content_config` 与 `202611010001_operation_node_rules` 两份迁移，合并后共二十三份迁移、68 张业务表。前者仅为仍停留初始版本的默认模板追加并启用新配置，已发布的自定义版本、默认模型和草稿保留；后者增加 OperationNode.rule/brief 与完整 JSON 日期约束，新增 21 个节日/区间节点，共 25 条。已有冬季节点公历日期保留，仅无日期节点转为默认冬季区间。节点按北京时间换算，不依赖服务器时区；历史作品继续原模板版本，见 OPERATIONS.md。

联网搜索追加第二十三份迁移 202611020002_agent_search，新增 SearchSettings、SearchConfigVersion、SearchRequest、SearchPage，总计 68 张业务表。AgentRun 锁定搜索配置版本；搜索请求经同用户外键和触发器匹配运行/步骤及单价，单独保存成功、空结果、失败与实际扣款。配置版本、完成后的搜索凭据与正文不可改写，所有历史不可删除。搜索和模型共用账户锁、批次分配及 SETTLE 流水，SearchRequest 为搜索结算凭据，CreditReservation 保持原模型用途。网页引用只属于本人任务，详见 AGENT.md。

智能助手最初追加第二十二份迁移 202611020001_agent，增加八张 Agent 表，总计 64 张业务表。原先共用的事实已由第二十五份迁移独立到 AgentMemory；偏好/引导按用户保存。任务、运行、步骤、消息与成果有同用户外键，成果版本匹配原请求。每用户唯一活跃运行，发布/消息/成果不可改写，删除/计数/停止不可回退。见 AGENT.md。

运营策划新增第十九份迁移 202610290001_operations，总计 56 张业务表。OperationsProfile 保存本人加密常用资料；OperationNode 管理营销节点；OperationTemplate/OperationTemplateVersion 管理草稿/发布；OperationCreation/OperationRevision 保存作品、父版本、AI/编辑来源、唯一操作与加密快照。SQL 约束场景、同用户请求/作品、父版本先后、文本模型类型、历史不可变及删除不可撤回。VisualCreation 增加可空运营来源，同用户复合外键与触发器保护归属和不可变性。旧数据与迁移不改写，见 OPERATIONS.md。

创作记录删除新增第十八份迁移 202610270001_visual_history_deletion，表总数仍为 50。VisualCreation.deletedAt 和 AiRequest.visualHistoryDeletedAt 只标记视图工厂入口删除，默认 NULL；删除标记设置后不可撤回/改写，版本、请求、素材、引用与账务记录保留。个人作品列表和写入复核删除标记，删除、提交及重命名共用个人账户锁。旧图片请求列表/导入/删除功能已移除，AiRequest.visualHistoryDeletedAt 及约束保留为历史兼容，不再提供对应写入口，本次不增加或改写迁移；见 VISUAL-FACTORY.md。

视图工厂新增第十七份迁移 202610260005_visual_factory，总计 50 张业务表。VisualTemplate/VisualTemplateVersion 管理草稿与不可变发布版本；VisualCreation/VisualRevision 保存用户作品、同作品父子关系、唯一请求和加密表单。SQL 约束发布指针不串模板、请求/作品同用户、场景匹配、父版本先于子版本及历史不可改写。十个初始用途随迁移创建，不修改旧生成/价格/素材/账本，见 VISUAL-FACTORY.md。

模型源为 prisma/schema.prisma。使用 PostgreSQL；本地 Compose 为 PostgreSQL 17。UUID 作为实体 ID，时间使用 timestamptz(3)，保存 UTC。Prisma UUID 由客户端生成，原生 SQL 插入时需要显式提供 ID。

## 实体

| 领域       | 表                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------- |
| 用户账号   | User、Session                                                                                  |
| 认证配置   | EmailVerification、SmtpSettings、StorageSettings、PlatformSettings、AuthRateLimit              |
| 模型       | Provider、ProviderModel、PlatformModel、ModelRoute、ModelPriceVersion                          |
| 套餐与订阅 | Plan、PlanVersion、Subscription、SubscriptionPeriod                                            |
| 积分       | CreditAccount、CreditGrant、CreditReservation、ReservationAllocation、CreditLedger             |
| 调用与素材 | AiRequest、AiAttempt、UsageRecord、GenerationJob、Asset                                        |
| 交易与治理 | Order、PaymentEvent、AuditLog、OutboxEvent、Announcement、AnnouncementAsset、AnnouncementImage |
| 微信支付   | WechatSettings、WechatConfiguration、WechatPayment、WechatReconciliation                       |
| 联网搜索   | SearchSettings、SearchConfigVersion、SearchRequest、SearchPage                                 |

```mermaid
erDiagram
  User ||--o| CreditAccount : funds
  User ||--o{ Subscription : subscribes
  User ||--o{ AiRequest : requests
  User ||--o{ Asset : owns
  Plan ||--o{ PlanVersion : versions
  PlanVersion ||--o{ Subscription : defines
  Subscription ||--o{ SubscriptionPeriod : divides
  SubscriptionPeriod ||--o| CreditGrant : issues
  CreditAccount ||--o{ CreditGrant : holds
  CreditGrant ||--o{ CreditLedger : records
  CreditGrant ||--o{ ReservationAllocation : allocates
  CreditReservation ||--o{ ReservationAllocation : splits
  AiRequest ||--o| CreditReservation : reserves
  PlatformModel ||--o{ ModelPriceVersion : prices
  PlatformModel ||--o{ ModelRoute : routes
  Provider ||--o{ ProviderModel : exposes
  ProviderModel ||--o{ ModelRoute : serves
  AiRequest ||--o{ AiAttempt : attempts
  AiAttempt ||--o| UsageRecord : measures
  AiRequest ||--o| GenerationJob : schedules
  GenerationJob ||--o{ Asset : produces
  Order ||--o| WechatPayment : pays
  WechatConfiguration ||--o{ WechatPayment : authenticates
  WechatConfiguration ||--o{ WechatReconciliation : reconciles
  WechatConfiguration |o--o{ WechatSettings : activates
```

## 用户数据边界

User 是业务数据和计费归属边界。当前共 68 张业务表。每个用户一个 CreditAccount，Subscription、Order、AiRequest、Asset 直接归属用户；周期、发放、冻结分摊、账本、上游尝试和用量通过含 userId 的复合外键保证同一用户。WechatPayment 经 Order 归属用户，个人接口仍需校验 Order.userId。

个人接口须从当前会话取得 userId，拒绝其他用户的数据。平台渠道、模型和套餐是共享配置，由 ADMIN 管理。尚未启用 RLS；历史账目关联使用 Restrict，不能级联删除资金记录。审计记录保存 actorId，不依赖组织实体。

## 不变量

- 用户邮箱入库前 trim + lowercase，数据库再次检查。
- 用户名必填且小写唯一，邮箱可为空；平台角色只允许 USER/ADMIN。注册不创建任何组织或酒店。
- EmailVerification 保存有用途/密码摘要/策略版本绑定的验证码 HMAC 和尝试次数；SMTP 密码仅保存认证加密密文，所有开关变更递增 PlatformSettings.authPolicyVersion。
- 同一用户只允许一个 ACTIVE/PAST_DUE 订阅（部分唯一索引）。
- 一个订阅同一 startsAt 只能有一个未退款且未提前终止的周期，每个周期只能产生一个发放批次；退款周期以 voidedAt 保留，允许重新购买对应月度周期。
- CreditGrant.sourceKey、CreditLedger.operationKey、PaymentEvent(provider,eventId)、OutboxEvent.dedupeKey 保证各自操作幂等。
- 请求幂等范围为用户；同 key 不同 payloadHash 的冲突由服务层处理。
- remaining 包含 held；必须 0 ≤ held ≤ remaining ≤ amount。跨表分配之和由共用计费核心在个人账户锁内维护，见 BILLING.md。
- 缓存 Token 是输入 Token 子集，不能重复计算；缺失实际用量或成本保留 NULL。
- 流水、审计、支付事件、套餐和价格版本只追加。SQL 触发器阻止 UPDATE/DELETE；订单金额/用户/版本/幂等键/周期快照禁止改写。数据库超级用户仍有绕过能力，生产必须分离迁移角色与应用角色。
- 套餐仅 CNY，周期固定 720 小时；SubscriptionPeriod.planVersionId 固定该期权益，续订采用新版本不会改变本期。Order 新增幂等标识、支付/退款时刻、有效窗口和同用户周期/订阅外键。
- 模型能力和价格 JSON 通过共享 Zod 校验；套餐当前仅月度积分和价格，entitlements.schemaVersion=1，其他模型权限以后接入。生成网关已实现锁定价格版本、实际用量计价和单次执行。

## 全新安装基线

按用户要求，已重建迁移并删除原有组织/酒店迁移，不提供旧数据兼容或转换：

- 202610230001_initial：当前 29 张表、枚举、索引和外键，包括账号/SMTP/渠道完整字段。
- 202610230002_integrity：用户名和角色、验证码/会话、渠道有效性、唯一有效个人订阅、资金约束、不可变账本/审计/套餐/价格触发器，以及未初始化的 PlatformSettings 单例。

只能在新的空数据库及新的 Docker 卷部署，不能向旧安装执行 update。此后新增迁移，不能改写已发布基线。Prisma schema 不表达全部 SQL 约束，禁止 db push。

新增 202610230003_billing：保留两份已发布基线，追加周期套餐版本、订单窗口/幂等/支付状态与快照保护、同用户复合外键、自然月校验、唯一待确认申请和支付事件只追加。共三份迁移，仍为 29 张表；可从当前无组织版本通过正式 migrate deploy 应用，不提供更早组织/酒店版本的数据转换。

## 下一阶段还需落实

账号/SMTP、邮箱找回密码、套餐订阅、30 天发放/到期、冻结/结算/释放/人工核对状态、用户模型网关与图片 Outbox、微信 Native 和交易对账已实现。账务服务锁个人账户，限制同一有效订阅、同套餐连续续订及唯一周期发放。后续仍需：邮箱变更、在线退款和供应商账单自动对账。

新增 202610230004_storage：StorageSettings 单例、加密凭据与配置 revision、有效期/启用前提约束；Asset.storageDriver 区分本地/COS，已有记录标为 cos、新增默认 local。

新增 202610240001_announcements：Announcement 保存公告正文、发布和置顶状态及可选的展示窗口；SQL 约束要求标题、正文非空、展示结束晚于开始，并使发布状态与发布时间一致。共五份迁移、31 张表；不改写已发布迁移。

新增 202610240002_generation：AiRequest 保存用途、加密输入/结果、错误码、执行租约和完成时间；AiAttempt 增加路由配置快照。SQL 校验用途和租约状态，禁止改写请求归属、幂等参数、用途及加密输入，UsageRecord 只追加。共六份迁移，仍为 31 张表；生成请求/冻结/图片任务/Outbox 同事务提交，实际用量/状态/结算/素材元数据同事务完成。详见 GENERATION.md。

新增 202610240003_wechat_native：WechatSettings 单例与 revision/启用条件、只追加 WechatConfiguration 加密配置版本、WechatPayment 原扫码单/租约/收款凭据/开通核对状态、WechatReconciliation 异步日账单及不可变完成报告。商户单号、系统订单和微信交易号唯一；配置/订单/商品描述与到账快照不可改写，资金收据及报告不可删除；订单 paymentProvider 扩展为 WECHAT 且一旦绑定不得更改。共七份迁移、35 张表，不改写之前迁移。详见 WECHAT-PAY.md。

新增 202610240004_password_recovery：EmailVerification 允许 `RESET_PASSWORD`，数据库要求此用途具备 userId 与 credentialHash；保留原有次数、邮箱归一化和有效期约束。OutboxEvent 增加认领租约、尝试次数、下次尝试时间和固定错误码，次数不可为负；找回邮件只保存绑定事件 UUID 的认证加密正文，投递后清空。共八份迁移，仍为 35 张表。升级使用正式迁移入口，不改写已发布文件。

新增 202610240005_cos_domains：StorageSettings 增加 endpoint（COS 配置必填）及可空的 cdnDomain。既有桶按 bucket/region 回填原官方 Endpoint，保留启用和测试状态；SQL 约束 Endpoint 与桶/地域匹配，公开 CDN 为归一化 HTTPS 根域名。共九份迁移，仍为 35 张表。上传/删除使用 Endpoint，下载按可选公开 CDN 分流，详见 COS.md。

新增 202610240006_reference_images：ReferenceImage 保存参考图用户归属、实际位置、尺寸/摘要、状态/期限与清理租约；RequestReference 用同用户复合外键关联请求且只追加。位置、摘要与用户不可改写，清理后保留元数据。ProviderModel 增加显式图片输入方式、数量及 Token 预算，StorageSettings 增加 1–30 天保留期。共十份迁移、37 张表，不改写原迁移。详见 REFERENCE-IMAGES.md。

新增 202610240007_wechat_login：SocialLoginSettings、ExternalIdentity、OAuthTransaction 及 Session 认证来源和同用户外键，合计十一份迁移、40 张表。微信身份双向唯一，关系不可修改或删除；不提供解绑/换绑。邮件证明新增 WECHAT 用途，保留密码找回原约束。详见 WECHAT-LOGIN.md。

新增 202610240008_cos_custom_endpoint：放宽 StorageSettings 的 Endpoint 官方域名匹配限制，支持已绑定的自定义 HTTPS 源站，保留必填与根域名格式约束。配置、凭据、启用和测试状态不变。合计十二份迁移，仍为 40 张表。

登录邮箱验证码已按用户要求移除；密码及微信登录不新增证明字段。已发布 Session.emailMfaVerified 与验证码历史用途字段保留用于兼容，不再作为登录会话有效性的前提。

新增第十三份迁移 202610260001_image_model_options：ProviderModel 参考图默认/上限扩为 9、RequestReference 位置扩为 0–8，移除 imageTokenBudget，新增 imageSizes/defaultImageSize 与 1K 白名单/唯一性/默认值 CHECK。旧上限 4 扩为 9，更小配置保留；价格 JSON 和历史快照不改写，模型按张单价由管理员手动追加。仍为 40 张表，不改写已发布 SQL。

新增第十四份迁移 202610260002_postpaid_generation：CreditReservation 新增 billingMode，旧记录默认 RESERVED 并保留；POSTPAID 凭据只能在完成后以实际金额 SETTLED，可为零且必须带 resolvedAt。SETTLE 流水兼容 deltaHeld=0 的直接扣费和旧冻结结算，其他资金/只追加约束不变。已有模型默认比例统一为 auto 并加入 SQL 限制，价格和旧冻结/分配/流水不回写，仍为 40 张表。部署同步更新 API、Worker、用户端和管理后台。

新增第十五份迁移 202610260003_capped_generation_charge：POSTPAID 凭据允许 0 ≤ settled ≤ amount，amount 保存完整计价、settled 保存实际扣除，差额免收不形成欠款；RESERVED 与账本约束不变，不改写旧记录。余额、流水和用量快照继续同事务落库，仍为 40 张表。

新增第十六份迁移 202610260004_material_library：MaterialSettings、StorageAccount、Material、MaterialFile、StorageReservation、RequestMaterial，合计 46 张表。原图/缩略图/参考派生保存实际位置与计容状态，配额默认 1 GiB、可单用户覆盖；内部容量预留与积分独立。旧 ReferenceImage/Asset/RequestReference 保留 ID 和原位置并映射，不再使用旧期限；请求、账本、墓碑只追加或保留。SQL 校验同用户复合外键、文件/容量范围、不可变位置/摘要与不可逆删除。升级先停止旧 API/Worker 和前端，迁移后统一更新，见 MATERIALS.md。
