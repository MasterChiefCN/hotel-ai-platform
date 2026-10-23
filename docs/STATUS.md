# 当前状态

日期：2026-10-23。已完成 Phase 0 基础工程、Docker/GHCR/Bash 部署，以及 Phase 1 账号、会话与普通用户/管理员权限、Phase 2 渠道与模型目录。

## 已交付

- 用户端与管理后台统一蓝色主色、浅蓝背景和中性色边框。
- 四应用：Next.js 用户端、React/Vite/Ant Design 后台、NestJS API、BullMQ Worker；PostgreSQL、Redis、腾讯云 COS 适配器。
- 29 张 Prisma 表与两份全新安装基线；userId 复合外键、唯一有效个人订阅、资金约束和不可变账本/审计。按用户要求重建，不支持旧环境升级或复用旧数据库/卷。
- 网页仅设置用户名密码初始化首位平台管理员，数据库锁保证只能初始化一次；默认仅用户名密码注册登录、Argon2id 哈希、个人零积分账户。
- 可选 SMTP 后台配置、密码认证加密、测试发信、邮箱绑定；开启后注册和每次登录要求邮件验证码，旧无邮箱账号先校验原密码再补绑。认证策略变更吊销旧会话与挑战。
- HttpOnly/SameSite/Secure 会话 Cookie、CSRF 与 Origin 校验、共享数据库限流、设备会话/吊销/登出/改密；凭证只存摘要。
- 只保留平台 ADMIN/USER；已删除工作空间、酒店、成员分配、邀请、所有权移交及对应页面/API/数据库实体。个人中心管理账号与会话。
- 后台用户分页查询、账号启停、平台角色授权；敏感变更需管理员密码，吊销目标会话。
- 完整 Compose、多阶段镜像、GHCR 发布；deploy.sh 交互部署、凭据保留、固定版本、更新备份与失败重试保护。
- 部署向导及 configure 命令支持用户端/后台的域名、内网 IP、自定义端口；保留 CSRF 白名单，Cookie 根据实际外部 HTTP/HTTPS 设置，兼容反代终止 TLS。
- 渠道 CRUD/归档、按渠道认证加密密钥、模型拉取预览/确认、手动添加、消失/恢复保护；公网 HTTPS、DNS/IP 固定、重定向拒绝和响应限额。
- 平台模型与能力匹配路由、只追加的文本/图片价格版本、密码及费用确认的连接测试；管理变更与测试审计。详见 docs/CHANNELS.md。
- 中文开发约定、设计/接口行为/权限矩阵和开发环境；详见 docs/IDENTITY.md、docs/CI.md、docs/DEPLOY.md。

## 本机已验证

| 检查                                 | 结果                                                             |
| ------------------------------------ | ---------------------------------------------------------------- |
| Prisma 生成/校验、ESLint、TypeScript | 通过                                                             |
| 单元/API                             | 28 项通过                                                        |
| 数据库约束与身份/SMTP/权限集成       | 39 项通过，完整两份基线迁移，真实 Prisma/HTTP 和本地 SMTP        |
| 用户端、后台、API/Worker 生产构建    | 通过                                                             |
| Chromium 浏览器                      | 4 项通过；真实注册登录、渠道模型/路由/价格、设备退出及 SMTP 验证 |

合计 71 项。项目主 CI 还会使用真实 PostgreSQL 验证并发事务、在 Linux 构建镜像并运行 Compose/部署生命周期；云端结果以当前提交的 [Actions](https://github.com/MasterChiefCN/hotel-ai-platform/actions) 为准。

## 限制和后续

- 当前 Windows 无 Docker，容器验证依赖云端；本地身份集成测试用 PGlite Socket，不能替代多连接 PostgreSQL 的并发验证。
- 未提供真实 SMTP/COS 凭据，未发外部邮件或调用腾讯云。SMTP 本机协议测试通过，生产服务需配置后手动测试。
- 未实现密码找回、邮箱更换、TOTP/恢复码、企业 SSO。SMTP 开启后没有跳过邮件验证的公共登录后门，需保障邮件服务可用。
- 管理员管理全平台账号和配置；个人业务数据归属校验以 userId 为边界，套餐等级不授予管理员角色。
- 默认部署绑定回环地址；公开部署建议 HTTPS，须配置正确前端来源、生产密钥、私有 COS 和备份。认证策略与计费套餐权益独立。
- 后台按模块懒加载，Ant Design 公共包仍有大块体积提示，不影响构建。
- 已使用用户授权的真实开发渠道验证 12 个模型、auto 文本与 gpt-image-2 图片响应；未提交凭据、未保存生成素材。
- 渠道管理与受限测试已完成；用户生成/计费、主密钥在线批量迁移、周期自动同步、Responses/图片编辑、Outbox、支付和 OTA/营销工具仍待实现。

下一步：Phase 3 套餐、订阅与积分事务。仓库：[MasterChiefCN/hotel-ai-platform](https://github.com/MasterChiefCN/hotel-ai-platform)。
