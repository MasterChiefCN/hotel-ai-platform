# 腾讯云 COS

已实现服务端 ObjectStore 接口与 CosObjectStore：put、delete、signedDownloadUrl。默认 MemoryObjectStore 仅用于开发/测试，不会伪造浏览器可访问的链接。

## 配置

在 .env 中设置以下字段；SecretId/SecretKey 不得使用 NEXT_PUBLIC_ 或 VITE_ 前缀：

```dotenv
STORAGE_DRIVER=cos
COS_SECRET_ID=填写服务端凭据
COS_SECRET_KEY=填写服务端凭据
COS_SECURITY_TOKEN=
COS_BUCKET=hotel-assets-1250000000
COS_REGION=ap-guangzhou
COS_PREFIX=hotel-ai
COS_SIGNED_URL_TTL_SECONDS=300
```

Bucket 填实际名称及 APPID 后缀。使用私有桶和受限 CAM 子账号/运行环境角色；权限限定应用前缀下必要的 PutObject/GetObject/DeleteObject。临时凭证可同时提供 COS_SECURITY_TOKEN；长期运行时凭证自动轮换尚未接入，后续生产角色方案应使用 SDK getAuthorization。

## 对象与访问

对象键：hotel-ai/workspaces/<workspaceId>/<随机 UUID>.<扩展名>。数据库保存 bucket、region、objectKey、contentType、sizeBytes；不保存临时签名 URL。

上传由服务端生成键。素材访问 API 必须先验证登录、workspace 成员与资产归属，再请求签名。存储适配器只校验应用前缀，不负责用户权限。签名 URL 默认 300 秒，最大 3600 秒。

当前没有公开上传/删除接口，避免在身份模块完成前暴露操作。未来浏览器直传需单独实现受限 STS 和上传完成确认；不要把永久密钥放到前端。

## 验证状态

普通测试使用模拟 SDK 验证桶、路径、内容类型、HTTPS 签名和有效期。未提供真实 COS 凭据，因此未进行真实云上传/下载或计费操作。接入后以独立测试前缀执行上传→签名下载→内容核对→删除，失败保留定位信息并脱敏。

官方参考：[COS Node.js 快速入门](https://cloud.tencent.com/document/product/436/8629)。
