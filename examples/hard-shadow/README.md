# 示例工单：棱丘 7×7 硬影反推

由 `tools/make-example.js` 生成的自洽示例，演示完整链路：

- `workorder.json`：7×7 格网，横纵格距均 3 mm；高度档 0–4 mm；共边高差上限 2 mm；
  实测 `[3,3]=4`、`[2,3]=3`；3 盏照片灯（上 / 左 / 左上对角，各带每步升高）；
  3 盏复查新灯（下 / 右下对角 / 任意方位 205°、仰角 28°）。
- `outline.png`：透明轮廓（每格 20×20 块，31 个轮廓内格）。
- `photos/L1-top.png`、`L2-left.png`、`L3-nw.png`：按一张已知平滑丘体与严格挡光规则
  生成的格心标注照片（白=亮、黑=影、灰=未判；每灯另含 2 个刻意未判格）。

运行：

```sh
node tools/make-example.js        # 重新生成资产
npm run example:shadow            # 反推并把斜光稿写到 shadow-out/
```

`shadow-out/` 是一次实际烘焙的产物（solution.json、probe.csv、高度/法线贴图、
三灯校样稿、新灯稿与合法性变化图）。该例中求解得到 20 个高度确定格、
11 个未确定格；总高最小合法面总高 48 mm（生成照片的真面总高 58 mm，
差异来自观测不足以唯一确定全部格——这正是探针与新灯复查要暴露的信息）。

契约与字段说明见 [`../../docs/shadow-workorder.md`](../../docs/shadow-workorder.md)。
