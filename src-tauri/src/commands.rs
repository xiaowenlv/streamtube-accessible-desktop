use crate::api::innertube::{self, SearchFilter};
use crate::api::services::{self, Segment};
use crate::api::streams;
use crate::api::types::{CaptionTrack, Item, VideoItem};
use crate::feed;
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
        let watch = innertube::watch_page(&video_id, None).map_err(|e| e.to_string())?;
        let stream_info = streams::get_streams(&video_id).map_err(|e| e.to_string())?;

        let mut title = if !watch.title.is_empty() {
            watch.title.clone()
        } else {
            stream_info.title.clone()
        };
        let original_title = if settings.dearrow_titles {
            services::dearrow_branding(&video_id)
                .and_then(|b| b.title)
                .map(|new_title| std::mem::replace(&mut title, new_title))
        } else {
            None
        };

        let dislikes_text = if settings.ryd {
            services::ryd_votes(&video_id)
                .ok()
                .map(|v| services::compact_count(v.dislikes))
        } else {
            None
        };

        let sponsor_segments = if settings.sponsorblock {
            let cats: Vec<String> = settings
                .sb_actions
                .iter()
                .filter(|(_, act)| act.as_str() != "off")
                .map(|(cat, _)| cat.clone())
                .collect();
            let active_cats = if cats.is_empty() {
                vec!["sponsor".to_string(), "selfpromo".to_string(), "intro".to_string(), "outro".to_string()]
            } else {
                cats
            };
            services::sponsor_segments(&video_id, &settings.sponsorblock_server, &active_cats)
                .unwrap_or_default()
                .into_iter()
                .map(map_segment)
                .collect()
        } else {
            Vec::new()
        };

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

#[tauri::command]
pub fn get_subscriptions() -> Vec<Subscription> {
    store::subscriptions()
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
