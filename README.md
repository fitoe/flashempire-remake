# 闪客帝国 · FlashEmpire Remake

致敬中国早期 Flash 闪客时代的纯矢量动画门户复刻项目 —— 使用自研 **SWF → VectorFilm (`vectorfilm.scene/v0`)** 转换引擎，将经典 `.swf` 矢量图形与时间轴直接转换为纯矢量工程，并通过 **VectorFilmPlayer** 在现代浏览器中以 60fps 无限清晰播放（无需 Flash 插件、无需 Ruffle 模拟器）。

## 核心内容

- **68 部已转换的纯矢量作品**（`public/works/*.vf.json`）：来自开源 Flash 归档仓库，经 `tools/swf-to-vf.mjs` 解析 `FWS`/`CWS` 二进制流（`DefineShape 1-4`、`PlaceObject 1-3`、`ShowFrame` 等）转为原生 `vectorfilm.scene/v0` 工程。
- **闪客帝国历史名录**（`public/flashempire-history.json`）：收录人气 Top 500（总计 4,906 条）闪客帝国历史作品索引，数据源自 CC BY-SA 4.0 开源项目 [`rwv/flash-archive-project`](https://github.com/rwv/flash-archive-project)。
- **纯静态零后端架构**：自带 IntersectionObserver 懒加载与 GitHub Pages 自动部署工作流，打开即看。

## 本地运行与批量转换

```bash
# 1. 将任意本地 SWF 目录批量转换为 VectorFilm 纯矢量工程
node tools/swf-to-vf.mjs <输入SWF目录> ./public/works

# 2. 本地静态预览
npx serve public
```

## 致谢与许可

- 渲染引擎与播放器内核：[VectorFilm](https://github.com/fitoe/vectorfilm)
- 闪客帝国历史元数据：[rwv/flash-archive-project](https://github.com/rwv/flash-archive-project)（CC BY-SA 4.0）
- 示例代码与转换器采用 Apache-2.0 协议；归档 SWF 作品版权归原作者所有，仅作技术研究与数字文化保存展示。
