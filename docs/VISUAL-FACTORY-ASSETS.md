# 视图工厂入口配图

四张配图使用内置 image_gen 工具于 2026-10-26 生成，实际页面使用优化后的 WebP。图片仅作场景入口示意，不是用户素材或模型效果承诺。无文字/商标/外部追踪资源。

## room.webp

Photorealistic editorial commercial photograph for a Chinese hotel AI image creation tool category card, landscape 16:10. A believable contemporary boutique hotel guestroom in neutral daylight, immaculately made white king bed, soft beige upholstered headboard, warm pale oak nightstand and chair, a large window with trees and an ordinary urban view. Calm sophisticated warm-white palette with natural material texture. Composition simple and spacious, bed and window clearly recognizable at small thumbnail size, real photography, no people, no text, no logos, no graphics, no UI. A polished hotel photography sample, not fantasy architecture.

## food.webp

Photorealistic editorial commercial photograph for a hotel restaurant image creation category card, landscape 16:10. A beautifully plated refined Chinese fusion main course with golden seared fish, a few green vegetables and delicate sauce on a matte warm-white ceramic plate, pale linen restaurant table, natural window light, a softly blurred neutral hotel restaurant background. Restrained premium photography, realistic food and portions, fresh colors and tactile texture, main dish centered and recognizable at thumbnail size. Warm-white and beige overall palette, no people, no text, no logos, no UI.

## promo.webp

Premium photorealistic art-directed hotel marketing campaign key visual for a category card, landscape 16:10. A refined boutique hotel lakeside terrace at sunset, an inviting pale upholstered lounge chair, a folded linen throw and tea on a small oak side table, tranquil water and soft distant hills, subtle terracotta sunset and warm ivory architecture. Distinct clean poster-like editorial composition with open sky negative space on the left, but absolutely NO lettering, no text, no labels, no logos, no UI. Elegant restrained brand campaign photography with believable spatial perspective, not a fantasy resort.

## free.webp

Beautiful premium editorial creative architectural image for a hotel AI free-creation category card, landscape 16:10. An imaginative but believable modern Chinese courtyard boutique hotel at blue hour, a sculptural curved ivory wall, minimalist pale stone walkways, a small square reflecting pool, single graceful maple tree and soft amber interior lights. Precise clean composition, tactile real materials, quiet warm-white architecture with a small touch of dark blue twilight, photorealistic with an artistic composition. Clearly different from a bedroom or food photo, no people, no text, no lettering, no logos, no UI.

## 动作卡片示例

本分支当前有30组修前/修后 WebP（客房8组、餐饮10组、营销12组），连同原四张入口图共64个文件，均在 `apps/web/public/visual-factory/`。修后为 `<key>.webp`，修前为 `<key>-before.webp`。下表记录最初八组的用途；原交接没有保存其生成提示词，后续重新生成和审核记录见下文。本轮新增配图的完整提示词、源文件名、尺寸与SHA-256见 [素材清单](visual-factory-assets-manifest.json)。示例不承诺真实生成效果；后台替换的卡面保存在本地持久卷，仓库内置图作为回退。

| 文件前缀      | 板块   | 展示动作               |
| ------------- | ------ | ---------------------- |
| room-daylight | 客房   | 平衡窗外高光与室内暗部 |
| room-bedding  | 客房   | 铺平床品               |
| room-tidy     | 客房   | 清理生活痕迹           |
| lobby-floor   | 大厅   | 减弱地面反光           |
| meeting-desk  | 会议室 | 清空桌面               |
| meeting-night | 会议室 | 白天窗景换夜景         |
| facade-sky    | 外立面 | 修正天空               |
| facade-front  | 外立面 | 清理门前车辆与行人     |

## 逐组审核更新（2026-11-09）

按用户要求，每次只审核一项的修前/修后两张图，通过后才替换并开始下一项。新版图片全部使用新生成的底图，不参考旧图片；同组保持相同取景范围，仅处理指定问题。`room-bedding{,-before}.webp` 与 `room-daylight{,-before}.webp` 已由用户审核通过并替换；`room-tidy{,-before}.webp` 也已通过审核并替换。按用户最新要求暂停更换其余图片，剩余旧示例保持原样。此前批量生成和局部拼接试稿均未获批准，不用于项目。

## 地面反光审核更新（2026-11-11）

用户恢复逐组更新，并审核同意本组后替换 `lobby-floor-before.webp`、`lobby-floor.webp`。使用内置 image_gen，先生成全新大堂照片，再以该新图为唯一编辑目标减弱地面反光；未参考项目旧图。保留完整画幅归一为700×500、WebP质量92，不裁切、扩图或重构取景。原始生成文件分别为 `exec-5078be86-ed34-45f2-ae39-c6817a70e4fd.png`、`exec-3952e129-eb0a-4149-ba4a-ea698aa3d642.png`，用户审核副本保存在当前会话 outputs/visual-factory-review。

修前提示词：全新真实酒店大堂摄影，横向7:5，固定机位、端正垂直线；暖色石墙、胡桃木前台、两张休息椅、右侧落地窗。前景大面积浅暖灰抛光石材地面，真实细纹与拼缝清楚；唯一明显问题是窗光及天花灯光在地面形成过亮反射，局部冲淡纹理。房间其他部分曝光正常。无人物、文字、商标、边框或对照拼图。

修后提示词：编辑这张新生成的原图，仅减弱现有地面区域的过曝窗光和灯光反射，恢复原石材颜色与细纹，保留柔和倒影、接触阴影和抛光光泽。锁定原图画幅、机位、镜头、透视、家具位置、地砖拼缝及构图；地面以外的天花、墙面、前台、灯具、植物、椅子、桌子、窗框和窗外保持。边缘自然，无抹平、光晕、贴片或重复纹理，不扩图、不移动机位、不改变装修。

剩余会议室、外立面及新增餐饮/营销卡片仍按一组一审核继续；尚未获批的图片不替换项目资源。

## 会议室两组审核更新（2026-11-11）

两组分别经用户审核同意后替换，均使用内置 image_gen 新建底图，再以该新图为唯一编辑目标。各图保留完整画幅归一为700×500 WebP，质量92；未参考旧图或更换机位。

| 卡片       | 修前原始文件                                  | 修后原始文件                                  |
| ---------- | --------------------------------------------- | --------------------------------------------- |
| 桌面清空   | exec-54c872f8-232f-4fe1-96cb-60ff62c65825.png | exec-852d5f5f-fb05-42c2-b512-272af964b77b.png |
| 白天换夜景 | exec-0b865b22-799a-49bc-8943-3713c34f9c41.png | exec-d8988be4-da42-4cf7-94f4-ba85201a5d5f.png |

桌面清空修前提示词：全新商务酒店会议室真实摄影，横向7:5、固定眼平机位，胡桃木长桌、灰色座椅、墙面电视、右侧窗帘自然光。桌上有四个水瓶、两个杯子、纸张、笔记本、笔、手机与线缆、合上的电脑；物品之间露出真实木纹。无人物、文字、商标或对照拼图。修后仅移除桌上这些可移动物品及其阴影，用连续木纹补齐；锁定完整画幅、桌沿、家具位置、墙板、电视、窗帘和室内光线，不扩图或改变角度。

白天换夜景修前提示词：全新商务酒店会议室真实摄影，横向7:5、固定眼平机位，浅橡木会议桌、灰色座椅、暖色墙板及已开启的室内暖灯，右后方大窗清楚展示白天的普通中层建筑与树木，无可识别地标。修后只把同一窗格里的天空、原建筑和树木改为自然蓝调夜景，点亮少量既有窗户；保留原建筑轮廓及位置，室内灯光、曝光、家具、桌面、窗框和取景保持，只允许相应窗边反射轻微变化。

## 外立面两组审核更新（2026-11-11）

两组均经用户逐组审核同意，使用内置 image_gen 从新底图编辑对应问题，保留完整取景归一为700×500 WebP、质量92，无旧项目参考图。

| 卡片     | 修前原始文件                                  | 修后原始文件                                  |
| -------- | --------------------------------------------- | --------------------------------------------- |
| 天空修正 | exec-96a032d8-f49b-403e-b388-e9acf1e2f76e.png | exec-8cd06493-9556-4cbc-b930-05b5548b9f33.png |
| 门前清场 | exec-5b480ac7-ffa2-40b8-ac22-149187f808fd.png | exec-a8d7a297-3240-4b80-a410-88feafd8041e.png |

天空修正修前提示词：全新普通城市精品酒店外观真实摄影，横向7:5、固定眼平斜侧机位，浅色石材四层立面、金属入口雨棚、玻璃大堂、低矮花池；阴天灰白天空、略偏冷的漫射日光，建筑清晰真实，无人物车辆和文字。修后只把既有天空范围换成自然蓝天与少量柔云，轻微校正石材和玻璃偏色；锁定建筑体量、屋顶轮廓、石材纹理、窗格、植物、铺装和完整画幅，无扩图、移动机位或新增设施。

门前清场修前提示词：全新木饰面与暖白墙面酒店入口真实摄影，横向7:5、固定眼平正面机位，中央玻璃门、金属雨棚、花池、三层浅台阶；左前景临停车遮挡部分地面，右前景两位背面访客。无文字或商标。修后只移除车辆、两位行人及其阴影，按原透视、铺缝和石材补齐遮挡处；保留门头、门把手、室内陈设、灯具、树枝、植物和完整画幅，不扩图、不改变装修。

## 餐品链接主图审核更新（2026-11-11）

用户明确“更换菜品背景”是单张菜品图生成可直接挂商品链接的成品。只换远处墙面、只换空的深色台面两版均被否决，未用于项目。完整商业布景版本经用户确认“可以，就是这种”后，才安装 `food-background{,-before}.webp`。

内置 image_gen 新生成宫保鸡丁与白盘底图，普通浅灰台面、主体完整居中并留白；以此新图编辑为完整餐品主图，替换为暖木桌面、中式窗格背景、少量餐布筷子与绿植配衬，统一侧光及接触阴影。保持同一餐品、盘子、主体比例、画幅与角度，无额外菜品、价格或文案。此前历史图片仅用于理解需求，未作为生成参考图。原始修前为 `exec-a1bb83be-757e-4f0c-91a7-181d59bb1f48.png`，获批修后为 `exec-ea011550-d78b-459a-afd7-207fc49debc7.png`；保留完整画幅转为700×500 WebP、质量92。

## 更换餐具审核更新（2026-11-11）

`food-plate{,-before}.webp` 经用户确认“可以，使用这一组”后安装。全新底图为白色圆盘盛放菜品，修后更换深蓝色方盘，保留菜品、背景、视角和完整画幅。原始修前为 `exec-2dcc0546-d272-4ed5-97dd-7210f8603440.png`，修后为 `exec-a8ff5299-40b0-4435-82cd-f60825138d77.png`，转换为700×500 WebP、质量92。

## 餐饮与营销剩余配图（2026-11-11）

用户随后明确“剩下的你直接生成吧”“不用一组一组让我审了”，因此剩余20组按该授权直接生成并替换，供用户集中查看后指出需要调整的项目，不标记为已逐组审核。所有图片均由内置 image_gen 新创作，不以原项目图片为参考；修后编辑只引用对应的新底图。完整画幅转换为700×500 WebP、质量92，不通过裁切掩盖视角变化。

用户查看完整对照后已确认“都挺好的，不用调整了”，全部30组按当前版本定稿。剩余20组在素材清单中记为集中审核通过，保留原生成提示词、源文件名与文件摘要。

涉及人物时统一使用亚洲人。用户提出此要求时已停止原批次，餐厅无关人员底图重新生成亚洲顾客后再编辑；原非亚洲人物试稿未安装。酒店整体形象初稿存在扩展天空、改变构图的问题，也已重做并舍弃旧稿。营销成品包含对应中文宣传排版，但不虚构价格、优惠幅度、日期或真实酒店品牌。

| 分类     | 文件前缀          | 展示动作         |
| -------- | ----------------- | ---------------- |
| 餐品     | food-meal-compose | 多图合成套餐     |
| 餐品     | food-photo        | 专业摄影精修     |
| 餐品     | food-remove       | 去除指定物品     |
| 环境     | dining-light      | 餐厅补光校色     |
| 环境     | dining-table      | 餐桌摆台整理     |
| 环境     | dining-people     | 去除无关人员     |
| 环境     | dining-reflection | 玻璃桌面去反光   |
| 环境     | dining-atmosphere | 调整用餐氛围     |
| 活动海报 | promo-room-offer  | 客房促销         |
| 活动海报 | promo-meal-offer  | 餐饮套餐促销     |
| 活动海报 | promo-anniversary | 开业店庆         |
| 活动海报 | promo-wedding     | 婚宴宣传         |
| 活动海报 | promo-meeting     | 会议会务宣传     |
| 节日营销 | festival-offer    | 节日优惠促销     |
| 节日营销 | festival-meal     | 节日限定套餐     |
| 节日营销 | festival-stay     | 节日主题入住宣传 |
| 品牌宣传 | brand-image       | 酒店整体形象     |
| 品牌宣传 | brand-facilities  | 特色设施展示     |
| 品牌宣传 | brand-service     | 服务亮点展示     |
| 品牌宣传 | brand-collage     | 酒店多图组合宣传 |

浏览器回归逐张加载餐饮与营销44张实际卡面，校验其使用独立静态图而非通用场景回退，且解码尺寸为700×500。另生成独立对照页面，包含全部30组图片、板块筛选、搜索、需调整标记和名单复制；本地验证60张图片完整加载、筛选与标记交互及390px无横向溢出。
