# 游客模式（无状态只读预览与软拦截转化）

本平台采用 **方案 A：无状态只读预览 + `/api/v1/public/*` 白名单 + 软拦截引导转化**。游客可在不创建临时账号、不产生脏数据、不弱化任何现有鉴权接口的前提下浏览控制台核心功能与真实公开目录。

## 设计原则与安全边界

- **零新表、零角色扩展**：数据库继续仅允许 `USER` 与 `ADMIN` 两种平台角色，业务表总数维持 105 张。通过追加迁移 [`202612030001_guest_mode`](../prisma/migrations/202612030001_guest_mode/migration.sql) 为 `PlatformSettings` 增加 `guestModeEnabled`（默认 `false`）与 `guestModeRevision`，为 `AgentSettings` 增加 `guestShowcase` JSONB 字段与 `guestShowcaseRevision`。
- **严格隔离私有与写接口**：现有 `SessionGuard` / `CsrfGuard` / `PlatformGuard` 接口在游客模式下维持原样返回 `401`/`403`；不会为游客签发真实或虚拟 Cookie，也不会写入账务、素材库、历史记录或酒店记忆。
- **白名单脱敏输出**：所有游客预览数据均经独立 [`PublicGuestController`](../apps/api/src/modules/public/public-guest.controller.ts) 提供（`GET` 只读 + IP 限流 + `guestModeEnabled` 开关实时校验，关闭后统一返回 `403`）。严禁透出以下内容：
  - 技能底层 Markdown 指令与提示词（`AgentSkills.publicList()` 仅返回名称、简介、分类与 `autoSelectable`）；
  - 视图工厂与 OTA 提示词文本、AI 规则原文及底层模型/供应商标识；
  - 私密/受限积分商城商品（`restricted: true` 或 `active: false`）；
  - 未发布草稿或过期公告；
  - 任何用户的个人酒店档案、素材图片、积分余额或任务记录。

## 管理员控制项

1. **控制台游客模式总开关（管理后台 `#platform-settings`）**
   - 对应接口：`GET/PATCH /api/v1/admin/platform-settings`（校验 `revision` 乐观锁与 `AuditLog` 审计记录）。
   - 控制用户端 `/api/v1/auth/options` 返回的 `guestModeEnabled` 布尔值（同时一并返回 `registrationTrialEnabled`），控制首页「游客进入控制台」、登录/注册页「先以游客身份体验控制台」入口及 `/dashboard/*` 无会话放行或重定向登录。
2. **智能助手游客示例来源（管理后台 `#agent/guest-showcase`）**
   - 对应接口：`GET/PATCH /api/v1/admin/agent/guest-showcase`。
   - 支持三种展示模式：
     - `builtin`（默认）：由前端 [`guest-demo.ts`](../apps/web/app/dashboard/agent/guest-demo.ts) 提供内置精选酒店示范案例；
     - `custom`：管理员自定义标题、示例提问、计划目标、执行步骤、Markdown 示范回复及配套视觉提案；
     - `task`：选取当前登录管理员自己名下已完成任务（严格校验证明归属与状态，对外剥离酒店档案、个人素材与原始运行明细）。
   - 若同时存在管理员配置示例与内置案例，游客端可一键对比切换阅读。

## `/api/v1/public/*` 公开接口清单

| 路径                                                   | 用途                                         | 脱敏规则                                                             |
| ------------------------------------------------------ | -------------------------------------------- | -------------------------------------------------------------------- |
| `GET /api/v1/public/announcements`                     | 公告与 OTA 平台信息列表                      | 仅返回已发布且在北京时间有效窗口内的条目                             |
| `GET /api/v1/public/announcements/:id`                 | 公告详情与上下篇元数据                       | 草稿/过期返回 `404`                                                  |
| `GET /api/v1/public/announcements/:id/images/:assetId` | 公告正文内联图片                             | 校验属于已发布且未过期公告后返回图片流                               |
| `GET /api/v1/public/visual-factory/templates`          | 视图工厂 4 场景卡片目录                      | 复用脱敏目录与能力摘要（无底层提示词或模型 ID）                      |
| `GET /api/v1/public/ota/catalog`                       | OTA 三工具场景元数据与单价                   | 不含内部规则原文与提示词                                             |
| `GET /api/v1/public/agent/showcase`                    | 助手概览、快捷卡片、公开技能摘要与管理员示例 | 剥离技能正文与私有数据；未配置自定义/任务示例时 `sample` 返回 `null` |
| `GET /api/v1/public/promotion/overview`                | 推广活动开放状态与公开返佣/核对周期          | 不返回个人推广码、账本或下线统计                                     |
| `GET /api/v1/public/promotion/mall/products`           | 积分商城公开商品列表                         | 仅 `active: true` 且 `restricted: false`                             |
| `GET /api/v1/public/promotion/mall/products/:id/image` | 公开商城商品封面图                           | 同上校验商品可见性                                                   |

## 用户端体验与软拦截转化

- **克制去噪的导航与顶栏**：游客端保留与已登录态一致的侧边栏与页面结构，不在各页叠加全局游客横幅或逐项状态标签；仅在控制台顶栏右侧提供紧凑的「登录 / 注册」入口与侧边栏底部「未登录」账号行。
- **统一鉴权弹窗（`AuthGateModal`）**：位于 [`DashboardShell`](../apps/web/app/dashboard/shell.tsx)，各模块在游客触发写操作或个人功能时调用 `requireAuth({ actionLabel, returnTo, preserveNote })`。
- **回跳与草稿恢复（[`guest-intent.ts`](../apps/web/app/guest-intent.ts)）**：
  - 将 `returnTo` 校验（`safeReturnTo` 仅放行站内 `/dashboard*` 路径并阻断开放重定向）存入 `sessionStorage`；
  - 将游客在智能助手或 OTA 工具中填写的表单草稿分别保存在 `hotel-ai:guest-draft:*`（1 小时有效期）；
  - 注册或账号/微信登录成功后自动跳回原工作台并恢复已填草稿，降低注册转化阻力。

## 各控制台模块游客行为对照

| 模块                                 | 游客可见内容                                                                                                                                               | 软拦截触发时机                                       |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 概览 `/dashboard`                    | 与已登录一致的 3 卡资产排布、3 步上手指南、快捷工作台与系统公告                                                                                            | 点击同步个人资产、完善酒店档案或查看个人积分流水     |
| 智能助手 `/dashboard/agent`          | 默认进入原生欢迎页，可通过左下「示范对话」卡片或顶部「示范对话」弹窗以原生对话流样式（`.agent-in-chat` + `<ArtifactPreview>`）浏览管理员示例与平台精选案例 | 配置酒店档案、自定义启用技能、点击配图提案或发送提问 |
| 系统公告 `/dashboard/announcements`  | 完整列表、筛选、检索、双栏阅读与图片灯箱                                                                                                                   | 无写操作                                             |
| 视图工厂 `/dashboard/visual-factory` | 4 大场景卡片墙、积分价格、工作台参数预览、交互式修前后对比滑块                                                                                             | 上传参考图、保存个人卡片、提交生成或查看创作记录     |
| OTA 运营 `/dashboard/ota`            | 差评/报备/详情页双栏结构预览、平台信息与打码上传示例                                                                                                       | 提交 AI 分析、保存详情页、导出排版或查看运营记录     |
| 素材库 `/dashboard/materials`        | 功能与 1 GiB 私有存储说明引导卡                                                                                                                            | 上传素材、查看个人素材画廊                           |
| 订阅与积分 `/dashboard/billing`      | 公开上架套餐、促销价对比、新用户体验积分提醒、计费规则                                                                                                     | 开通套餐、每日签到、查看个人账务                     |
| 推广中心 `/dashboard/promotion`      | 公开佣金比例/核对期规则、非限购商城商品预览                                                                                                                | 生成专属海报或发起积分兑换                           |
| 账号设置 `/dashboard/settings`       | 账号安全体系与微信/邮箱绑定说明引导卡                                                                                                                      | 进入登录后设置流程                                   |
