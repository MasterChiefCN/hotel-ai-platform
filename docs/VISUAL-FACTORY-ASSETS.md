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

本分支另有八组修前/修后 WebP，连同原四张入口图共20个文件，均在 `apps/web/public/visual-factory/`。修后为 `<key>.webp`，修前为 `<key>-before.webp`。原生成提示词未随交接保存，下表仅记录文件用途，不冒充生成记录。示例不承诺真实生成效果；后台替换的卡面保存在本地持久卷，仓库内置图作为回退。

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
