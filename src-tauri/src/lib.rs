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

pub fn run() {
    store::init();
    perf::init();

    tauri::Builder::default()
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
