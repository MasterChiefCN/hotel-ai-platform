# 文件存储与腾讯云 COS

上传和生成图片统一为长期素材库，不按天清理；默认每人 1 GiB，个人配额和主动删除见 MATERIALS.md。CDN 缓存按云端 TTL 自行过期，保留、缓存与生命周期边界见 [参考图说明](REFERENCE-IMAGES.md)。

默认使用本地磁盘，无需任何云账号；腾讯云 COS 只在后台配置并主动启用后用于新文件。生产环境也支持本地存储。内存适配器只保留给测试，不作为部署选项。

## 后台操作

管理员进入「系统设置 → 文件存储」（#storage）：

1. 填写私有桶名称（包含 APPID）、地域（例如 ap-guangzhou）、必填 Endpoint 域名、对象前缀、下载链接有效期、SecretId/SecretKey，可选公开 CDN 加速域名和临时凭据 Token。
2. 保存配置；此时仍使用本地存储，不会自动连接腾讯云。
3. 点击「测试 COS 连接」。测试检查桶 ACL 为私有，并在应用前缀下上传、读取比对、删除一个小文件，可能产生少量云请求费用。全部通过后才允许开启。
4. 打开「启用腾讯云 COS」，即时改变后续写入，无需重启容器。

启用期间配置只读，先停用再修改。修改配置或轮换凭据会使测试记录失效，须重新测试。SecretId、SecretKey 和 Token 整体使用 AES-GCM 认证加密，绑定 storage:cos:credentials:v1 用途，不回显明文或密文。留空保留现有凭据；更新或清除 Token 须重新填写 SecretId/SecretKey。自动临时凭据轮换尚未接入，到期前需手动更新。

Endpoint 必填，支持腾讯云 COS 官方桶域名，以及已绑定到该桶的自定义源站域名，例如 `https://cos.example.com`；按用户要求，不再校验域名必须匹配桶名和地域。CDN 可填写自有公网域名，例如 `https://cdn.example.com`。两者均支持省略 https://、末尾斜杠和前后空白，保存时统一为小写 HTTPS origin；禁止路径、端口、查询参数、片段、用户凭据、IP 和本地域名。自定义源站通过 SDK 的 Domain 参数用于请求和 Host 签名，配置方式见[腾讯云自定义访问域名说明](https://cloud.tencent.com/document/product/436/55438)。Endpoint 填源站，公开加速域名填 CDN 字段。SDK 保留 HTTPS、超时和重定向拒绝，关闭自动切换域名。连接错误脱敏，失败不会显示测试通过。测试网络调用在事务外执行，返回后复核管理员会话、密码摘要、认证策略和配置 revision，过时结果不得用于启用。配置保存、切换和测试均留审计；限流和 CSRF/管理员鉴权在 API 实施。

建议使用受限 CAM 子账号。桶级测试需要 GetBucketACL，应用前缀下需要 PutObject/GetObject/DeleteObject。私有 ACL 检查不替代云端 IAM/桶策略审查，请勿额外配置匿名公开访问策略。SDK 和最小权限说明见[腾讯云官方文档](https://cloud.tencent.com/document/product/436/8629)。

## Endpoint 与公开 CDN

| 配置           | 上传、删除、桶检查与连接测试读取 | 用户查看/下载                          |
| -------------- | -------------------------------- | -------------------------------------- |
| 仅 Endpoint    | Endpoint                         | Endpoint 的短期 COS 签名链接           |
| Endpoint + CDN | Endpoint                         | CDN 域名 + 原始对象键的公开 HTTPS 链接 |

CDN 按公开访问模式接入，不添加 COS 签名、CDN 鉴权参数或临时 Token，不需要 CDN 鉴权密钥；链接没有应用签名过期时间。私有桶本身仍保持私有，需要管理员在腾讯云完成 CDN 域名、CNAME、HTTPS 及私有桶回源授权，公开 CDN 的任意链接持有者可以访问文件。腾讯云的[CDN 加速说明](https://cloud.tencent.com/document/product/436/18670)与[预签名下载说明](https://cloud.tencent.com/document/product/436/14116)解释了 CDN 与 COS 签名的区别。

配置 CDN 后，同桶同地域的既有个人素材和新素材均默认走 CDN，不受对象前缀变更影响；停用 COS 只改变新写入位置，同桶旧 COS 素材仍按此下载配置访问。CDN 留空或清除后恢复 Endpoint 签名下载，无需迁移文件。换桶/地域后，当前 CDN 不用于历史其他桶，旧素材仍从其原始桶的官方 Endpoint 签名访问，避免错误指向新桶。清除配置不清除云端 CDN 缓存，需要时在腾讯云另行刷新。

`<对象前缀>/announcements/` 也支持公开 CDN 链接，需允许 CDN 从私有桶读取该目录。[公告图片 API](ANNOUNCEMENTS.md#图片存储与权限)从 Endpoint 读取并校验访问权限。

商城商品图使用 `<对象前缀>/promotion-products/`。按路径授权的 COS 凭据需能在该目录执行 PutObject、GetObject 和 DeleteObject。商城及后台从站内 API 加载商品图，API 按文件记录读取原存储并校验访问权限。

连接测试只验证 Endpoint 的私有桶权限、写入、原始字节读取和删除，不向公开 CDN 发起请求，也不声称验证了 CDN 的 DNS、缓存或回源。测试文件始终从 Endpoint 读取，避免缓存影响连接测试。CDN 不可用时不自动回退源站，请修正或清空配置。

追加迁移 `202610240005_cos_domains` 为 StorageSettings 增加 endpoint 和 cdnDomain。已有桶自动回填原始官方 Endpoint，CDN 默认 NULL，保留原启用状态、凭据、revision 和测试记录；首次空配置仍默认本地。升级应用使用正式迁移入口，不改写已发布迁移。

追加第十二份迁移 `202610240008_cos_custom_endpoint`，将数据库的官方域名匹配限制改为 HTTPS 根域名格式约束，前端和 API 同步放开。迁移不改写既有配置、凭据、启用和测试状态；保存新的自定义 Endpoint 后，仍按原流程测试再启用。

## 本地持久化与切换

- 开发默认目录 .dev-data/storage，可通过服务端 STORAGE_LOCAL_DIR 指定目录。Docker 固定 /app/data/storage，由 API、Worker 共用 storage_data 命名卷；非 root 写入，容器停止、重建和镜像升级不丢文件。
- 本地对象以单文件封装元数据和内容，同目录临时写入后原子替换。对象键拒绝路径穿越、反斜杠和空路径段；不跟随目录/文件符号链接访问其他路径。
- 本地文件不挂公开静态目录。仅内部签发短期 HMAC 下载链接，经 /api/v1/storage/local-download 验签后流式读取；默认 300 秒，最多 3600 秒。响应强制 attachment、nosniff 和 no-store，两个前端代理保留这些约束。链接持有者可在有效期内下载。内置后台 Nginx 不记录该下载路径；外层 1Panel/Nginx/网关也应关闭此路径的访问日志或去掉查询参数，避免记录完整签名链接。
- StorageManager.forWrite 每次读取数据库开关，返回 store、driver、bucket、region、prefix 的快照。调用方一次请求使用同一快照，MaterialFile 保存实际 storageDriver/bucket/region/objectKey，历史 Asset 映射保留。forAsset 按素材原位置选存储，不能用当前默认驱动猜测旧文件位置。
- 关闭 COS 不会删除或迁移云文件，本地旧文件也不随开启 COS 而迁移。旧 COS 文件仍用后台保存的凭据访问原桶；换桶/换凭据后须保留这些凭据对历史位置的权限。当前不提供自动迁移、历史凭据管理或自动轮换。

新素材对象键：hotel-ai/users/<userId>/materials/<素材 UUID>/<original|thumbnail|reference>.<扩展名>，旧位置保留。COS 可设置自己的前缀。适配器只负责存储，不是用户授权边界；素材服务的 `/materials/:id/download` 与兼容生成下载先检查 Material.userId 及 READY 状态，再通过 forAsset 取得链接。API 返回 `{url, expiresIn}`：本地或 COS 源站签名为 300 秒，公开 CDN 为 NULL；两端图片预览与下载共用此 URL，并准确显示链接类型。当前没有任意 key 的公开签名、上传或删除入口，图片生成与素材权限见 GENERATION.md。

用户端“下载原图”使用 fetch 取得图片原始字节，再创建 Blob URL 保存，避免普通链接在跨域 CDN 上打开图片预览。COS/CDN 需允许用户端 Origin 的跨域 GET，Access-Control-Allow-Origin 每次响应只能是对应的一个 Origin 或 `*`，不能拼接多个域名；多个允许来源应按请求 Origin 匹配返回。图片响应须保留正确的 Content-Type，不要求全局设置 attachment，以免影响预览。跨域图片下载不携带应用会话 Cookie；源站签名参数保持原样。

下载请求显式使用 `cache: 'no-store'`，跳过浏览器先前为 `<img>` 预览保存的无跨域响应头缓存，重新发起带 Origin 的 GET；不修改图片地址或签名参数，也不清空 CDN 缓存。CDN 按 Origin 返回不同响应头时仍建议设置 `Vary: Origin`，但已有预览缓存无需用户手动清除即可下载。缓存模式见 [MDN 说明](https://developer.mozilla.org/en-US/docs/Web/API/Request/cache)。

## 部署与备份

部署脚本不再询问存储模式或 COS 凭据；新安装使用 production + 本地存储。Compose 也不传入 COS_* 或 STORAGE_DRIVER。旧脚本保存的这些字段会在配置下次保存时移除，不自动导入数据库；如需 COS，请在后台重新配置并启用。已有素材记录在新增迁移中标为 cos，新素材默认 local。

更新前脚本停止应用写入，保存数据库、环境密钥、旧 Compose/版本及已有本地卷的 local-storage.tar.gz；旧版没有本地卷时无文件归档。恢复时应匹配同一备份的数据库、密钥和本地文件，禁止仅恢复数据库后删除原卷。COS 桶仍需独立保留/备份，脚本不会下载全桶。

## API 与验证

- GET /admin/storage：仅返回非秘密配置（含 endpoint、cdnDomain）和 hasCredentials/hasSecurityToken。
- POST /admin/storage：revision、enabled；可选 configuration 和完整 credentials。configuration 内 endpoint 必填，cdnDomain 可省略、NULL 或空字符串（清除）；带配置的保存使测试失效，先停用再修改。
- POST /admin/storage/test：revision，测试已保存配置。
- GET /storage/local-download：只接受服务端签名的对象、过期时间和签名，不依赖当前默认存储开关。

普通测试验证真实本地文件持久化/签名/路径边界、真实数据库/HTTP 配置与撤权竞态、模拟 COS 的私有 ACL/读写/清理和浏览器完整开关流程。Linux CI 额外验证命名卷跨进程共享、停启与更新持久化、备份恢复及两个真实前端的签名下载。未提供真实 COS 凭据，本次没有访问腾讯云或执行真实云计费操作。
