# OTA 排版资源

`listing_templates` 中的三套 V5 版式、透明 PNG 图层、照片窗口配置，以及 `fonts` 中的中文字体，移植自用户提供的 `ota-operator.zip`。运行时仅加载这些静态资源，不执行原压缩包的程序，也不读取其配置或凭据。

`config.json` 保留原版式定义，`template-assets.json` 为服务端排版使用的照片窗口与图层布局。排版逻辑见 `packages/ota/src/renderer.ts`。

Noto 字体按 SIL Open Font License 1.1 分发，许可文字见 `fonts/LICENSE-NOTO-SANS-SC.txt` 与 `fonts/LICENSE-NOTO-SERIF-SC.txt`。服务端镜像保留这些许可文件。
