# 视图工厂

用户端 /dashboard/visual-factory 是酒店图片创作工作台，复用既有生成、计费和素材库服务。运营策划继续通用文本生成；本模块不引入第二套渠道凭据、扣费、文件存储或 Python 服务。

## 场景与使用

| 场景       | 预设用途             | 首轮要求                       |
| ---------- | -------------------- | ------------------------------ |
| 客房与空间 | 客房、大堂、门头     | 至少一张参考图；补充要求可选   |
| 餐饮美食   | 菜品、套餐、餐厅环境 | 至少一张参考图；补充要求可选   |
| 营销宣传   | 活动、节日、品牌     | 主题必填；标题、正文和素材可选 |
| 自由创作   | 自由创作             | 描述必填；素材可选             |

桌面左设置、右大图；窄屏切换“创作设置 / 结果与版本”。上传复用真实进度、文件名、当前张数与处理状态，素材可有序选择。生成只显示真实 PENDING / RUNNING 等状态，不编造模型百分比。

仅列出存在有效路由/按张价格的图片模型。管理员可指定默认模型，未指定时选可用项；所选模型失效时保留输入，要求改选，不在执行中换渠道。切换模型不静默丢图，参考图最多 min(9,模型上限)。比例默认自动，固定规格沿用既有十种 1K，每次一张。

原图/结果可切换，长宽比相近时可用滑块对比，不拉伸图片。下载只显示“下载原图”。实景保留约束来自提示词，不承诺像素级锁定；首版没有遮罩、视频、批量生图、可编辑文字图层或自动发布功能。

## 作品、版本与费用

- 一次作品包含多个版本，每版关联唯一 AiRequest。点击“继续调整”以当前成图为首张参考，填写修改要求，生成新图片；旧图与输入不覆盖。
- 默认只带基准图，不堆叠全部历史参考。可选择任一已完成且图片可用的旧版继续，保留简单父子分支。服务端复核同用户、同作品、同用途及首张基准。
- 新版本仍是一次真实生成，沿用完成后实扣封顶、不欠款/不追扣下月；无前置预算、确认或冻结。存储内部预留 16.25 MiB，保存后按实际字节结算。
- 复用只关联 Material，不重复复制/计容。生成图自动入素材库；删除后显示素材已删除，保留版本、账务与请求记录，不再允许使用已删基准。
- 刷新或重新打开恢复提交时的输入、模板版本与原任务。断网重试沿用同一幂等标识；UNKNOWN 等待核对，不自动重新调用。
- 最近/完整记录按场景、最新版本状态筛选并分页。名称可主动修改；默认名称来自用途/日期，不把用户提示词明文作为自动标题。
- 旧通用图片请求在“历史图片请求”按需纳入自由创作，无模型调用、重复图片或扣费。原加密请求与账本保持完整；复用表单描述最多取前 2500 字，旧非 1K 比例的新建默认改为自动。
- URL 支持 ?scene=room|food|promo|free、?creation=ID、?history=1，以及既有 ?material=ID / ?request=ID。

## 后台模板

#visual-factory“创作模板”管理固定用途：名称、说明、场景提示词、最多八个风格、默认风格、默认模型、排序和启停。可保存草稿、预览组装提示词、发布已保存草稿。预览不调用模型、不扣费。

发布版本只追加，revision 防覆盖；发布校验默认模型有效路由/价格及图片输入能力。发布/停用与新提交共用模板行锁。历史/排队请求固定旧快照；再次提交需使用当前可用版本，原请求幂等重试仍返回原结果。

实景/菜品保留规则由服务端附加，宣传按用户原文加入文字，不自动编造价格/日期。公共目录不返回系统提示词或草稿。后台只用管理员会话，保留角色、CSRF、版本和审计，无重复密码/纯确认弹窗；默认不开放他人图片和提示词。

## 数据与事务

第十七份追加迁移 202610260005_visual_factory 新增四表，总计 50 张表：

- VisualTemplate：固定 key/scene、启停、排序、revision、草稿和发布指针。
- VisualTemplateVersion：不可变的发布配置，指针与 templateId 复合外键防串模板。
- VisualCreation：用户作品、标题、场景、创建/更新时间，归属不可改。
- VisualRevision：不可变序号、父版本、唯一请求、模板版本和用途绑定加密表单。

同用户复合外键保护作品/版本/请求与父子关系；SQL 校验只关联图片请求、同场景模板、父版本先于子版本。迁移初始化十个 v1 模板，不启用模型、创建用户、发积分或修改旧价格。前十六份迁移不改写。

packages/visual-factory 管理产品逻辑；通用 GenerationEngine 通过仅限服务端的事务扩展，在授权和账户锁内复核模板/基准，同事务创建 AiRequest、素材引用、Outbox、容量预留和作品版本。事务失败无孤立作品；网络和结算走原有链。输入/修改要求采用用途绑定认证加密，日志及审计不保存原文。

幂等摘要包含结构化输入、作品与父版本上下文。同 key 参数不同拒绝；重复提交、队列重投、刷新都不会重复调用、扣款或计容。HTTP 沿用会话、Origin/CSRF 和每人每小时 60 次生成限流。

## API

前缀 /api/v1。写入均为小体积 JSON，素材上传仍用已有受限 multipart 路径；管理路径要求 ADMIN。

| 路径                                              | 用途                                    |
| ------------------------------------------------- | --------------------------------------- |
| GET /visual-factory/templates                     | 当前模板、风格与可用图片模型            |
| GET /visual-factory/creations                     | page、scene、status；每页 12 个本人作品 |
| POST /visual-factory/creations                    | form、idempotencyKey 创建首版           |
| GET /visual-factory/creations/:id                 | 本人作品、版本、表单和生成结果          |
| PATCH /visual-factory/creations/:id               | 修改本人作品 title                      |
| POST /visual-factory/creations/:id/revisions      | form、parentId、idempotencyKey          |
| GET /visual-factory/legacy                        | 尚未纳入的本人图片请求，每页十条        |
| POST /visual-factory/import                       | requestId，幂等关联旧图片请求           |
| GET /admin/visual-factory/templates               | 模板、草稿和历史版本                    |
| POST /admin/visual-factory/templates/preview      | scene、config，纯文本组装               |
| POST /admin/visual-factory/templates/:id/versions | config、revision 保存草稿               |
| POST /admin/visual-factory/templates/:id/publish  | revision，发布已存草稿                  |
| PATCH /admin/visual-factory/templates/:id         | enabled、sort、revision                 |

form：templateVersionId、modelId、style、description、headline、copy、size、materialIds、instruction。不接受 Key、预算、价格版本或任意渠道参数。状态查询及文件授权继续使用原生成/素材服务。

## 升级与配图

升级先停止旧 API/Worker 和前端，应用全部十七份迁移，再统一更新组件。原渠道、图片、价格和账务历史保留，无需重新配置既有模型。

四张入口配图使用内置 image_gen 生成，实际 WebP 位于 apps/web/public/visual-factory/，提示词见 VISUAL-FACTORY-ASSETS.md。原参考项目仅借鉴交互与业务思路，未复制其源码。

## 验证

新增回归覆盖模板编译/严格字段、同 key 并发、一次执行/扣费/入库、版本分支、模板发布/停用及历史快照、模型上限、跨用户/跨作品/不可变约束、容量拒绝回滚、UNKNOWN、旧记录幂等导入及删除基准后的历史。浏览器验证四类创作、刷新恢复、原图对比、后台预览/发布和窄屏布局。模型上游均为本地测试替身，真实效果需配置渠道后验收。
