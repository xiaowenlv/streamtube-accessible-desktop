[简体中文说明](README.zh-CN.md)

# StreamTube Accessible Desktop

Accessible Windows YouTube desktop client built with **Tauri v2 + WebView2**, reusing the UI-independent Rust backend of [`Avaneesh-Inamdar/Stream-Tube-Desktop`](https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop) v1.2.5 (`2468493`, MIT License).

## Attribution & License

The Rust backend modules under `src-tauri/src/` (`api/`, `store.rs`, `feed.rs`, `recommend.rs`, `import.rs`, `links.rs`, `locale.rs`, `display.rs`, `downloads/transcript.rs`, `player/proxy.rs`, `player/captions.rs`, `player/aspect.rs`, `incognito.rs`, `perf.rs`, and `i18n/locales/zh-CN.json`) are reused from **Stream-Tube-Desktop** v1.2.5 (`main` / `2468493`) under the **MIT License**. See [LICENSE](./LICENSE) for the full copyright and license notice.

`i18n.rs` is decoupled from `gpui-kit` by removing the `gpui_kit::component::set_locale` call so the backend compiles cleanly under Tauri v2 with no `gpui-kit` or `vendor/` patches.

## Accessibility Highlights (ZDSR / 争渡读屏)

- Zero-bundler semantic HTML/CSS/JS frontend (`ui/`) running inside Microsoft Edge WebView2 (native UIA tree).
- Skip link (`跳转到主内容`), semantic landmarks (`banner`, `search`, `navigation`, `main`, `contentinfo`), and clean heading hierarchy.
- Polite `aria-live` status announcements for searches, playback state, SponsorBlock skips, and setting changes.
- Full keyboard shortcuts:
  - `/` Focus search
  - `Space` / `K` Play or Pause
  - `J` / `L` or `←` / `→` Seek backward / forward
  - `↑` / `↓` Volume up / down
  - `M` Mute
  - `C` Toggle captions
  - `A` Toggle Audio-Only mode
  - `Esc` Back from watch view
- Accessible seek slider with dynamic spoken `aria-valuetext`.
- Built-in SponsorBlock auto-skip, DeArrow titles, Return YouTube Dislike counts, chapters, description, comments, subscriptions, and watch history.
- High-contrast light/dark theme following system preferences.

## Build (Windows Portable)

```powershell
python scripts/fetch_upstream.py
python scripts/gen_icons.py
cargo install tauri-cli --version "^2"
cargo tauri build --no-bundle
```

The release executable is built at `src-tauri/target/release/streamtube-accessible-desktop.exe`.

Automated CI builds (`ci/build-windows.yml`, copy to `.github/workflows/build-windows.yml`) run on `windows-latest` and package the release `.exe`, `LICENSE`, and `PORTABLE_NOTE.txt` into a single portable green ZIP artifact: `StreamTube-Accessible-Windows-Portable.zip` (no installer). Requires the Microsoft Edge WebView2 Runtime on Windows.
