# 业务模块

已实现 identity（账号、会话、CSRF、验证码）、workspaces（租户与酒店权限）、mail（SMTP）、platform（后台守卫与平台管理）。权限矩阵与账号策略见 docs/IDENTITY.md。AppModule 显式注册并使用依赖注入，便于真实数据库/SMTP 测试。

后续按 providers、models、plans、subscriptions、billing、generation、audit 扩展。每次完成可验收纵向流程，不创建空 Service 或模拟成功接口。规则见根目录 AGENTS.md 和 docs/ROADMAP.md。
