# 当前状态

日期：2026-10-23。已完成 Phase 0 基础工程、Docker/GHCR/Bash 部署，以及 Phase 1 账号、会话、工作空间与酒店权限。

## 已交付

- 四应用：Next.js 用户端、React/Vite/Ant Design 后台、NestJS API、BullMQ Worker；PostgreSQL、Redis、腾讯云 COS 适配器。
- 34 张 Prisma 表与三份有序 SQL 迁移；租户复合外键、唯一有效订阅、资金检查、不可变账本/审计、唯一工作空间所有者、邀请角色约束。
- 网页仅设置用户名密码初始化首位平台管理员，数据库锁保证只能初始化一次；默认仅用户名密码注册登录、Argon2id 哈希、自动 OWNER 工作空间和零积分账户。
- 可选 SMTP 后台配置、密码认证加密、测试发信、邮箱绑定；开启后注册和每次登录要求邮件验证码，旧无邮箱账号先校验原密码再补绑。认证策略变更吊销旧会话与挑战。
- HttpOnly/SameSite/Secure 会话 Cookie、CSRF 与 Origin 校验、共享数据库限流、设备会话/吊销/登出/改密；凭证只存摘要。
- 平台 ADMIN/USER、组织 OWNER/ADMIN/MEMBER、酒店 ADMIN/MEMBER/VIEWER 分层授权；站内/邮件邀请、接受/撤销、酒店分配、成员角色、移交所有权、移除时回收权限；平台角色和套餐等级不绕过租户边界。
- 后台用户分页查询、账号启停、平台角色授权及组织概览；敏感变更需管理员密码，吊销目标会话。
- 完整 Compose、多阶段镜像、GHCR 发布；deploy.sh 交互部署、凭据保留、固定版本、更新备份与失败重试保护。
- 部署向导及 configure 命令支持用户端/后台的域名、内网 IP、自定义端口；保留 CSRF 白名单，Cookie 根据实际外部 HTTP/HTTPS 设置，兼容反代终止 TLS。
- 中文开发约定、设计/接口行为/权限矩阵和开发环境；详见 docs/IDENTITY.md、docs/CI.md、docs/DEPLOY.md。

## 本机已验证

| 检查                                 | 结果                                                           |
| ------------------------------------ | -------------------------------------------------------------- |
| Prisma 生成/校验、ESLint、TypeScript | 通过                                                           |
| 单元/API                             | 17 项通过                                                      |
| 数据库约束与身份/SMTP/权限集成       | 31 项通过，完整三份迁移，真实 Prisma/HTTP 和本地 SMTP          |
| 用户端、后台、API/Worker 生产构建    | 通过                                                           |
| Chromium 浏览器                      | 4 项通过；真实注册登录、协作、设备退出、后台邮件配置与投递验证 |

合计 52 项。项目主 CI 还会使用真实 PostgreSQL 验证并发事务、在 Linux 构建镜像并运行 Compose/部署生命周期；云端结果以当前提交的 [Actions](https://github.com/MasterChiefCN/hotel-ai-platform/actions) 为准。

## 限制和后续

- 当前 Windows 无 Docker，容器验证依赖云端；本地身份集成测试用 PGlite Socket，不能替代多连接 PostgreSQL 的并发验证。
- 未提供真实 SMTP/COS 凭据，未发外部邮件或调用腾讯云。SMTP 本机协议测试通过，生产服务需配置后手动测试。
- 未实现密码找回、邮箱更换、TOTP/恢复码、企业 SSO。SMTP 开启后没有跳过邮件验证的公共登录后门，需保障邮件服务可用。
- 平台管理员只有账号/配置/组织概览权限；酒店数据权限仍需有效租户成员。后续每个酒店业务接口必须接入相同授权。
- 默认部署绑定回环地址；公开部署建议 HTTPS，须配置正确前端来源、生产密钥、私有 COS 和备份。认证策略与计费套餐权益独立。
- 后台按模块懒加载，Ant Design 公共包仍有大块体积提示，不影响构建。
- 渠道模型、价格、订阅与积分业务、LLM/图片调用、Outbox、支付、OTA/营销工具仍待后续模块实现。

下一步：Phase 2 渠道与模型目录。仓库：[MasterChiefCN/hotel-ai-platform](https://github.com/MasterChiefCN/hotel-ai-platform)。
