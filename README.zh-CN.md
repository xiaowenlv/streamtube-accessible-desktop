[English README](README.md)

# StreamTube 无障碍桌面版（Windows 便携版）

基于 **Tauri v2 + WebView2** 构建的 Windows 无障碍 YouTube 桌面客户端，复用 [`Avaneesh-Inamdar/Stream-Tube-Desktop`](https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop) v1.2.5（提交 `2468493`，MIT 许可证）中与 UI 无关的 Rust 核心后端，并面向**争渡读屏（ZDSR）**与键盘操作进行深度适配。

## 项目特性（v1.0.0）

### 简体中文界面与无障碍支持（ZDSR / 争渡读屏）

- 零打包构建的语义化 HTML / CSS / JS 前端（`ui/`），运行于 Microsoft Edge WebView2 原生 UIA 控件树之上。
- 提供“跳转到主内容”跳过链接、`banner` / `search` / `navigation` / `main` / `contentinfo` 语义地标以及清晰的标题层级。
- 对搜索状态、播放状态、SponsorBlock 跳过提示、下载进度及设置变更提供礼貌式 `aria-live="polite"` 语音播报。
- 从视频播放页或频道页返回上一列表时，自动恢复浏览位置与焦点。
- 高对比度浅色 / 深色主题，自动跟随系统配色与对比度偏好。
- 可读播报的播放进度滑块，动态更新 `aria-valuetext`。
- 完整键盘快捷键：
  - `/`：聚焦搜索框（支持搜索关键词或直接粘贴 YouTube 链接）
  - `空格` / `K`：播放 / 暂停（短视频页中 `J` / `K` 为下一条 / 上一条）
  - `J` / `L` 或 `←` / `→`：快退 / 快进
  - `↑` / `↓`：音量增大 / 减小
  - `M`：静音 / 取消静音
  - `C`：开关字幕
  - `A`：切换仅音频模式
  - `Esc`：从播放页 / 频道页返回上一页

### 播放器与倍速记忆

- 集成 `hls.js` 提供稳定的视频与音频流播放。
- 支持**仅音频模式**以及**字幕切换**（多语言轨道选择）。
- **视频与音乐独立倍速记忆**：完整播放页与纯音频音乐模式分别记忆各自的播放倍速（`0.5x` 至 `2.0x`）。
- 内置 SponsorBlock 赞助片段自动跳过、DeArrow 标题去标题党、Return YouTube Dislike 点踩数、章节跳转、简介、评论与观看历史。
- 支持配置可选网络代理（如 `http://127.0.0.1:10808` 或 `socks5://127.0.0.1:10808`）以及默认最高画质（`360p` / `480p` / `720p` / `1080p` / 自动最高）。

### 独立频道页、短视频与纯音频音乐模式

- **独立频道页**：显示频道简介、订阅数与视频数量，支持频道内容分页标签（首页、视频、短视频、直播等）、订阅/取消订阅以及分页加载更多。
- **短视频（Shorts）**：支持独立队列播放、自动播完下一条开关、静音、订阅频道、打开完整播放页与 `J` / `K` 快速切换。
- **纯音频音乐模式**：支持音乐搜索、推荐音乐加载、上一首 / 下一首切换、独立倍速调节以及音频/视频下载。

### 订阅与账号体系

- 订阅页清晰拆分为 **订阅动态** 与 **管理频道** 两个标签页。
- 支持 **账号云端订阅** 与 **本地订阅** 双来源切换。
- 支持多格式订阅导入（仅保存到本地订阅，不会覆盖云端订阅）：
  - YouTube Takeout CSV
  - NewPipe JSON
  - FreeTube `.db`
  - OPML / XML
  - Stream Tube 备份 JSON
- 内置 **YouTube TV OAuth2 设备码登录**：在设置页点击登录获取激活链接与授权码，在浏览器完成授权即可同步云端订阅。

### 内置下载管理器

- 在 **下载** 页支持一键安装 / 更新 `yt-dlp` 与 `ffmpeg`（带下载进度与 SHA-256 校验）。
- 未安装 `yt-dlp` 或 `ffmpeg` 时，仍可直接下载**仅音频**、**360p MP4** 以及**文稿 / 字幕（`.txt` / `.srt`）**。
- 支持下载格式：`1080p（推荐）`、`MP4 H.264+AAC`（`1080p` / `720p` / `480p` / `360p`）、`最高画质（可达 4K）`、`最高 720p`、`最高 480p`、`仅音频（m4a / webm）`、`.txt` 文稿、`.srt` 字幕。
- **播放页 / 音乐页实时下载进度与跳转**：开始下载后，实时轮询显示等待中、下载百分比、完成或失败状态，并提供 **查看下载页** 快捷按钮直达下载页。
- **频道页批量下载模式**：在频道页点击 **批量下载** 可开启多选工具栏，支持为每个视频卡片渲染无障碍复选框（空格键可勾选）、**全选当前列表**、**取消全选**、统一格式选择、实时选中数量统计、**开始下载** 与 **前往下载页**；在“加载更多”追加视频时保留已有勾选，切换至其他频道时自动重置。

## 默认便携目录结构

程序默认采用绿色便携目录布局，所有数据与下载文件均保存在程序所在目录下：

```text
<程序目录>/
├── streamtube-accessible-desktop.exe
├── Data/
│   ├── streamtube.db          # SQLite 数据库（历史、本地订阅、下载记录等）
│   ├── settings.json          # 应用设置与登录状态
│   ├── yt-dlp.exe             # 一键安装的 yt-dlp
│   ├── ffmpeg/                # 一键安装的 ffmpeg
│   └── WebView2/              # WebView2 用户数据目录
└── Downloads/                 # 默认下载目录（可通过设置自定义）
```

- 首次启动时，若 `<程序目录>\Data\streamtube.db` 不存在，程序会自动从旧版 `%APPDATA%\StreamTube` 执行一次**只读复制迁移**（复制 `streamtube.db`、`-wal` / `-shm`、`settings.json`、`yt-dlp.exe` 与 `ffmpeg/`），**绝不删除原目录文件**。
- 若旧配置中保存的是未手动选择过的默认路径 `Downloads\Stream Tube`，程序会自动忽略并改用 `<程序目录>\Downloads`；用户手动选择过的自定义路径仍会正常保留。

## 下载与快速上手

1. 前往仓库的 [Releases 页面](https://github.com/xiaowenlv/streamtube-accessible-desktop/releases) 或对应的 GitHub Actions 构建产物页面下载最新便携绿色包 `StreamTube-Accessible-Windows-Portable.zip`。
2. 解压到任意具有写入权限的文件夹（建议不要放在系统 `Program Files` 目录下）。
3. 确保系统已安装 **Microsoft Edge WebView2 Runtime**（Windows 10/11 通常已预装）。
4. 双击运行 `streamtube-accessible-desktop.exe` 即可使用。
5. 如需升级版本，只需用新版 `.exe` 覆盖旧版，并**保留同级的 `Data/` 与 `Downloads/` 文件夹**即可完整保留所有数据、设置、登录状态和已下载文件。

## 常见问答与注意事项

- **是否有安装包（NSIS）？** 目前默认仅发布便携绿色 ZIP 包，不生成安装程序，也不会向系统写入安装项。
- **是否内置本地 `127.0.0.1` Web 管理服务？** 否。应用直接通过 Tauri v2 IPC 与 Rust 后端通信，不对外暴露本地 Web 管理端口。
- **能否直接删除 `Data/` 目录？** 不建议。误删 `Data/` 会导致本地订阅、观看历史、设置、登录状态以及已安装的 `yt-dlp` / `ffmpeg` 丢失。
- **未安装 `yt-dlp` 或 `ffmpeg` 能下载吗？** 可以，仍支持下载仅音频、360p MP4 以及 `.txt` / `.srt` 文稿与字幕；如需下载 720p/1080p/4K 音视频合并格式，请前往 **下载** 页一键安装即可。

## 技术架构与上游致谢

- **框架**：Tauri v2 + Microsoft Edge WebView2（Rust edition 2024）。
- **复用的上游后端模块**（来自 **Stream-Tube-Desktop** v1.2.5 / 提交 `2468493`，MIT 许可证）：
  `src-tauri/src/` 下的 `api/`、`store.rs`、`feed.rs`、`recommend.rs`、`import.rs`、`links.rs`、`locale.rs`、`display.rs`、`downloads/transcript.rs`、`player/proxy.rs`、`player/captions.rs`、`player/aspect.rs`、`incognito.rs`、`perf.rs` 与 `i18n/locales/zh-CN.json`。
- `i18n.rs` 已移除 `gpui_kit::component::set_locale` 调用，实现与 `gpui-kit` 解耦，无需任何 `vendor/` 补丁即可在 Tauri v2 下干净编译。
- **下载管理器**：`src-tauri/src/downloads/mod.rs` 基于上游移植，使用 Tauri 状态管理（无 `gpui_kit` 依赖）。

## 从源码构建（Windows 便携版）

```powershell
python scripts/fetch_upstream.py
python scripts/gen_icons.py
cargo install tauri-cli --version "^2"
cargo tauri build --no-bundle
```

编译生成的发布可执行文件位于 `src-tauri/target/release/streamtube-accessible-desktop.exe`。

GitHub Actions 自动化构建（`.github/workflows/build-windows.yml`）运行在 `windows-latest` 上，会将可执行文件、`LICENSE` 与 `PORTABLE_NOTE.txt` 打包为单个便携绿色压缩包 `StreamTube-Accessible-Windows-Portable.zip`。

## 许可证

本项目遵循 **MIT 许可证**。完整版权与许可声明请参阅仓库根目录下的 [LICENSE](./LICENSE)。
