use crate::api::auth;
use crate::api::innertube::{self, SearchFilter};
use crate::api::services::{self, Segment};
use crate::api::streams;
use crate::api::types::{CaptionTrack, Item, VideoItem};
use crate::downloads;
use crate::feed;
use crate::import;
use crate::i18n::{self, AppLanguage};
use crate::player::proxy;
use crate::recommend;
use crate::store::{self, Settings, Subscription};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Default)]
pub struct AppState {
    pub last_video_id: Mutex<Option<String>>,
    pub pending_login: Mutex<Option<auth::DeviceCode>>,
    pub downloads: downloads::DownloadManager,
    pub account_feed_cache: Mutex<Option<(Vec<VideoItem>, usize, Option<String>)>>,
}

#[derive(Clone, Debug, Serialize)]
pub struct CaptionTrackDto {
    pub lang: String,
    pub name: String,
    pub url: String,
    pub auto: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct SponsorSegmentDto {
    pub category: String,
    pub label: String,
    pub action: String,
    pub start: f64,
    pub end: f64,
    pub uuid: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct StreamOptionDto {
    pub itag: u32,
    pub url: String,
    pub mime: String,
    pub codecs: String,
    pub quality_label: String,
    pub height: u32,
    pub is_audio: bool,
    pub is_muxed: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct ChapterDto {
    pub title: String,
    pub start: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct VideoInfoDto {
    pub id: String,
    pub title: String,
    pub original_title: Option<String>,
    pub author: String,
    pub channel_id: String,
    pub views_text: String,
    pub date_text: String,
    pub likes_text: Option<String>,
    pub dislikes_text: Option<String>,
    pub description: String,
    pub duration_secs: u64,
    pub is_live: bool,
    pub is_subscribed: bool,
    pub resume_position: Option<f64>,
    pub video_url: Option<String>,
    pub video_mime: Option<String>,
    pub audio_url: Option<String>,
    pub audio_mime: Option<String>,
    pub muxed_url: Option<String>,
    pub muxed_mime: Option<String>,
    pub hls_url: Option<String>,
    pub stream_source: String,
    pub formats: Vec<StreamOptionDto>,
    pub captions: Vec<CaptionTrackDto>,
    pub chapters: Vec<ChapterDto>,
    pub sponsor_segments: Vec<SponsorSegmentDto>,
    pub comments_token: Option<String>,
    pub comment_count_text: Option<String>,
    pub related: Vec<VideoItem>,
}

#[derive(Clone, Debug, Serialize)]
pub struct VideoExtrasDto {
    pub title_override: Option<String>,
    pub likes: Option<String>,
    pub dislikes: Option<String>,
    pub sponsor_segments: Vec<SponsorSegmentDto>,
}

#[derive(Clone, Debug, Serialize)]
pub struct CommentDto {
    pub id: String,
    pub author: String,
    pub text: String,
    pub published: String,
    pub likes: String,
    pub reply_count: String,
    pub is_creator: bool,
    pub is_pinned: bool,
    pub hearted: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct CommentPageDto {
    pub items: Vec<CommentDto>,
    pub continuation: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct HistoryEntryDto {
    pub video: VideoItem,
    pub watched_at: i64,
    pub progress: f64,
    pub duration: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct SearchResponseDto {
    pub items: Vec<VideoItem>,
    pub continuation: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(default)]
pub struct SettingsPatch {
    pub app_language: Option<String>,
    pub audio_only: Option<bool>,
    pub captions_enabled: Option<bool>,
    pub captions_lang: Option<String>,
    pub sponsorblock: Option<bool>,
    pub dearrow_titles: Option<bool>,
    pub ryd: Option<bool>,
    pub autoplay_next: Option<bool>,
    pub resume_playback: Option<bool>,
    pub loop_video: Option<bool>,
    pub seek_step: Option<f64>,
    pub volume: Option<f64>,
    pub default_speed: Option<f64>,
    pub default_quality: Option<u32>,
    pub region: Option<String>,
    pub language: Option<String>,
    pub proxy: Option<String>,
}

impl Default for SettingsPatch {
    fn default() -> Self {
        Self {
            app_language: None,
            audio_only: None,
            captions_enabled: None,
            captions_lang: None,
            sponsorblock: None,
            dearrow_titles: None,
            ryd: None,
            autoplay_next: None,
            resume_playback: None,
            loop_video: None,
            seek_step: None,
            volume: None,
            default_speed: None,
            default_quality: None,
            region: None,
            language: None,
            proxy: None,
        }
    }
}

fn items_to_videos(items: Vec<Item>) -> Vec<VideoItem> {
    items
        .into_iter()
        .filter_map(|it| match it {
            Item::Video(v) => Some(v),
            _ => None,
        })
        .collect()
}

fn map_caption(t: &CaptionTrack) -> CaptionTrackDto {
    CaptionTrackDto {
        lang: t.lang.clone(),
        name: t.name.clone(),
        url: proxy::local_pass(&t.url),
        auto: t.auto,
    }
}

fn map_segment(s: Segment) -> SponsorSegmentDto {
    let label = services::sponsor_category_name(&s.category).to_string();
    SponsorSegmentDto {
        category: s.category,
        label,
        action: s.action,
        start: s.start,
        end: s.end,
        uuid: s.uuid,
    }
}

fn settings_to_json(s: &Settings) -> Value {
    serde_json::json!({
        "app_language": s.app_language.code(),
        "audio_only": s.audio_only,
        "captions_enabled": s.captions_enabled,
        "captions_lang": s.captions_lang,
        "sponsorblock": s.sponsorblock,
        "dearrow_titles": s.dearrow_titles,
        "ryd": s.ryd,
        "autoplay_next": s.autoplay_next,
        "resume_playback": s.resume_playback,
        "loop_video": s.loop_video,
        "seek_step": s.seek_step,
        "volume": s.volume,
        "default_speed": s.default_speed,
        "default_quality": s.default_quality,
        "region": s.region,
        "language": s.language,
        "proxy": s.proxy,
    })
}

#[tauri::command]
pub fn t_all() -> Value {
    i18n::catalog_json()
}

#[tauri::command]
pub fn get_settings() -> Value {
    let s = store::settings_snapshot();
    settings_to_json(&s)
}

#[tauri::command]
pub fn update_settings(patch: SettingsPatch) -> Value {
    store::update_settings(|s| {
        if let Some(code) = patch.app_language {
            s.app_language = match code.as_str() {
                "zh-CN" | "zh" | "zh-Hans" => AppLanguage::ChineseSimplified,
                _ => AppLanguage::English,
            };
        }
        if let Some(v) = patch.audio_only {
            s.audio_only = v;
        }
        if let Some(v) = patch.captions_enabled {
            s.captions_enabled = v;
        }
        if let Some(v) = patch.captions_lang {
            s.captions_lang = v;
        }
        if let Some(v) = patch.sponsorblock {
            s.sponsorblock = v;
        }
        if let Some(v) = patch.dearrow_titles {
            s.dearrow_titles = v;
        }
        if let Some(v) = patch.ryd {
            s.ryd = v;
        }
        if let Some(v) = patch.autoplay_next {
            s.autoplay_next = v;
        }
        if let Some(v) = patch.resume_playback {
            s.resume_playback = v;
        }
        if let Some(v) = patch.loop_video {
            s.loop_video = v;
        }
        if let Some(v) = patch.seek_step {
            s.seek_step = v.clamp(1.0, 120.0);
        }
        if let Some(v) = patch.volume {
            s.volume = v.clamp(0.0, 100.0);
        }
        if let Some(v) = patch.default_speed {
            s.default_speed = v.clamp(0.25, 4.0);
        }
        if let Some(v) = patch.default_quality {
            s.default_quality = v;
        }
        if let Some(v) = patch.region {
            s.region = v;
        }
        if let Some(v) = patch.language {
            s.language = v;
        }
        if let Some(v) = patch.proxy {
            s.proxy = v;
        }
    });
    let s = store::settings_snapshot();
    settings_to_json(&s)
}

#[tauri::command]
pub async fn search_videos(query: String, continuation: Option<String>) -> Result<SearchResponseDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let q = query.trim().to_string();
        if let Some(tok) = continuation.filter(|t| !t.is_empty()) {
            let page = innertube::search_continue(&tok).map_err(|e| e.to_string())?;
            return Ok(SearchResponseDto {
                items: items_to_videos(page.items),
                continuation: page.continuation,
            });
        }
        if q.is_empty() {
            return Ok(SearchResponseDto {
                items: Vec::new(),
                continuation: None,
            });
        }
        store::search_history_add(&q);
        let page = innertube::search(&q, &SearchFilter::default()).map_err(|e| e.to_string())?;
        Ok(SearchResponseDto {
            items: items_to_videos(page.items),
            continuation: page.continuation,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_home_or_feed() -> Result<Vec<VideoItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let subs = store::subscriptions();
        if !subs.is_empty() {
            let (cached, _) = feed::cached_feed(None);
            if !cached.is_empty() {
                return Ok(cached);
            }
            let (fresh, _) = feed::refresh(None, |_, _| {});
            if !fresh.is_empty() {
                return Ok(fresh);
            }
        }
        if recommend::available() {
            let recs = items_to_videos(recommend::for_you());
            if !recs.is_empty() {
                return Ok(recs);
            }
        }
        let page = innertube::explore("FEtrending").or_else(|_| {
            innertube::search("music", &SearchFilter::default())
        });
        match page {
            Ok(p) => Ok(items_to_videos(p.items)),
            Err(e) => Err(e.to_string()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_video_info(
    state: tauri::State<'_, AppState>,
    video_id: String,
) -> Result<VideoInfoDto, String> {
    *state.last_video_id.lock() = Some(video_id.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let settings = store::settings_snapshot();
        let (watch_res, streams_res) = std::thread::scope(|s| {
            let w_handle = s.spawn(|| {
                innertube::watch_page(&video_id, None).map_err(|e| e.to_string())
            });
            let st_handle = s.spawn(|| {
                streams::get_streams(&video_id).map_err(|e| e.to_string())
            });
            let w = w_handle
                .join()
                .unwrap_or_else(|_| Err("watch_page thread panicked".to_string()));
            let st = st_handle
                .join()
                .unwrap_or_else(|_| Err("get_streams thread panicked".to_string()));
            (w, st)
        });
        let watch = watch_res?;
        let stream_info = streams_res?;

        let title = if !watch.title.is_empty() {
            watch.title.clone()
        } else {
            stream_info.title.clone()
        };
        let original_title: Option<String> = None;
        let dislikes_text: Option<String> = None;
        let sponsor_segments: Vec<SponsorSegmentDto> = Vec::new();

        // Prefer MP4 (H.264/AAC) for reliable native playback in Windows WebView2.
        let muxed_best = stream_info
            .muxed
            .iter()
            .filter(|f| f.mime.contains("mp4"))
            .max_by_key(|f| f.height)
            .or_else(|| stream_info.muxed.iter().max_by_key(|f| f.height))
            .or_else(|| stream_info.muxed.first());
        let audio_best = stream_info
            .audio
            .iter()
            .filter(|f| f.mime.contains("mp4") || f.mime.contains("m4a"))
            .max_by_key(|f| f.bitrate)
            .or_else(|| stream_info.audio.iter().filter(|f| f.mime.contains("webm")).max_by_key(|f| f.bitrate))
            .or_else(|| stream_info.audio.iter().max_by_key(|f| f.bitrate));
        let video_best = stream_info
            .video
            .iter()
            .filter(|f| f.mime.contains("mp4") && (f.height <= settings.default_quality.max(360) || settings.default_quality == 0))
            .max_by_key(|f| (f.height, f.bitrate))
            .or_else(|| stream_info.video.iter().filter(|f| f.height <= settings.default_quality.max(360) || settings.default_quality == 0).max_by_key(|f| (f.height, f.bitrate)))
            .or_else(|| stream_info.video.iter().max_by_key(|f| f.height));

        let muxed_url = muxed_best.map(|f| proxy::local_url(&f.url, f.content_length, &f.mime));
        let muxed_mime = muxed_best.map(|f| f.mime.clone());
        let audio_url = audio_best.map(|f| proxy::local_url(&f.url, f.content_length, &f.mime));
        let audio_mime = audio_best.map(|f| f.mime.clone());
        let video_url = video_best.map(|f| proxy::local_url(&f.url, f.content_length, &f.mime));
        let video_mime = video_best.map(|f| f.mime.clone());
        let hls_url = stream_info
            .hls_url
            .as_deref()
            .map(|u| proxy::local_hls(u, settings.default_quality, None));

        let mut formats = Vec::new();
        for f in stream_info.muxed.iter().chain(stream_info.audio.iter()).chain(stream_info.video.iter()) {
            formats.push(StreamOptionDto {
                itag: f.itag,
                url: proxy::local_url(&f.url, f.content_length, &f.mime),
                mime: f.mime.clone(),
                codecs: f.codecs.clone(),
                quality_label: f.quality_label.clone(),
                height: f.height,
                is_audio: f.is_audio,
                is_muxed: f.is_muxed,
            });
        }

        let captions = stream_info.captions.iter().map(map_caption).collect();
        let chapters = watch
            .chapters
            .into_iter()
            .map(|c| ChapterDto {
                title: c.title,
                start: c.start,
            })
            .collect();

        let channel_id = if !watch.channel.id.is_empty() {
            watch.channel.id.clone()
        } else {
            stream_info.channel_id.clone()
        };
        let author = if !watch.channel.name.is_empty() {
            watch.channel.name.clone()
        } else {
            stream_info.author.clone()
        };

        let hist_item = VideoItem {
            id: video_id.clone(),
            title: title.clone(),
            channel_name: author.clone(),
            channel_id: Some(channel_id.clone()).filter(|s| !s.is_empty()),
            duration_secs: Some(stream_info.length_secs),
            views_text: Some(watch.views_text.clone()).filter(|s| !s.is_empty()),
            published_text: Some(watch.date_text.clone()).filter(|s| !s.is_empty()),
            thumbnail: innertube::default_thumb(&video_id),
            is_live: watch.is_live || stream_info.is_live,
            ..Default::default()
        };
        store::history_add(&hist_item);

        let resume_position = if settings.resume_playback {
            store::resume_position(&video_id)
        } else {
            None
        };

        Ok(VideoInfoDto {
            id: video_id.clone(),
            title,
            original_title,
            author,
            is_subscribed: store::is_subscribed(&channel_id),
            channel_id,
            views_text: watch.views_text,
            date_text: watch.date_text,
            likes_text: watch.likes_text,
            dislikes_text,
            description: if !watch.description.is_empty() {
                watch.description
            } else {
                stream_info.description
            },
            duration_secs: stream_info.length_secs,
            is_live: watch.is_live || stream_info.is_live,
            resume_position,
            video_url,
            video_mime,
            audio_url,
            audio_mime,
            muxed_url,
            muxed_mime,
            hls_url,
            stream_source: stream_info.source.to_string(),
            formats,
            captions,
            chapters,
            sponsor_segments,
            comments_token: watch.comments_token,
            comment_count_text: watch.comment_count_text,
            related: items_to_videos(watch.related),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_video_extras(video_id: String) -> Result<VideoExtrasDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let settings = store::settings_snapshot();
        let want_dearrow = settings.dearrow_titles;
        let want_ryd = settings.ryd;
        let want_sb = settings.sponsorblock;
        let sb_server = settings.sponsorblock_server.clone();
        let active_cats = if want_sb {
            let cats: Vec<String> = settings
                .sb_actions
                .iter()
                .filter(|(_, act)| act.as_str() != "off")
                .map(|(cat, _)| cat.clone())
                .collect();
            if cats.is_empty() {
                vec![
                    "sponsor".to_string(),
                    "selfpromo".to_string(),
                    "intro".to_string(),
                    "outro".to_string(),
                ]
            } else {
                cats
            }
        } else {
            Vec::new()
        };

        let (title_override, likes, dislikes, sponsor_segments) = std::thread::scope(|s| {
            let dearrow_handle = if want_dearrow {
                Some(s.spawn(|| services::dearrow_branding(&video_id).and_then(|b| b.title)))
            } else {
                None
            };
            let ryd_handle = if want_ryd {
                Some(s.spawn(|| {
                    services::ryd_votes(&video_id).ok().map(|v| {
                        (
                            services::compact_count(v.likes),
                            services::compact_count(v.dislikes),
                        )
                    })
                }))
            } else {
                None
            };
            let sb_handle = if want_sb {
                Some(s.spawn(|| {
                    services::sponsor_segments(&video_id, &sb_server, &active_cats)
                        .unwrap_or_default()
                        .into_iter()
                        .map(map_segment)
                        .collect::<Vec<_>>()
                }))
            } else {
                None
            };

            let title_override = dearrow_handle.and_then(|h| h.join().ok().flatten());
            let (likes, dislikes) = match ryd_handle.and_then(|h| h.join().ok().flatten()) {
                Some((l, d)) => (Some(l), Some(d)),
                None => (None, None),
            };
            let sponsor_segments = sb_handle
                .and_then(|h| h.join().ok())
                .unwrap_or_default();
            (title_override, likes, dislikes, sponsor_segments)
        });

        Ok(VideoExtrasDto {
            title_override,
            likes,
            dislikes,
            sponsor_segments,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_comments(token: String) -> Result<CommentPageDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let page = innertube::comments(&token).map_err(|e| e.to_string())?;
        Ok(CommentPageDto {
            items: page
                .comments
                .into_iter()
                .map(|c| CommentDto {
                    id: c.id,
                    author: c.author,
                    text: c.text,
                    published: c.published,
                    likes: c.likes,
                    reply_count: c.reply_count,
                    is_creator: c.is_creator,
                    is_pinned: c.is_pinned,
                    hearted: c.hearted,
                })
                .collect(),
            continuation: page.continuation,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Clone, Debug, Serialize)]
pub struct SubscriptionsDto {
    pub items: Vec<Subscription>,
    pub effective_source: String,
    pub signed_in: bool,
    pub notice: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SubscriptionFeedDto {
    pub items: Vec<VideoItem>,
    pub effective_source: String,
    pub signed_in: bool,
    pub notice: Option<String>,
    pub continuation: Option<String>,
}

fn resolve_sub_source(requested: Option<&str>, signed_in: bool) -> (&'static str, Option<String>) {
    match requested.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some("local") => ("local", None),
        Some("account") => {
            if signed_in {
                ("account", None)
            } else {
                (
                    "local",
                    Some("当前未登录 Google / YouTube 账号，已自动切换为本地订阅。".to_string()),
                )
            }
        }
        _ => {
            if signed_in {
                ("account", None)
            } else {
                ("local", None)
            }
        }
    }
}

#[tauri::command]
pub async fn get_subscriptions(source: Option<String>) -> Result<SubscriptionsDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let signed_in = auth::signed_in();
        let (effective, notice) = resolve_sub_source(source.as_deref(), signed_in);
        if effective == "account" {
            let channels = auth::subscribed_channels().map_err(|e| e.to_string())?;
            let items = channels
                .into_iter()
                .map(|c| Subscription {
                    channel_id: c.id,
                    name: c.name,
                    avatar: c.avatar,
                })
                .collect();
            return Ok(SubscriptionsDto {
                items,
                effective_source: "account".to_string(),
                signed_in: true,
                notice,
            });
        }
        Ok(SubscriptionsDto {
            items: store::subscriptions(),
            effective_source: "local".to_string(),
            signed_in,
            notice,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

const ACCOUNT_FEED_PAGE_SIZE: usize = 60;

fn fetch_account_feed_via_rss() -> Result<(Vec<VideoItem>, String), String> {
    use std::sync::atomic::{AtomicUsize, Ordering};

    let channels = auth::subscribed_channels()
        .map_err(|e| format!("获取账号订阅频道列表失败：{e}"))?;
    let total = channels.len();
    if total == 0 {
        return Err("账号当前没有订阅任何频道，或未能获取订阅频道列表。".to_string());
    }

    let next = AtomicUsize::new(0);
    let ok_count = AtomicUsize::new(0);
    let workers = 10.min(total.max(1));

    let chunks: Vec<Vec<VideoItem>> = std::thread::scope(|scope| {
        let mut handles = Vec::with_capacity(workers);
        for _ in 0..workers {
            let channels_ref = &channels;
            let next_ref = &next;
            let ok_ref = &ok_count;
            handles.push(scope.spawn(move || {
                let mut local_items = Vec::new();
                loop {
                    let i = next_ref.fetch_add(1, Ordering::Relaxed);
                    let Some(ch) = channels_ref.get(i) else { break };
                    if let Ok((_, mut vids)) = services::channel_rss(&ch.id) {
                        ok_ref.fetch_add(1, Ordering::Relaxed);
                        for v in &mut vids {
                            if v.channel_name.is_empty() {
                                v.channel_name = ch.name.clone();
                            }
                            v.channel_id.get_or_insert_with(|| ch.id.clone());
                            if v.channel_avatar.is_none() {
                                v.channel_avatar = ch.avatar.clone();
                            }
                        }
                        local_items.extend(vids);
                    }
                }
                local_items
            }));
        }
        handles
            .into_iter()
            .filter_map(|h| h.join().ok())
            .collect()
    });

    let succeeded = ok_count.load(Ordering::Relaxed);
    if succeeded == 0 {
        return Err(format!(
            "未能从账号的 {total} 个订阅频道拉取到 RSS 内容，请检查网络后重试。"
        ));
    }

    let mut all_items: Vec<VideoItem> = chunks.into_iter().flatten().collect();
    feed::sort_feed(&mut all_items);
    let summary = format!(
        "已通过频道 RSS 聚合 {succeeded}/{total} 个订阅频道，共 {} 个视频。",
        all_items.len()
    );
    Ok((all_items, summary))
}

#[tauri::command]
pub async fn get_subscription_feed(
    state: tauri::State<'_, AppState>,
    force_refresh: bool,
    source: Option<String>,
) -> Result<SubscriptionFeedDto, String> {
    let signed_in = auth::signed_in();
    let (effective, notice) = resolve_sub_source(source.as_deref(), signed_in);

    if effective == "account" {
        if !force_refresh {
            if let Some((cached, shown, cached_notice)) = state.account_feed_cache.lock().clone() {
                if !cached.is_empty() {
                    let end = shown.max(ACCOUNT_FEED_PAGE_SIZE).min(cached.len());
                    let cont = (end < cached.len()).then(|| format!("offset:{end}"));
                    return Ok(SubscriptionFeedDto {
                        items: cached[..end].to_vec(),
                        effective_source: "account".to_string(),
                        signed_in: true,
                        notice: cached_notice.or(notice),
                        continuation: cont,
                    });
                }
            }
        }
        let (all_items, summary) = tauri::async_runtime::spawn_blocking(fetch_account_feed_via_rss)
            .await
            .map_err(|e| e.to_string())??;
        let end = all_items.len().min(ACCOUNT_FEED_PAGE_SIZE);
        let cont = (end < all_items.len()).then(|| format!("offset:{end}"));
        let slice = all_items[..end].to_vec();
        *state.account_feed_cache.lock() = Some((all_items, end, Some(summary.clone())));
        return Ok(SubscriptionFeedDto {
            items: slice,
            effective_source: "account".to_string(),
            signed_in: true,
            notice: Some(summary),
            continuation: cont,
        });
    }

    let items = tauri::async_runtime::spawn_blocking(move || {
        let subs = store::subscriptions();
        if subs.is_empty() {
            return Ok::<Vec<VideoItem>, String>(Vec::new());
        }
        if !force_refresh {
            let (cached, _) = feed::cached_feed(None);
            if !cached.is_empty() {
                return Ok(cached);
            }
        }
        let (fresh, _) = feed::refresh(None, |_, _| {});
        Ok(fresh)
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(SubscriptionFeedDto {
        items,
        effective_source: "local".to_string(),
        signed_in,
        notice,
        continuation: None,
    })
}

#[tauri::command]
pub async fn load_more_subscription_feed(
    state: tauri::State<'_, AppState>,
    continuation: String,
) -> Result<SubscriptionFeedDto, String> {
    if !auth::signed_in() {
        return Err("尚未登录账号，无法加载更多云端订阅视频。".to_string());
    }
    let token = continuation.trim();
    let offset = token
        .strip_prefix("offset:")
        .and_then(|s| s.parse::<usize>().ok())
        .ok_or_else(|| "无效的分页令牌，请点击“刷新动态”重试。".to_string())?;

    let mut cache = state.account_feed_cache.lock();
    let Some((all_items, shown, cached_notice)) = cache.as_mut() else {
        return Err("订阅缓存已清空，请点击“刷新动态”重新加载。".to_string());
    };
    if all_items.is_empty() {
        return Err("订阅缓存为空，请点击“刷新动态”重新加载。".to_string());
    }

    let total = all_items.len();
    let start = offset.min(total);
    let end = (start + ACCOUNT_FEED_PAGE_SIZE).min(total);
    *shown = end;
    let next_cont = (end < total).then(|| format!("offset:{end}"));

    Ok(SubscriptionFeedDto {
        items: all_items[..end].to_vec(),
        effective_source: "account".to_string(),
        signed_in: true,
        notice: cached_notice.clone(),
        continuation: next_cont,
    })
}

#[tauri::command]
pub fn subscribe(channel_id: String, name: String, avatar: Option<String>) -> bool {
    store::subscribe(&channel_id, &name, avatar.as_deref());
    true
}

#[tauri::command]
pub fn unsubscribe(channel_id: String) -> bool {
    store::unsubscribe(&channel_id);
    true
}

#[tauri::command]
pub fn get_history(query: Option<String>, limit: Option<usize>) -> Vec<HistoryEntryDto> {
    store::history_list(query.as_deref().unwrap_or(""), limit.unwrap_or(100))
        .into_iter()
        .map(|h| HistoryEntryDto {
            video: h.video,
            watched_at: h.watched_at,
            progress: h.progress,
            duration: h.duration,
        })
        .collect()
}

#[tauri::command]
pub fn save_progress(video_id: String, progress: f64, duration: f64) -> bool {
    store::history_progress(&video_id, progress, duration);
    true
}

#[derive(Clone, Debug, Serialize)]
pub struct ImportResultDto {
    pub format: String,
    pub subscriptions: usize,
    pub history: usize,
    pub playlists: usize,
    pub playlist_videos: usize,
    pub message: String,
}

fn detect_import_format(filename: &str, content: &str) -> &'static str {
    let trimmed = content.trim_start_matches('\u{feff}').trim_start();
    let lower_name = filename.to_ascii_lowercase();
    if trimmed.starts_with("<?xml")
        || trimmed.starts_with("<opml")
        || lower_name.ends_with(".opml")
        || lower_name.ends_with(".xml")
    {
        return "OPML";
    }
    if trimmed.starts_with('{') || trimmed.starts_with('[') {
        if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
            if v.get("streamtube").is_some() || v.get("ferrotube").is_some() {
                return "Stream Tube 备份 JSON";
            }
            if v.get("_id").is_none() && v.get("subscriptions").and_then(Value::as_array).is_some() {
                return "NewPipe JSON";
            }
            if v.is_array() {
                return "YouTube Takeout watch-history.json / FreeTube 列表";
            }
            return "FreeTube / JSON";
        }
        return "FreeTube .db (NDJSON)";
    }
    let header = trimmed.lines().next().unwrap_or_default().to_ascii_lowercase();
    if header.contains("channel") || lower_name.ends_with(".csv") {
        return "YouTube Takeout CSV";
    }
    "未知格式"
}

#[tauri::command]
pub async fn import_subscriptions_content(
    filename: String,
    content: String,
) -> Result<ImportResultDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let format = detect_import_format(&filename, &content).to_string();
        let ext = std::path::Path::new(&filename)
            .extension()
            .and_then(|e| e.to_str())
            .filter(|e| !e.is_empty() && e.len() <= 8 && e.bytes().all(|b| b.is_ascii_alphanumeric()))
            .unwrap_or("txt");
        let tmp_name = format!(
            "streamtube-import-{}-{}.{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0),
            ext
        );
        let tmp_path = std::env::temp_dir().join(tmp_name);
        std::fs::write(&tmp_path, content.as_bytes())
            .map_err(|e| format!("写入临时文件失败：{e}"))?;
        let res = import::import_file(&tmp_path);
        let _ = std::fs::remove_file(&tmp_path);
        let rep = res.map_err(|e| e.to_string())?;
        let message = format!(
            "已从 {format} 导入：订阅 {} 个、历史 {} 条、播放列表 {} 个（含 {} 个视频）",
            rep.subscriptions, rep.history, rep.playlists, rep.playlist_videos
        );
        Ok(ImportResultDto {
            format,
            subscriptions: rep.subscriptions,
            history: rep.history,
            playlists: rep.playlists,
            playlist_videos: rep.playlist_videos,
            message,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Clone, Debug, Serialize)]
pub struct AuthStatusDto {
    pub signed_in: bool,
    pub name: Option<String>,
    pub handle: Option<String>,
    pub avatar: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct AuthStartDto {
    pub verification_url: String,
    pub manual_url: String,
    pub user_code: String,
    pub device_code: String,
    pub interval: u64,
    pub expires_in: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct AuthPollDto {
    pub status: String,
    pub message: Option<String>,
    pub account: Option<AuthStatusDto>,
}

fn current_auth_status() -> AuthStatusDto {
    let signed_in = auth::signed_in();
    let acc = if signed_in { auth::account() } else { None };
    AuthStatusDto {
        signed_in,
        name: acc.as_ref().map(|a| a.name.clone()),
        handle: acc.as_ref().and_then(|a| a.handle.clone()),
        avatar: acc.as_ref().and_then(|a| a.avatar.clone()),
    }
}

#[tauri::command]
pub fn auth_status() -> AuthStatusDto {
    current_auth_status()
}

#[tauri::command]
pub async fn auth_start_login(state: tauri::State<'_, AppState>) -> Result<AuthStartDto, String> {
    let dc = tauri::async_runtime::spawn_blocking(auth::start_login)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    let dto = AuthStartDto {
        verification_url: dc.sign_in_url().to_string(),
        manual_url: auth::DeviceCode::manual_url().to_string(),
        user_code: dc.user_code.clone(),
        device_code: dc.device_code.clone(),
        interval: dc.interval.max(1),
        expires_in: dc.expires_in,
    };
    *state.pending_login.lock() = Some(dc);
    Ok(dto)
}

#[tauri::command]
pub async fn auth_poll_login(
    state: tauri::State<'_, AppState>,
    device_code: Option<String>,
) -> Result<AuthPollDto, String> {
    let dc_opt = {
        let guard = state.pending_login.lock();
        match (guard.as_ref(), device_code.as_deref()) {
            (Some(pending), Some(code)) if pending.device_code == code => Some(pending.clone()),
            (Some(pending), None) => Some(pending.clone()),
            _ => None,
        }
    };
    let Some(dc) = dc_opt else {
        return Ok(AuthPollDto {
            status: "expired".to_string(),
            message: Some("没有进行中的登录会话，请重新开始登录。".to_string()),
            account: None,
        });
    };

    let expected_code = dc.device_code.clone();
    let res = tauri::async_runtime::spawn_blocking(move || auth::poll_login(&dc))
        .await
        .map_err(|e| e.to_string())?;

    match res {
        Ok(auth::PollResult::Pending) => Ok(AuthPollDto {
            status: "pending".to_string(),
            message: None,
            account: None,
        }),
        Ok(auth::PollResult::SlowDown) => Ok(AuthPollDto {
            status: "slow_down".to_string(),
            message: Some("轮询过快，已自动放慢重试频率。".to_string()),
            account: None,
        }),
        Ok(auth::PollResult::Approved(grant)) => {
            let still_active = {
                let mut guard = state.pending_login.lock();
                if guard.as_ref().is_some_and(|p| p.device_code == expected_code) {
                    *guard = None;
                    true
                } else {
                    false
                }
            };
            if !still_active {
                return Ok(AuthPollDto {
                    status: "expired".to_string(),
                    message: Some("登录会话已取消或被新请求替换。".to_string()),
                    account: None,
                });
            }
            let acc = grant.activate();
            Ok(AuthPollDto {
                status: "signed_in".to_string(),
                message: Some(format!("已登录账号：{}", acc.name)),
                account: Some(AuthStatusDto {
                    signed_in: true,
                    name: Some(acc.name),
                    handle: acc.handle,
                    avatar: acc.avatar,
                }),
            })
        }
        Err(e) => {
            let msg = e.to_string();
            let is_expired = msg.to_ascii_lowercase().contains("expired");
            {
                let mut guard = state.pending_login.lock();
                if guard.as_ref().is_some_and(|p| p.device_code == expected_code) {
                    *guard = None;
                }
            }
            Ok(AuthPollDto {
                status: if is_expired { "expired".to_string() } else { "error".to_string() },
                message: Some(msg),
                account: None,
            })
        }
    }
}

#[tauri::command]
pub fn auth_logout(state: tauri::State<'_, AppState>) -> AuthStatusDto {
    *state.pending_login.lock() = None;
    *state.account_feed_cache.lock() = None;
    auth::sign_out();
    current_auth_status()
}

#[derive(Clone, Debug, Serialize)]
pub struct ChannelTabDto {
    pub title: String,
    pub kind: String,
    pub params: Option<String>,
    pub selected: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct ChannelInfoDto {
    pub id: String,
    pub name: String,
    pub avatar: Option<String>,
    pub handle: Option<String>,
    pub subscribers_text: Option<String>,
    pub video_count_text: Option<String>,
    pub description: Option<String>,
    pub banner: Option<String>,
    pub is_subscribed: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct ChannelResponseDto {
    pub info: Option<ChannelInfoDto>,
    pub tabs: Vec<ChannelTabDto>,
    pub items: Vec<VideoItem>,
    pub continuation: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct ShortsResponseDto {
    pub items: Vec<VideoItem>,
    pub continuation: Option<String>,
}

#[tauri::command]
pub async fn get_channel(
    channel_id: String,
    tab_params: Option<String>,
    continuation: Option<String>,
) -> Result<ChannelResponseDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(tok) = continuation.filter(|t| !t.is_empty()) {
            let page = innertube::browse_continue(&tok).map_err(|e| e.to_string())?;
            return Ok(ChannelResponseDto {
                info: None,
                tabs: Vec::new(),
                items: items_to_videos(page.items),
                continuation: page.continuation,
            });
        }
        let cid = channel_id.trim().to_string();
        if cid.is_empty() {
            return Err("频道 ID 不能为空。".to_string());
        }
        let tp = tab_params.filter(|t| !t.is_empty());
        let cp = innertube::channel(&cid, tp.as_deref()).map_err(|e| e.to_string())?;
        let is_subscribed = store::is_subscribed(&cp.info.id);
        let info = ChannelInfoDto {
            id: cp.info.id,
            name: cp.info.name,
            avatar: cp.info.avatar,
            handle: cp.info.handle,
            subscribers_text: cp.info.subscribers_text,
            video_count_text: cp.info.video_count_text,
            description: cp.info.description,
            banner: cp.banner,
            is_subscribed,
        };
        let tabs = cp
            .tabs
            .into_iter()
            .map(|t| ChannelTabDto {
                title: t.title,
                kind: t.kind,
                params: t.params,
                selected: t.selected,
            })
            .collect();
        Ok(ChannelResponseDto {
            info: Some(info),
            tabs,
            items: items_to_videos(cp.page.items),
            continuation: cp.page.continuation,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_shorts_feed(
    continuation: Option<String>,
    seed: Option<String>,
) -> Result<ShortsResponseDto, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let tok = continuation.filter(|t| !t.is_empty());
        let sd = seed.filter(|s| !s.is_empty());
        let (items, next_tok) =
            innertube::shorts_feed(tok.as_deref(), sd.as_deref()).map_err(|e| e.to_string())?;
        Ok(ShortsResponseDto {
            items,
            continuation: next_tok,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn get_download_tools_status() -> downloads::DownloadToolsStatusDto {
    downloads::tools_status()
}

#[tauri::command]
pub fn install_download_tool(tool: String) -> Result<downloads::DownloadToolsStatusDto, String> {
    downloads::install_tool(&tool).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn start_download(
    state: tauri::State<'_, AppState>,
    video_id: String,
    title: String,
    channel: String,
    format: String,
) -> Result<downloads::DownloadJobDto, String> {
    state
        .downloads
        .start(video_id, title, channel, format)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_downloads(state: tauri::State<'_, AppState>) -> Vec<downloads::DownloadJobDto> {
    state.downloads.list()
}

#[tauri::command]
pub fn cancel_download(state: tauri::State<'_, AppState>, id: u64) -> bool {
    state.downloads.cancel(id)
}

#[tauri::command]
pub fn remove_download(state: tauri::State<'_, AppState>, id: u64) -> bool {
    state.downloads.remove(id)
}

#[tauri::command]
pub fn open_download_folder(path: Option<String>) -> Result<bool, String> {
    downloads::open_folder(path.as_deref())
        .map(|_| true)
        .map_err(|e| e.to_string())
}
