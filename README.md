# StreamTube Accessible Desktop

基于 **Tauri v2 + WebView2** 构建的独立 Windows 无障碍 YouTube 桌面客户端，针对 **争渡读屏（ZDSR）** 与全键盘导航优化。本项目不是本地 `127.0.0.1` 浏览器网页服务器；应用内 `player/proxy.rs` 仅用于将 YouTube 分片流安全转发给内置 WebView2 播放器以避免 HTTP 403/限速。

## 上游致谢与许可

本项目复用并基于 [`Avaneesh-Inamdar/Stream-Tube-Desktop`](https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop)（`main` commit `2468493e86e70fa14d23c27f92e32deb1de17172`，`v1.2.5`，**MIT License**）的无 UI Rust 后端模块构建，保留原始 [LICENSE](LICENSE)。

`scripts/fetch_upstream.py` 会在构建前精确拉取该 commit 的真实无 UI 模块（已移除 `gpui-kit` 与 `vendor/` 补丁）：
- `src-tauri/src/api/`（全部 13 个文件：InnerTube、流提取、QuickJS 解密、SponsorBlock / DeArrow / RYD / RSS、TV 设备码登录、浏览器 Cookie 会话、历史同步与旧版注释）
- `src-tauri/src/store.rs`、`feed.rs`、`recommend.rs`、`import.rs`、`links.rs`、`locale.rs`、`display.rs`、`perf.rs`、`incognito.rs`
- `src-tauri/src/downloads/`（`mod.rs` 精简保留 `YTDLP_IOS` 与 `retry_with_ios`，以及 `transcript.rs`）
- `src-tauri/src/player/`（`proxy.rs`、`captions.rs`、`aspect.rs`、`shorts_preload.rs`、`mpv.rs`）
- `src-tauri/src/i18n.rs`（仅移除第 159 行 `gpui_kit::component::set_locale` 调用）及 `src-tauri/src/i18n/locales/` 全部 15 个语言 JSON（含 `zh-CN.json` 共 1,043 条词条）

## 无障碍与快捷键（ZDSR）

- **结构语义**：跳过链接、`<nav aria-label="主导航">`、`<main>`、`<h1>`/`<h2>` 标题层级。
- **实时播报**：全局 `aria-live="polite"` 状态区，播报加载、错误、跳转、音量/倍速变化与 SponsorBlock 自动跳过。
- **播放页快捷键**：
  - `Space` / `K`：播放 / 暂停
  - `J` / `L`：后退 / 前进 10 秒
  - `←` / `→`：后退 / 前进 5 秒
  - `↑` / `↓`：音量 +5% / -5%
  - `M`：静音 / 取消静音
  - `C`：切换字幕
  - `F`：全屏
  - `Shift+,` / `Shift+.`（`<` / `>`）：降低 / 提高倍速
  - `Escape`：退出全屏或返回上一视图

## Windows 构建

GitHub Actions 工作流（`.github/workflows/build-windows.yml`）会在推送到 `main` 或手动触发时于 `windows-latest` 上执行：
1. `python scripts/fetch_upstream.py`（拉取 `2468493` 真实后端并完成最小解耦）
2. `python scripts/gen_icons.py`（生成 `32x32.png`、`128x128.png`、`128x128@2x.png`、`icon.ico`）
3. `cargo check`
4. `cargo tauri build --bundles nsis` 并上传 Windows `.exe` 与 NSIS 安装包构件
