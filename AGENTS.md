---
description: Local X-drive Chinese classic Flash (SWF) archive locations, catalog index, and maintenance script for flashempire-remake and related sessions.
---

# 本地国产经典 Flash 归档资源位置

本机 `X:\flash-archive\` 已归档并校验完成国产经典 Flash（`.swf`）原件及元数据，可供其他会话直接检索、读取或接入 VectorFilm 转换流程（`tools/swf-to-vf.mjs`）。

## 1. 主归档库：`X:\flash-archive\cn-flash-collection\`

- **规模与完整性**：**12,400 / 12,404 部**已下载并通过 SHA-256 与文件头校验（`CWS` 8,965 部、`FWS` 3,435 部），总计 **39.85 GB**。
  - 闪吧 (`flash8`)：7,236 / 7,236 部（31.13 GB）
  - 闪客帝国 (`flashempire`)：4,903 / 4,906 部（8.70 GB，历史人气 Top 500 已全部完成）
  - 牛牛漫画 (`niuniu`)：261 / 262 部（0.02 GB）
  - 仅 4 部源站 HTTP 404（94–2,918 B 残缺条目）：`flashempire #1532`《光阴的故事》、`#2159`《小樱桃卡通之我的老爸老妈（上）》、`#7472`《波斯猫》、`niuniu`《对攻球赛》。
- **目录结构**（分类目录均为 **NTFS 硬链接**，不额外占用磁盘空间）：
  - `by-sha256/{aa}/{sha256}.swf` — 内容寻址唯一原件
  - `top-popular/` — 闪客帝国历史人气 Top 500（按排名编号）
  - `by-source/flashempire/{year}/` — 闪客帝国按年份分类
  - `by-source/flash8/{id_bucket}/` — 闪吧按 ID 每 5,000 部一个子目录
  - `by-source/niuniu/{category}/` — 牛牛漫画按分类整理
- **索引与工具**：
  - `catalog.sqlite` — SQLite 主索引（表 `works`：含 `sha256`, `expected_size`, `actual_size`, `primary_source`, `sources`, `source_id`, `title`, `author`, `year`, `popularity`, `category`, `description`, `original_url`, `page_url`, `download_url`, `rank_popular`, `canonical_path`, `status`, `swf_magic`, `swf_version`）
  - `catalog.csv` / `catalog.json` — 通用导出清单
  - `index.html` — 离线可搜索目录
  - `README.md` — 归档说明
  - `scripts/archive_manager.py` — 下载/校验/硬链接整理/导出脚本（子命令：`init` / `download` / `organize` / `export` / `stats`）

## 2. 同级其他目录（保留原状）

- `X:\flash-archive\flash-archive-project\` — `rwv/flash-archive-project`（CC BY-SA 4.0）原始仓库，含 `flash.json`（12,404 条）与 `screenshots.json`（12,132 条）。
- `X:\flash-archive\flashresurrection-swf\` — 27 个英文/海外经典 Flash 游戏 `.swf`（229.5 MB）。
- `X:\flash-archive\hf-swf-vault\` — `M5-Dev/swf-vault` 部分 `.swf`（29 个，14.7 MB）。
- `X:\flash-archive\milindhg-flash-animations\` — 24 个英文 Flash 小动画（7.3 MB）。

## 3. 上游源信息

- 在线站：`https://flash.homes/`（原 `https://flash.zczc.cz/` 已 301 重定向至此）
- SWF 原件分发节点：`https://{0..9}.swf.flash.homes/{sha256}.swf`（支持 `Accept-Ranges: bytes`）
- 注意：`https://flash.homes/robots.txt` 禁止 `/api/`，请勿抓取 `/api/`；旧版 `flash-swf.zczc.cz` 与旧 `screenshots.json` PNG 哈希在当前域名已返回 404。
- 版权提示：归档 SWF 原件版权归原作者所有，仅作本地技术研究与数字文化保存使用。
