# 数据库设计

安装基线为 `202611170001_initial`（77张表），追加 `202611170002_agent_capabilities` 后共84张业务表。首次使用空数据库安装；已安装该基线的环境通过正式迁移追加Agent能力，不重写基线。基线包含平台模板与规则、约束、索引和触发器，追加迁移包含Skill版本、计划、经验、素材理解及OTA关联，详见[Agent能力](AGENT-SKILLS.md)。

视图工厂追加 `202611170003_visual_batch_options`、`202611170004_visual_free_price`、`202611170005_visual_tableware_references`，新增VisualBatch、VisualBatchItem和VisualFreePriceVersion，共87张业务表。追加迁移保留主线基线与Agent能力；批次原图/共用餐具使用同用户外键，批次输入和价格版本不可改写。详见[视图工厂](VISUAL-FACTORY.md)。

模型源为 prisma/schema.prisma。使用 PostgreSQL；本地 Compose 为 PostgreSQL 17。UUID 作为实体 ID，时间使用 timestamptz(3)，保存 UTC。Prisma UUID 由客户端生成，原生 SQL 插入时需要显式提供 ID。

`202611170006_markdown_skills` 新增 UserAgentSkill、AgentRun.skillSelectionVersion，并移除 AgentExperience，当前总表数仍为87。技能原文和元数据复用草稿/发布版本 JSON，旧版本不可改写；升级会清除经验记录，先停旧 API/Worker 并备份。详见[Markdown技能](AGENT-SKILLS.md)。

`202611170007_agent_skill_lifecycle` 新增技能自动选用权限、自动批次版本和上下文清理约束。永久删除事务清理技能快照与私有执行缓存，并级联删除技能版本、用户选择和加载关系。计费记录保留，总表数仍为 87。详见[技能管理](AGENT-SKILLS.md)。

`202611180001_agent_task_feedback` 新增 `AgentTaskFeedback`，按用户和任务保存一次可覆盖的体验反馈，并提供管理员聚合查询。反馈不保存完整提示词、模型思考或交付正文。

`202611220001_material_folders` 新增 `MaterialFolder`，总表数增至 89。素材通过含 `userId` 的复合外键关联个人文件夹。删除文件夹时，同一事务将其素材移回未分类并保留文件。

`202611220001_agent_starter_cards` 为 `AgentSettings` 追加快捷卡片数组和独立修订号。未设置时读取内置卡片，已保存的空数组表示隐藏卡片。总表数仍为 89。

`202611230002_promotion_center` 增加 8 张推广相关业务表，总表数增至 97。账户余额使用有符号 BigInt，单位为百分之一积分，允许负余额。`202611240007_current_promotion_rule` 将 `PromotionRule` 改为单行当前配置，修订号用于防止旧编辑覆盖。已有 `PromotionOrder` 按原引用补齐不可变的待结算时长和线下计奖条件，`PromotionReward` 保留受益人和锁定比例。详见[推广中心](PROMOTION.md)。

`202611230003_promotion_mall` 新增 `PromotionProduct` 和 `PromotionRedemption`，总表数增至 99。兑换单保留商品与价格快照，兑换流水通过含 `userId` 的外键关联订单，每单扣分和退分各最多一条。数据库约束保护兑换状态和全局唯一的支付宝交易流水号。

`202611230004_retain_upgrade_credits` 允许套餐周期提前结束后保留原积分批次。批次开始、到期和额度仍须与原周期和套餐版本一致。历史撤销批次继续保留原撤销时刻；迁移只更新约束函数。

`202611230005_daily_check_in` 新增 `DailyCheckInSettings` 和 `DailyCheckIn`，总表数增至 101。签到记录按账号和北京时间日期唯一且不可修改，使用含 `userId` 的外键关联订阅周期及积分批次。签到批次的周期归属通过签到记录保存，套餐批次继续使用唯一的 `CreditGrant.periodId`。

`202611230006_current_agent_skills` 将技能当前 Markdown 存入 `AgentSkill.config`，删除 `AgentSkillVersion` 和历史内容，总表数减至 100。旧批次的失效技能引用和私有执行缓存同步清理。用户选择、已交付消息和原计费记录保留。详见[技能管理与升级](AGENT-SKILLS.md)。

`202611230007_subscription_gifts` 新增 `SubscriptionGift`，总表数增至 101。每个赠送周期最多一个赠送记录，通过含 `userId` 的复合外键关联周期，按用户及请求标识去重。授权及撤销记录保留，数据库禁止改写赠送原始字段和已登记撤销。周期排期和积分沿用已有约束。

`202611230008_current_model_prices` 将当前已生效的价格迁入 `PlatformModel.creditRates`，将原请求的锁定费率迁入不可改写的 `AiRequest.creditRates`。助手图片提案继续用原单价复核，直接关联平台模型。旧模型价格版本表随迁移删除，总表数为 100。

`202611240001_promotion_product_image_storage` 新增 `PromotionProductImage`，总表数增至 101。商品最多关联一个文件，每件商品有一种有效图片来源。遗留内嵌图片由 Worker 迁移并校验外部文件后清除。文件记录保存实际存储位置、内容摘要和清理状态。

`202611240002_registration_trials` 增加 `Plan.kind`、单例 `RegistrationTrialSettings` 和每用户唯一的 `RegistrationTrial` 记录，累计 103 张业务表。发放记录关联同一用户的订阅周期，校验零价、仅赠送类型和到账积分来源，禁止改写。发放事务在锁定配置后检查北京时间当日名额，再同时写入周期、积分、流水和记录。每日不限使用空上限值。

`202611240003_plan_material_quota` 给不可变的 `PlanVersion` 增加可空的 `materialQuotaBytes`，校验容量为 1–1024 GiB 的整数倍。旧版本为空，沿用个人配额或平台默认值。部署先应用迁移，再同步更新 API、Worker 和前后台。

`202611240004_direct_promotion` 限制新推广归因、规则和奖励快照只使用一级推广。当前规则存在二级比例时，迁移追加仅保留一级比例的版本。历史归因、规则、奖励和流水保留，原奖励仍可结算和冲正。

`202611240005_plan_sales` 在不可变的 `PlanVersion` 追加活动价、起止时间和划线显示开关。旧套餐版本默认无活动。订单新增写入校验按下单时间和锁定套餐版本复核活动订单金额，已创建订单沿用不可变的 `Order.amountMinor`。

`202611240006_current_plans` 保留每个套餐最新一份配置，将订单与订阅周期原先引用的名称、平时售价、积分、容量和权益回填到各自记录，再删除 `PlanVersion`，总表数为 102。旧订单继续使用原成交金额。旧套餐名称按迁移前对应套餐的现有名称回填，迁移后新记录会锁定当时的名称。部署先备份数据库并停旧 API 和 Worker，应用迁移后再同步更新各应用。

`202611240008_promotion_subscription_mall` 新增 `PromotionUserGroup`、`PromotionGroupMember` 和 `PromotionProductAudience`，总表数为 105。初始化空的「推广经理」组。旧商品和兑换单迁移为现金类型，商品默认对所有登录用户开放。订阅兑换通过含 `userId` 的唯一复合外键关联周期，保持商品、金额或权益快照及每单唯一扣分、退分流水。现金与订阅各自适用对应的字段和状态约束。

`202612010001_video_tool_settings` 新增 `VideoToolSettings`，总表数为 106。三条内置记录各自保存时长单价、声明开关和正文，使用独立修订号防止覆盖并发修改。单价沿用百分之一积分，空值表示待定价。

`202612020001_video_models` 扩展现有表。`PlatformSettings.videoModelId` 引用视频平台模型，并纳入全局配置修订检查。`ProviderModel.videoProfiles` 存放已配置规格，`GenerationJob` 的视频阶段和下次执行时间支撑提交及查单恢复。素材文件约束增加 MP4 原件及 64 MiB 上限。总表数仍为 106。

`202612030002_video_covers` 为素材记录增加视频封面的调度时间和尝试次数。新视频发布时登记首帧任务，成片封面复用现有 `MaterialFile` 的缩略图角色。

`202612110001_customer_support` 增加单行 `CustomerSupportSettings`，总表数增至 107。初始配置为空。二维码转换为长边不超过 512 像素的 PNG，与选填说明在同一事务保存。教程链接和客服设置分别使用修订号防止并发覆盖。图片随数据库备份，保存记录进入后台审计。

`202612160001_admin_console_handoff` 为 `Session` 增加成对的后台跳转码摘要和有效期。摘要唯一，每个来源会话最多持有一个待兑换的码。

`202612160002_home_cases` 增加 `HomeCase`，总表数增至 108，记录公开首页案例的标题、说明、排序、修订号和图片。内置案例保存静态图片路径，管理员上传时保存重新编码的 WebP。迁移初始写入五张示例，管理后台可编辑及删除。

`202612170001_hotel_suppliers` 新增 `HotelSupplier`、`HotelSupplyProduct` 和 `HotelSupplyImage`，总表数增至 111。供货价与建议售价使用 Decimal，并分别记录单位。起订量和起订单位独立保存。产品及图片顺序在事务提交时检查唯一性。产品图片转换成 WebP，与供应商资料一同提交。记录按供应商的上架状态对外展示。

`202612190001_check_in_expiration` 为签到设置增加有效期模式与时长，默认从领取起计 24 小时。签到发放触发器按当时配置验证批次到期时间。永久签到积分以空到期时间表示，其他批次继续要求有到期时间。

`202612190001_supply_categories_and_series` 为商品增加展示品类和系列，移除商品序号的五款限制。新增 `HotelSupplyCategoryListing` 和 `HotelSupplyCategoryCover`，总表数增至 113。品类上架登记以品类为主键，同一品类同时由一家已上架供应商展示。封面按供应商和品类保存，与商品图片各自上传。上下架、商品资料、封面和品类占用在同一事务更新。旧标签全部能映射到同一新品类且不存在多个已上架供应商时，迁移会回填商品品类。其他旧商品保留原资料和链接，管理员可在编辑时明确选择品类。

`202612190002_check_in_streak` 扩展签到配置，保存奖励模式及按天排序、以百分之一积分为单位的整数数组。已安装环境沿用原固定奖励。连续签到档位查询使用原签到日期记录，发放的实际积分继续记录于原积分批次及流水。

## 实体

| 领域       | 表                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 用户账号   | User、Session                                                                                                                        |
| 认证配置   | EmailVerification、SmtpSettings、StorageSettings、PlatformSettings、AuthRateLimit                                                    |
| 模型       | Provider、ProviderModel、PlatformModel、ModelRoute                                                                                   |
| 套餐与订阅 | Plan、Subscription、SubscriptionPeriod、SubscriptionGift                                                                             |
| 积分       | CreditAccount、CreditGrant、CreditReservation、ReservationAllocation、CreditLedger、DailyCheckInSettings、DailyCheckIn               |
| 推广       | PromotionCode、PromotionReferral、PromotionRule、PromotionOrder、PromotionReward、PromotionRefund、PromotionAccount、PromotionLedger |
| 调用与素材 | AiRequest、AiAttempt、UsageRecord、GenerationJob、Asset                                                                              |
| 交易与治理 | Order、PaymentEvent、AuditLog、OutboxEvent、Announcement、AnnouncementAsset、AnnouncementImage                                       |
| 微信支付   | WechatSettings、WechatConfiguration、WechatPayment、WechatReconciliation                                                             |
| 联网搜索   | SearchSettings、SearchConfigVersion、SearchRequest、SearchPage                                                                       |

```mermaid
erDiagram
  User ||--o| CreditAccount : funds
  User ||--o{ Subscription : subscribes
  User ||--o{ AiRequest : requests
  User ||--o{ Asset : owns
  Plan ||--o{ Subscription : defines
  Plan ||--o{ SubscriptionPeriod : identifies
  Plan ||--o{ Order : identifies
  Subscription ||--o{ SubscriptionPeriod : divides
  SubscriptionPeriod ||--o| CreditGrant : issues
  CreditAccount ||--o{ CreditGrant : holds
  CreditGrant ||--o{ CreditLedger : records
  CreditGrant ||--o{ ReservationAllocation : allocates
  CreditReservation ||--o{ ReservationAllocation : splits
  AiRequest ||--o| CreditReservation : reserves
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

User 是业务数据和计费归属边界。每个用户一个 CreditAccount，Subscription、Order、AiRequest、Asset 直接归属用户；周期、发放、冻结分摊、账本、上游尝试和用量通过含 userId 的复合外键保证同一用户。WechatPayment 经 Order 归属用户，个人接口仍需校验 Order.userId。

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
- 流水、审计和支付事件只追加。SQL 触发器保护生成请求的锁定费率，以及订单和订阅周期锁定的套餐权益、订单金额、用户及幂等键。数据库超级用户仍有绕过能力，生产必须分离迁移角色与应用角色。
- 套餐仅 CNY，周期固定 720 小时；当前套餐配置存于 Plan。Order 和 SubscriptionPeriod 保存各自锁定的权益，续订不会修改本期。Order 新增幂等标识、支付/退款时刻、有效窗口和同用户周期/订阅外键。
- 模型能力和价格 JSON 通过共享 Zod 校验。套餐可在`Plan.entitlements` JSON 中保存 `schemaVersion: 1` 和有序的 `displayBenefits` 文案。套餐配置缺少 `displayBenefits` 时回退到系统默认清单。生成网关使用请求提交时锁定的费率及实际用量计价。

`202612290001_persistent_sessions` 允许 `Session.expiresAt` 为空以表示长期会话。迁移保留旧记录的截止日期，避免恢复已经过期的登录。有效旧会话通过认证时由 API 更新为长期会话。升级需同步更新 API、Worker 和前端。

## 全新安装基线

使用单份202611170001_initial基线，在空数据库执行pnpm db:migrate后再执行pnpm db:seed。初始化只创建下架套餐，不创建默认管理员、渠道凭据或付费订阅；重复执行不会重复创建套餐。

基线包含77张业务表及全部平台初始模板、规则、索引、CHECK、同用户外键、不可变触发器和作用域校验函数。函数使用创建时的搜索路径，以支持public安装和隔离测试schema。Prisma schema不表达全部手工外键和SQL约束，应以迁移SQL为准，禁止用db push替代迁移。

开发重部署使用空数据库和新任务队列，API、Worker与两端同步更新。后续修改追加迁移，禁止改写已发布基线。

## 后续范围

在线退款、供应商账单自动对账以及更细的运行监控继续独立实施。
