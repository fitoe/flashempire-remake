# 闪客帝国 · FlashEmpire Remake

致敬中国早期 Flash 闪客时代的纯矢量动画门户复刻项目 —— 使用 **VectorFilm 原生 Rust 引擎**（`vectorfilm-cli import-swf` + `export --out *.vf`），将经典 `.swf` 矢量图形与时间轴无损封装为 **`VF01` 压缩二进制容器（`.vf`）**，并通过 **VectorFilmPlayer**（内置 `DecompressionStream('deflate')` 二进制解包器）在现代浏览器中以 60fps 无限清晰播放。

## 核心内容

- **40 部原生 `VF01` 二进制 `.vf` 作品**（`public/works/*.vf`）：经 Rust 引擎 `import-swf` + `export .vf` 编码为 `VF01` 紧凑二进制容器（20 字节魔数头 + RFC 1950 zlib 压缩载荷，相比原始 JSON 体积缩小 90%–98%）。
- **闪客帝国历史名录**（`public/flashempire-history.json`）：收录人气 Top 500（总计 4,906 条）闪客帝国历史作品索引，数据源自 CC BY-SA 4.0 开源项目 [`rwv/flash-archive-project`](https://github.com/rwv/flash-archive-project)。
- **纯静态零后端架构**：自带 IntersectionObserver 懒加载、禁用旧 SWF 广告弹窗（`open_url` 沙箱拦截）与 GitHub Pages 自动部署工作流。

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
