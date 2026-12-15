# 微信登录与平台账号关联

微信开放平台网站应用扫码登录作为平台账号的附加登录方式。User 仍是业务主体，订阅、积分、订单、生成记录和素材保留原 userId。后台只配置第三方登录，后台登录继续使用原管理员认证。微信登录与 Native 支付凭据、测试及启停完全独立。

按用户最后确认：微信与平台账号关联后不能解绑、更换或转移，不提供对应 API、后台操作或 UI；数据库禁止修改/删除关系。用户端无需额外勾选确认，也不显示不可解绑的提示。关联表单直接使用“验证并关联 / 注册并关联”。

## 前置配置与启用

1. 在微信开放平台准备已具备微信登录能力的网站应用及 AppID/AppSecret，资质、审核与服务费用以实际开放平台后台为准。
2. 将用户端部署为 HTTPS 公网域名，正确配置 WEB_ORIGIN。回调地址固定为 WEB_ORIGIN + /api/v1/auth/wechat/callback，后台只读展示与复制；在微信开放平台配置对应回调域名。
3. 管理后台“系统设置 → 第三方登录”填写 AppID、AppSecret，直接保存。初始默认关闭；Secret 仅服务端用途绑定的 AES-GCM 加密，读接口只返回已配置标记，留空保留原值。
4. 点击“扫码验证配置”，打开一次性测试页面并真实微信扫码。服务端成功换码且管理员会话、认证策略和配置版本未变，才记录通过。
5. 返回后台查看通过状态，直接启用。登录页随后显示“微信登录”。修改配置先停用，保存后需重新测试；已有账号关联时不允许更换 AppID，原 AppID 可轮换密钥。

生产环境要求 HTTPS 公网域名；本地 test/development 可在 HTTP 上完成模拟链路。真实微信仍需开放平台接受的域名与应用配置。PC 扫码与微信内网页授权属于不同场景，首期接入 PC 网站扫码；手机仍可使用账号密码，公众号内直接授权需要后续独立配置和接入。

## 用户流程

- 未登录用户进入 /login，点击微信登录到 /login/wechat，内嵌微信官方二维码页面。页面不自制已扫码/已授权状态，取消、失败和过期均可返回账号登录或手动重试。
- 已关联身份：微信授权后查找原平台账号，ACTIVE 且认证策略、账号状态有效时直接签发会话，经 /dashboard 默认进入智能助手（/dashboard/agent）；SMTP 开启也不要求邮件验证码。
- 微信页面不提供补绑邮箱；既有无邮箱账号也可按原账号身份登录，不改写原邮箱。
- 未关联身份：到 /login/wechat/link，用户选择关联已有账号或注册并关联。不在扫码时创建临时 User，不依据昵称、头像或相似资料猜测账号。
- 关联已有账号：仅验证平台用户名/邮箱和密码，SMTP 开启时也不要求额外邮箱或邮件验证码。最终事务复核密码摘要、账号状态、版本和两侧唯一性，再关联并签发会话；不修改原账号邮箱。页面最大宽度为 1040px，桌面为宽表单与说明两列，820px 及以下为单列，两种关联页签使用相同宽度。
- 注册并关联：用户名与密码的提示分别显示在对应输入栏下方，规则与[普通注册](IDENTITY.md#首次安装与账号模式)一致，按需验证邮箱。同一事务创建普通 USER、个人零余额 CreditAccount、关联与会话。冲突全部回滚，不增加套餐/积分。
- 已登录用户在账号设置可主动关联微信。扫码后仅验证当前平台账号密码，不再次验证邮箱；不能在此关联另一个平台账号。已关联时只展示状态及关联时间。

按用户要求，已有账号关联完成即进入控制台。账号密码登录、已关联微信扫码登录及已有账号关联均不创建或消费邮件验证码。仅注册按 SMTP 策略验证邮箱；正常登录会话不会将未执行的邮件验证记作成功。会话继续受策略版本、账号停用、过期与吊销校验。

业务 API 返回的用户角色来自原 User，不依据微信返回的资料授权。首次用户只有 USER；原管理员从用户端微信登录也不会改变权限。

## 后台扫码测试与跨域

测试流程不创建账号、关联或正式登录会话。后台生成绑定发起管理员会话、密码摘要、配置 revision、认证策略及 10 分钟期限的测试事务。

交接 URL 将单次测试票据放在 fragment；用户端加载后立即清除地址栏 fragment，再以同源 JSON/Origin/CSRF 请求认领票据，建立用户域独立临时 HttpOnly Cookie。票据只保存摘要且只能认领一次，不能作为登录凭证。后台与用户端不同域时不传递或共享正式登录 Cookie。

换码后再次复核发起管理员会话、角色/状态、密码及配置版本。退出、改密、停用、策略变更或配置变化都会使旧测试失效。后台仅在用户主动发起测试期间读取任务状态，完成或离开页面停止。

## 协议与凭据

- 官方扫码页为 https://open.weixin.qq.com/connect/qrconnect，snsapi_login，self_redirect=false；参数已对照微信当前官方 wxLogin.js 的 iframe 构造方式。业务后端固定调用 api.weixin.qq.com/sns/oauth2/access_token。
- 请求层固定官方 HTTPS 主机、校验全部 DNS 地址并固定连接 IP/TLS servername，15 秒总期限、16 KiB 响应上限、拒绝重定向。错误只保存 AUTH_FAILED 等固定类型，不返回 URL、Secret、code 或上游正文。
- 首期用 provider + AppID + OpenID 唯一定位。OpenID 原文与可选 UnionID 认证加密，查找使用包含 AppID 的用途隔离 HMAC。UnionID 缺失不影响使用，不做跨应用自动合并。昵称和头像不是平台凭据，页面只显示通用“微信用户”。
- 微信 access_token/refresh_token 仅在换码响应处理中出现，不保存、不下发、不用于平台会话续期。正式登录使用现有随机 HttpOnly/SameSite=Lax Cookie、7 天会话、最多 20 设备；Session 记录 PASSWORD/WECHAT 来源及同用户关联外键。
- state 和浏览器随机值均为 256 位，数据库只保存摘要。事务绑定原浏览器 Session Cookie 摘要、用途、配置 revision、认证策略及 10 分钟期限。切换平台账号、会话变化、过期或重新发起都会阻止旧流程完成。
- 登录、主动关联、配置测试用途隔离。独立 WECHAT 邮件证明仅供注册，绑定具体事务和邮箱，不能挪用 REGISTER/BIND/RESET_PASSWORD 凭据。已有账号关联及扫码登录不创建或消费邮件证明。注册验证码仍为 5 次尝试、10 分钟有效及共享限流/邮件冷却。
- 换码前认领 EXCHANGING 状态；网络调用在事务外，返回后重新校验。重复回调不重复换码。换码失败或未知结果要求重新扫码，不自动重试一次性 code。
- 新流程开始时清理过期超过一天的事务；期限校验立即生效，不依赖清理。成功/失败回调清除临时身份密文；长期绑定保留必要加密身份和审计。

绑定成功时，若用户有验证邮箱且 SMTP 已配置，向既有加密邮件 Outbox 追加安全通知，由现有 Worker 租约投递；通知无密码、微信标识或 Token，邮件失败不会撤回关联。

## API

所有路径位于 /api/v1。所有浏览器写入继续要求同源 JSON、精确 Origin 和签名 CSRF；OAuth 回调是跨站浏览器 GET，使用独立 state/临时 Cookie 校验，不放宽其他认证接口。

| 接口                                    | 行为                                                       |
| --------------------------------------- | ---------------------------------------------------------- |
| GET /auth/options                       | wechatLoginAvailable，仅初始化完成且配置启用/验证后为 true |
| POST /auth/wechat/start                 | 创建登录事务，返回扫码公开参数                             |
| POST /auth/wechat/bind/start            | 当前平台会话创建主动关联事务                               |
| POST /auth/wechat/test/claim            | 一次性认领后台测试票据                                     |
| GET /auth/wechat/callback               | 校验 state/Cookie，换码，303 到固定站内落点                |
| GET /auth/wechat/flow                   | 当前浏览器临时事务安全状态，不回显微信原始身份             |
| POST /auth/wechat/link                  | 仅接受用户名/邮箱和密码，直接关联及签发会话，不验证邮件    |
| POST /auth/wechat/register-code         | 为本次微信注册申请邮件验证码                               |
| POST /auth/wechat/register              | 注册、关联及签发会话同事务完成                             |
| POST /auth/wechat/cancel                | 取消当前临时事务，不解除既有绑定                           |
| GET /auth/identities/wechat             | 本人关联状态、时间和登录是否启用                           |
| GET/PATCH /admin/social-login/wechat    | 管理员读取/密码及 revision 确认后保存配置                  |
| POST /admin/social-login/wechat/enabled | 密码及 revision 确认后启停                                 |
| POST /admin/social-login/wechat/test    | 发起当前配置扫码测试                                       |
| GET /admin/social-login/wechat/test/:id | 仅发起管理员读取任务状态                                   |

没有 DELETE/PATCH /auth/identities/wechat 或 unlink、换绑接口。微信登录关闭后停止新登录/关联，既有平台会话继续受原账号、密码、邮件策略和会话吊销规则控制，永久关联不会删除。

## 回调代理与日志

API 回调只返回固定相对站内路径，Next 同源代理仅对该 GET 回调的 303 响应转发白名单 Location，同时保留 Set-Cookie。允许落点为 /dashboard、/dashboard/settings、/login/wechat、/login/wechat/link、固定失败页参数；其他地址拒绝，普通 API 转发规则保持原状。

回调设置 no-store 和 Referrer-Policy: no-referrer，随后从地址栏移除 code/state。生产外层反向代理必须对此路径关闭访问日志或去除查询串；项目后台 Nginx 已禁用此回调路径日志。不要把 Cookie、Secret、code、state、交接票据或微信 Token 放入截图、访问日志、监控 URL 或错误报文。网页和普通后端日志只输出固定错误类型。

## 数据库升级与验证

追加第十一份迁移 202610240007_wechat_login，新增 SocialLoginSettings、ExternalIdentity、OAuthTransaction，共 40 张表。保留已发布迁移；旧 Session 来源默认 PASSWORD，不增加历史关联。ExternalIdentity 双向唯一并用不可变触发器拒绝 UPDATE/DELETE；Session 使用含 userId 的复合外键，阻止跨账号关联。

升级按正式 pnpm db:migrate / 部署迁移流程执行；不使用 db push。API、用户端及后台需同步更新；邮件 Worker 复用现有加密 Outbox。没有新增运行时依赖或部署秘密值，微信凭据在后台配置。

本次登录简化不新增会话字段；已移除 /auth/login/verify、/auth/wechat/login、/auth/wechat/verify 三个旧登录验证码入口，旧挑战不能继续用于登录。第十二份迁移 202610240008_cos_custom_endpoint 仅用于支持 COS 自定义源站域名。

普通测试使用独立数据库、本地 SMTP、可注入微信边界及浏览器拦截的官方扫码页。正式请求层单独验证 DNS 固定、TLS 主机名、转义、超限、错误范围及重定向拒绝。覆盖原账号/注册/主动关联、邮件验证、重复/并发、密码/状态/策略/配置竞态、永久关系约束、角色及 API 归属、跨用户会话外键。浏览器另验证 SMTP 开启时密码直接关联、注册仍验证邮箱，密码与扫码登录均无需验证码，以及两种页签的桌面宽度与手机布局。实际公网回调和真实手机授权由部署环境单独验收，不由自动化测试结果代替。

## 真实环境验证记录

2026-10-24，用户确认真实环境微信登录接口及 SMTP 接口测试通过。提供的后台截图显示微信“扫码验证通过”且已启用，同时全平台邮箱验证已启用、当前管理员邮箱已验证。本记录来自用户反馈及截图，开发代理未重新调用真实服务。

后台扫码配置测试不创建正式业务会话；该结果不扩展为首次关联、注册关联和已关联自动登录等全部业务流程已在真实环境逐项验收。后续收到实际流程结果时再更新验收范围。

资料：[微信官方扫码组件](https://res.wx.qq.com/connect/zh_CN/htmledition/js/wxLogin.js)、[腾讯 PC 微信登录说明](https://cloud.tencent.com/document/product/1441/62649)、[OWASP OAuth 安全指南](https://cheatsheetseries.owasp.org/cheatsheets/OAuth2_Cheat_Sheet.html)。
