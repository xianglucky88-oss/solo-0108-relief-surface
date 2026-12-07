# 起棱工坊

透明轮廓浮雕材质烘焙台。从透明轮廓求内外距离，沿可控剖面生成厚度、切线空间法线与倾斜光照预览，给材质使用者输出贴图。

## 启动

需要 Node.js 22 和带 ES Modules、Canvas 的现代浏览器。Linux 可直接执行以下命令。

```sh
npm run build
npm start
```

在浏览器打开 `http://127.0.0.1:8080`。用 `PORT` 修改端口。

打开透明素材或使用内置轮廓，设置阈值、坡宽、厚度和剖面。移动光位观察明暗，点击预览读取单像素的距离、高度、法线。下载高度 PNG、法线 PNG 和 JSON。

运行 `npm run check` 可执行内置样例的 10 个主流程检查。

## 硬影反推工单

除轮廓正推烘焙外，仓库还提供“由硬影照片反推浮雕高度并交斜光稿”的工单管线（`domain/shadow/` + `tools/shadow.js`）：工单给透明轮廓、横纵毫米格距、格心高度档、实测高与共边高差上限；逐灯给行/列/对角来向及每步升高，照片按格心标亮/影/未判。求解器把全部观测联合为精确有限域约束（仅轮廓内柱顶可挡光，沿来向严格高过光线才挡，未判实格仍可挡），逐格给合法极值并区分是否确定，取总高最小合法面作校样；再按物理格距重算法线与真实落影，在新灯下复查校样明暗与其它合法面是否会变。无解时报尺规或观测冲突、写 `conflict.json` 并停烘（退出码 2）。

```sh
npm run example:shadow                 # 跑 examples/hard-shadow 示例，产物在 shadow-out/
node tools/shadow.js <工单.json|目录>   # 处理自己的工单，--out 指定输出目录
npm run check -- shadow                # 硬影流程自检（含暴力 oracle 核对）
node tools/shadow-check.js             # 完整自检（随机往返/冲突/CLI/法线）
```

工单 JSON 契约、坐标与严格挡光约定、产物清单见 [`docs/shadow-workorder.md`](docs/shadow-workorder.md)；可运行示例见 [`examples/hard-shadow/`](examples/hard-shadow/)。
