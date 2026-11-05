# 业务模块

已实现 identity（账号、会话、CSRF、验证码）、mail（SMTP）、storage（本地私有文件、COS 加密配置/测试/开关）、platform（普通用户/管理员守卫与平台管理）、channels（渠道/模型/路由/价格）、billing（套餐/30 天订阅/积分/订单/人工收款与退款登记）。权限矩阵与账号策略见 docs/IDENTITY.md，账务核心供 API/Worker 共用，见 packages/billing 和 docs/BILLING.md。AppModule 显式注册并使用依赖注入，便于真实数据库/SMTP 测试。

generation 已接入用户文本 SSE、图片 Outbox/BullMQ、实际积分结算、私有素材和人工核对，复用 packages/generation 与 packages/billing；announcements 提供公告管理与用户列表。payments 接入微信 Native 配置、扫码、原文验签回调、查单/关单及异步交易日账单对账；复用 packages/payments 和账务事务，不能根据未验签通知或 CSV 发积分。规则见 docs/GENERATION.md、docs/WECHAT-PAY.md。每次完成可验收纵向流程，规则见根目录 AGENTS.md 和 docs/ROADMAP.md。
