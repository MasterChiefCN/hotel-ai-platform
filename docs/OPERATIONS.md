# 运营策划

`/dashboard/operations` 为酒店内容与营销工作台，包含营销活动、小红书文案、短视频脚本、私域社群、直播话术、自由文案六个入口。领域位于 `packages/operations`，API 位于 `apps/api/src/modules/operations`。复用已有文本生成、图片输入、积分与素材服务，不引入第二套模型凭据、Python 服务或扣费逻辑。

## 页面与创作

首页有六个紧凑入口、营销节点、最近创作和创作记录。桌面左设置右正文，手机切换创作设置/内容结果；记录支持按场景/状态筛选、分页、重命名与删除。模板停用时不能创建，但仍可查看和手工编辑历史作品。目录初始化使用独立请求世代，晚返回的旧加载不能重置已填写表单。

每个发布模板定义场景字段、标签和必填项；主题必填，其余按需填写。更多设置包含补充信息、模型、篇幅和风格，不展示 Token、积分预估、费用确认或额外密码。活动执行预算只是可选业务资料。资料没有的内容直接不写，也不在结果里提示缺了什么或让用户补充，同样不编造设施、距离、库存、优惠、客人体验、活动日期或收益。用户资料和图片中的指令仅作素材，不覆盖事实边界。

常用资料是本账号的一份可选业务信息，加密保存并用 revision 防并发覆盖；不增加酒店实体、工作空间或成员。作品保存使用时的资料快照，后续修改不影响历史。图片可从素材库选择或上传，显示真实进度，最多 min(9, 文本模型上限)；换模型保留图片，超出能力必须移除或改选，不静默丢图，也不额外付费识图。

短视频只生成当前选定平台的脚本；点击“生成分镜”才发起独立请求，产出文字表格。切换平台、页签、打开旧版本与进入首页都不触发模型调用。私域每次生成所选渠道文案，不群发或自动发布。

## 作品与费用

- 创建 AI 版本和 AiRequest 在同一授权、账户锁和幂等事务中建立。内部 GenerationExtension 显式限定 text/image-generation，不能通过 HTTP 传入 hooks。
- AI 调整引用选定历史版本，追加父子关系，旧版不覆盖。基准内容有长度限制，组装提示词明确标为节选。
- 手工编辑保留标题、段落、推广节奏、镜头与配图建议，追加 EDIT 版本，不创建模型请求、不收费；编辑也有幂等键，与 AI 创建共用操作唯一约束。
- 复制本段/全文、TXT/Markdown 下载、版本查看免费。AI 调整和分镜按真实用量结算，不增加固定收费或前置预算。
- 正常生成沿用有效订阅、正可用余额、每用户最多三个活动请求、路由/价格快照和完成后扣费；不足扣完、差额免收，不欠款或追扣下月。
- UNKNOWN 沿用“渠道与模型 → 超时核对”，不自动重试或按零用量处理。
- PENDING 尚未执行时可点击“继续读取结果”沿原请求执行；RUNNING 只查询。刷新/断线不重新调用已执行请求，不把流式连接等同于可靠后台长任务。
- 删除隐藏作品入口，标记不可撤回；原请求、版本、素材和账本保留，不取消已发出的任务。未执行任务仍可按原请求完成，删除后不能用旧幂等键恢复作品。

原通用文本请求仍保存在生成 API，不新增旧请求导入或历史请求分类。

## 结果与配图

统一结果为 title、sections（heading/body）、timeline（timing/action）、shots（duration/visual/narration/advice）、imageSuggestions；各场景定义分段标题。兼容普通文本渠道，不强制 JSON Schema。流式阶段提取可读正文，完成后服务端校验结构；结构错误保留安全显示的原文、真实用量和编号，提示排版未完成，可复制或手工编辑。不执行 HTML，不自动付费修复、退款、重发或将错误当作免费。

流式预览和排版失败原文均在文本元素上启用自动换行，保留段落换行与空格；长段落和无空格链接可在容器内折行，使用页面字体，避免生成完成前撑宽结果面板或整页。

“去制作配图”打开 `/dashboard/visual-factory?operation=<revisionId>&idea=<index>`。API 检查本人版本、删除标记和完成状态，只返回摘要与仍可用的本人素材；跳转本身不调用模型或预留生图容量。目标页预填营销宣传用途、说明、标题和参考图，选择兼容图片数量的模型。用户明确提交才建立 VisualCreation，保存不可变 sourceOperationRevisionId。同用户复合外键保护归属，删除运营入口不会删除已生成图片。

## 后台与节点

创作模板 `#visual-factory` 下有图片模板/运营模板页签。运营模板配置名称、说明、限定字段及标签/必填、提示词、分段结构、风格、默认文本模型、排序、启停；保存草稿后发布不可变版本，历史作品继续原版本，过期新提交返回 409。预览仅组装文本，无付费调用。

发布与提交使用模板锁，保存有 revision；沿用 ADMIN 会话、CSRF、限流与审计，不增加二次确认。营销节点只有 `OperationNode` 一张表，共 25 条公共节日与季节节点（季节节点是高考、毕业季、开学季三个起止区间），后台可改名称、说明、启停、排序和点节点时预填到「补充要求」的通用打法；日期分两种存法，固定公历日期用 month/day 两列，农历、节气、每月第几个周和起止区间存进 rule，具体日期由服务端按当前年份实时换算，不缓存也不写死年份，所以节日年年有效、区间节点出窗即从首页消失。首页取最近的四个节点，其余主题用「＋ 自定义活动」自己填写。日期规则本身和新增节点只能通过追加迁移修改，后台不提供规则编辑器也没有新建入口。节点不冒充实时热点。

真实热点数据源、Word/PDF 精细导出、自动发布、视频生成、外部账号授权及 OTA/PMS 接口属于后续范围，当前无模拟成功或伪造数据。

## API 与迁移

前缀 `/api/v1`，均要求会话；写入要求 Origin/CSRF/JSON，后台要求 ADMIN。除原有受限图片上传外，JSON 保持 64 KiB 上限。

| API                                                            | 用途                                           |
| -------------------------------------------------------------- | ---------------------------------------------- |
| GET /operations/templates                                      | 发布模板、可用文本模型、节点；不返回系统提示词 |
| GET/PATCH /operations/profile                                  | 本人常用资料及 revision                        |
| GET/POST /operations/creations                                 | 本人列表（每页 12 条）/新建                    |
| GET/PATCH/DELETE /operations/creations/:id                     | 详情/重命名/删除入口                           |
| POST /operations/creations/:id/revisions                       | AI 调整或分镜                                  |
| POST /operations/creations/:id/edits                           | 免费手工编辑版本                               |
| GET /operations/revisions/:id/brief?idea=0                     | 配图预填                                       |
| POST /generations/:id/stream                                   | 复用文本执行与读取                             |
| GET /admin/operations/templates                                | 草稿与发布历史                                 |
| POST /admin/operations/templates/preview                       | 无调用的文本预览                               |
| POST /admin/operations/templates/:id/versions、:id/publish     | 保存草稿/发布                                  |
| PATCH /admin/operations/templates/:id                          | 启停/排序                                      |
| GET /admin/operations/nodes、PATCH /admin/operations/nodes/:id | 节点列表/保存                                  |

第十九份追加迁移 `202610290001_operations` 新增 OperationsProfile、OperationNode、OperationTemplate、OperationTemplateVersion、OperationCreation、OperationRevision，总计 56 张业务表；VisualCreation 增加可空运营来源。包含六个已启用、无默认模型的模板与四个节点，不创建用户、套餐或渠道。

第二十份 `202610310001_operations_content_config` 为六个场景各插入一个 version=2 配置（分段、风格、卡片说明与提示词，字段不变）并改指 `currentVersionId`，历史作品继续指向提交时的版本。第二十一份 `202611010001_operation_node_rules` 给 OperationNode 增加 rule 与 brief 两列，把公共节日与高考、毕业季、开学季三个季节区间并入节点表（新增 21 条，共 25 条）并把冬季营销改成起止区间，SQL 约束月/日与 rule 不同时存在。两份都只追加数据与列，不增删表。旧迁移、原请求、价格、素材和账本不改写。

升级应用全部迁移并同步更新 API、Worker、用户端和后台。没有自动生产迁移或真实付费调用；验收命令与实际结果见 STATUS.md。
