# YouTube 播放器原生控制栏与边缘遮罩闪烁问题记录

- **状态**：待后续处理（TODO）
- **记录时间**：2026-11-26
- **相关文件**：
  - `LexiFlow/src/components/video/youtube-player.tsx`
  - `LexiFlow/src/components/video/media-study-workspace.tsx`

---

## 1. 现象描述

在外部视频（`EXTERNAL_VIDEO` / YouTube `YT.Player` iframe）播放工作台（如 `/videos/29ca580521024632b8f1d7`）中：
- 虽然已通过外层全覆盖透明点击盾禁用 `iframe` 鼠标悬停事件，并设置了 `controls=0` 与上下边缘黑色遮罩（`[data-pause-edge-shield="top"]` / `[data-pause-edge-shield="bottom"]`），但在播放/暂停切换或恢复播放后遮罩显隐瞬间，仍可能观察到闪烁感；
- 画面正中的原生播放/暂停大图标（`.player-controls-middle`）在暂停态仍会在中央出现。

---

## 2. 根因分析（2026-11-25 Chrome 远程调试实测结论）

通过 Chrome 远程调试（`DevToolsActivePort`）同步检查线上 `https://learn.trancy.org/practice/p8lvQQebvpg` 与本地安装的 Trancy Chrome 扩展（`mjdbhokoopacimoekfgkcoogikbfgngb` `8.0.2_0`），确认了技术边界：

1. **YouTube 视频流量与播放器本质**：
   - `learn.trancy.org` 网页端本身也是直接嵌入官方 `https://www.youtube.com/embed/...` iframe，由用户浏览器直连 YouTube 加载和解码视频流，**并不通过插件或 Trancy 服务器转发视频流**。
2. **Trancy 零闪烁隐藏两栏的真实实现**：
   - Trancy 并不是在网页侧靠定时黑边或 CSS 裁切遮挡，而是靠 **Chrome 扩展内容脚本**（`assets/edvideo-main.js`）运行在 `youtube.com/embed/*` 帧内；
   - 当检测到 `document.referrer` 属于 Trancy 域名时，直接在 YouTube iframe DOM 内部注入 `<style id="trancy-dashboard-embed-style">` 与 `eduser.css`：
     - 将 `.ytmVideoInfoOverlay`、`.ytmVideoInfoVideoTitleContainer`、`.ytmVideoInfoChannelAvatar`、`.ytmVideoInfoChannelLogo`（顶部标题与频道信息）、`.action-menu-engagement-buttons-wrapper`（分享/稍后观看）、`ytm-fullscreen-related-videos-entry-point-view-model`（更多视频）、`.player-controls-middle-core-buttons`（居中按钮）、`.ytmCuedOverlayHost`、`.ytp-pause-overlay` 等全部设为 `display: none !important`；
     - 仅保留暂停态右下角 `.watch-on-youtube-button-wrapper`（`YouTube` 标志）。
3. **纯网页端（无扩展）的浏览器限制**：
   - 受同源安全策略（SOP）限制，LexiFlow 网页前端（`https://175.24.164.47`）无法往跨域的 `youtube.com/embed/*` iframe 内注入任何 CSS/JS；
   - 外层 `[data-pause-edge-shield]` 即使做到“出现时 `0ms`（`transition-none`）、`seek` 同步激活、`5000ms` 后再淡出”，仍因 YouTube 内部 `#player-control-overlay` 自身有独立过渡（`0.2s` / `0.7s`）且无法向外通知状态完成时刻，容易在遮罩出现/淡出瞬间出现时间差闪烁，同时无法在不遮挡正中画面的前提下隐藏居中图标（实测 `839×472` 播放器内：`.player-controls-top` 位于 `y: 0..52`，底部按钮栏位于 `y: 412..460`，居中按钮 `.player-controls-middle` 位于 `y: 208..264`）。

---

## 3. 当前临时状态

- `LexiFlow/src/components/video/youtube-player.tsx` 当前保留了：
  - 外层全覆盖透明点击盾（阻断鼠标悬停触发原生进度条）；
  - 未开始播放前的干净封面图遮挡；
  - 暂停/缓冲/恢复 `5000ms` 窗口期的上下黑边遮罩（出现 `transition-none`，消失 `duration-300`）。

---

## 4. 后续可选修复方案

1. **方案 1A（纯网页免扩展 · 去闪烁最简版）**：
   - 移除 `showPauseEdgeShield` 上下黑边定时切换逻辑，保留全覆盖透明防悬停点击盾和底部外置控制台；可选是否在暂停时加一层轻微整帧暗化遮罩，消除切换闪烁。
2. **方案 1B（纯网页免扩展 · 固定黑边版）**：
   - 不做随播放/暂停状态切换的显隐过渡，直接固定遮住顶部约 `55px` 与底部约 `60px` 边缘区域（彻底消除显隐切换闪烁，代价是永久裁掉上下边缘少量画面）。
3. **方案 2（配套轻量 Chrome 扩展 · 与 Trancy 一致）**：
   - 新增极简扩展（仅 `manifest.json` + 内容脚本），在 `document.referrer` 为 LexiFlow 站点时向 `youtube.com/embed/*` 注入隐藏样式，并移除网页端 `[data-pause-edge-shield]`。
4. **方案 3（彻底摆脱 YouTube iframe · 走自研 Sutro 播放器）**：
   - 若后续具备稳定可访问 YouTube 媒体流的海外拉流节点，可参照 B 站现行方案经代理/直出流进入 `Sutro <MediaPlayer>`。
