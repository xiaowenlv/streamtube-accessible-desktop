use std::path::{Path, PathBuf};

pub mod api;
pub mod commands;
pub mod display;
pub mod downloads;
pub mod feed;
pub mod i18n;
pub mod import;
pub mod incognito;
pub mod links;
pub mod locale;
pub mod perf;
pub mod player;
pub mod recommend;
pub mod store;

fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let target = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else if !target.exists() {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

fn migrate_legacy_data(data_dir: &Path) {
    let target_db = data_dir.join("streamtube.db");
    if target_db.exists() {
        return;
    }

    let Some(legacy_dir) = dirs::config_dir().map(|d| d.join("StreamTube")) else {
        return;
    };
    if !legacy_dir.is_dir() || legacy_dir == data_dir {
        return;
    }

    for name in [
        "streamtube.db",
        "streamtube.db-wal",
        "streamtube.db-shm",
        "settings.json",
        "yt-dlp.exe",
    ] {
        let src = legacy_dir.join(name);
        let dst = data_dir.join(name);
        if src.is_file() && !dst.exists() {
            let _ = std::fs::copy(&src, &dst);
        }
    }

    let legacy_ffmpeg = legacy_dir.join("ffmpeg");
    if legacy_ffmpeg.is_dir() {
        let _ = copy_dir_recursive(&legacy_ffmpeg, &data_dir.join("ffmpeg"));
    }
}

fn init_portable_data_dir() -> Option<PathBuf> {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))?;
    let data_dir = exe_dir.join("Data");
    let _ = std::fs::create_dir_all(&data_dir);
    migrate_legacy_data(&data_dir);
    unsafe {
        std::env::set_var("STREAMTUBE_DATA_DIR", &data_dir);
    }
    Some(data_dir)
}

pub fn run() {
    let portable_data_dir = init_portable_data_dir();
    store::init();
    perf::init();

    tauri::Builder::default()
        .setup(move |app| {
            if let Some(win_cfg) = app.config().app.windows.first() {
                let mut builder = tauri::WebviewWindowBuilder::from_config(app.handle(), win_cfg)?;
                if let Some(ref data_dir) = portable_data_dir {
                    let webview_dir = data_dir.join("WebView2");
                    let _ = std::fs::create_dir_all(&webview_dir);
                    builder = builder.data_directory(webview_dir);
                }
                builder.build()?;
            }
            Ok(())
        })
        .manage(commands::AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::t_all,
            commands::get_settings,
            commands::update_settings,
            commands::search_videos,
            commands::get_home_or_feed,
            commands::get_video_info,
            commands::get_video_extras,
            commands::get_comments,
            commands::get_channel,
            commands::get_shorts_feed,
            commands::get_subscriptions,
            commands::get_subscription_feed,
            commands::load_more_subscription_feed,
            commands::subscribe,
            commands::unsubscribe,
            commands::get_history,
            commands::save_progress,
            commands::import_subscriptions_content,
            commands::auth_status,
            commands::auth_start_login,
            commands::auth_poll_login,
            commands::auth_logout,
            commands::get_download_tools_status,
            commands::install_download_tool,
            commands::start_download,
            commands::list_downloads,
            commands::cancel_download,
            commands::remove_download,
            commands::open_download_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running StreamTube Accessible");
}
