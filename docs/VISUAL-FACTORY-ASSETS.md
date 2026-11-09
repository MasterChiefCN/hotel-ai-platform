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
