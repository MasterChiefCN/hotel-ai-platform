# 系统公告与OTA平台信息

两栏目共用Announcement服务、Tiptap 3.33.0开源编辑器和`@hotel/announcement-ui`正文渲染组件，保留各自的后台入口及元数据。SYSTEM不设置OTA平台或来源，OTA必须选择平台，可填写来源名称和HTTP/HTTPS原文链接；创建后不能更换栏目。

## 编辑与阅读

正文支持二/三级标题、加粗、斜体、下划线、删除线、文字颜色、HTTP/HTTPS链接、列表、引用、对齐、撤销与重做。支持在光标位置上传或粘贴图片，也可拖入图片；选中图片后调整百分比宽度、对齐、说明、替代文字、替换和删除。图片可拖动排序，右下角手柄等比调整宽度，方向键每次微调5%。图片宽度10–100%，实际高度依原图比例变化。

每篇文字最多5000字、图片最多20张；单张上传最多10MiB，只接受JPEG/PNG/WebP，服务端复用现有图片解码与归一化。上传显示真实进度和处理状态，失败可主动重试；上传中禁止正文变更、保存、发布或关闭编辑窗口。离开编辑器中断在途上传，网络错误不自动重发。

两栏目均提供保存草稿、发布、置顶及北京时间展示窗口。电脑/手机预览与用户端共用正文节点和样式。用户从控制台导航进入「系统公告」。`/dashboard/announcements` 采用桌面双栏目录原位阅读（≥1120px）与窄屏单列卡片钻取布局，支持按关键词检索、按全部/置顶重要/含配图筛选、切换 10/20 条分页并将状态同步至 URL，阅读区提供标准/大号字号切换、正文章节目录大纲跳转、复制链接与上下篇连续浏览；系统公告全文详情位于`/dashboard/announcements/:id`（失效或未开始返回明确提示），OTA信息列表和详情保留`/dashboard/ota/information`及其`:id`路由。正文配图统一使用深色画布多图灯箱，支持放大或按原尺寸滚动、同篇多图左右切换、Esc关闭恢复焦点及加载失败重试。阅读无需订阅或积分。

## 数据与兼容

`Announcement.body`保存`{schemaVersion:1,doc:{type:'doc',content:[...]}}`。允许paragraph、heading、text、hardBreak、bulletList、orderedList、listItem、blockquote和image及上述文字标记。图片属性限定assetId、百分比width、align、caption和alt，不保存原始HTML、Base64、外部图片地址或临时签名URL。链接限定完整HTTP/HTTPS；API和SQL校验节点、属性、数量、深度及格式。阅读通过React节点输出文字，不执行HTML。

`content`由服务端从文字与图片说明提取，用于搜索和摘要；纯图片且无说明时显示“图片信息”。历史纯文本API调用仍可提交content；旧图文数组经校验后转换成统一文档。部分PATCH更新发布/置顶或标题时保留原正文和引用。

第三十八份追加迁移`202611090006_announcement_rich_text`将旧文本转成段落、旧图文数组逐块转换，保留换行、顺序、图片ID、文件原位置、引用、来源、发布时间及展示状态，原content不覆盖。正文校验和图片READY触发器支持两栏目，共81张表。原迁移不改写，正文函数固定search_path以支持恢复环境；升级先停旧API/Worker，应用迁移后同步更新API及两端。

## 图片存储与权限

图片复用后台当前启用的存储：默认本地持久化，启用腾讯云COS后写入COS。文件保存实际后端、桶、地域及位置，切换配置不移动旧图。图片为独立平台资产，不进入个人素材库或个人容量，不产生AI调用或积分费用。

公告图片的 COS 对象键位于 `<对象前缀>/announcements/`，文件名使用独立于图片 ID 的随机值。若 CAM 权限按路径限制，凭据需要对该目录具有 `PutObject`、`GetObject` 和 `DeleteObject` 权限。后台连接测试使用 `<对象前缀>/users/` 下的临时文件。

配置公开 CDN 后，公告图片可通过 CDN 域名及对象键公开访问。公告撤下后 API 会停止返回图片，已知的公开 CDN 链接仍按源文件状态和 CDN 缓存规则提供访问。

- `POST /admin/announcements/assets`：ADMIN专用受限multipart，校验 Origin/CSRF、文件大小及格式，并在存储前后复核当前会话。
- `GET /admin/announcements/assets/:assetId`：ADMIN编辑预览。
- `GET /announcements/:id/images/:assetId`：登录用户读取；读文件前后检查SYSTEM或OTA文章发布状态、`[startsAt,endsAt)`窗口、图片就绪状态及文章引用。通过API返回文件，响应`private, no-store`，不暴露存储URL。

保存时事务内锁定 READY 资产并重建引用。已保存文章（含草稿）引用的图片长期保留。撤下、到期、移除引用或删除文章后，用户无法再经该文章读取对应图片。

Worker 启动时及每分钟检查两栏目的图片，每批最多处理 20 张。图片自上传超过 24 小时且没有任何文章或草稿引用时，Worker 按记录删除原本地文件或 COS 对象，成功后再删除数据库记录。删除失败会保留对象位置并重试。清理在资产锁内重新检查引用，保护并发保存的图片。
