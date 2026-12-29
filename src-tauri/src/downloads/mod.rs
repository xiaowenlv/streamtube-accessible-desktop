//! Minimal downloads module shim for StreamTube Accessible Desktop.
//! Keeps `transcript.rs` and `api/streams.rs` compatible without pulling in UI download managers.
use crate::api::types::VideoItem;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

pub mod transcript;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum JobStatus {
    Queued,
    Running,
    Done(String),
    Failed(String),
    Cancelled,
}

#[derive(Clone, Debug)]
pub struct Job {
    pub id: u64,
    pub video: VideoItem,
    pub format: String,
    pub status: JobStatus,
    pub progress: f32,
    pub detail: String,
    pub cancel: Arc<AtomicBool>,
}

pub const YTDLP_IOS: &str = "youtube:player_client=ios,android;formats=missing_pot";

/// Whether a failed yt-dlp run is worth retrying through the iOS client.
pub fn retry_with_ios(err: &str) -> bool {
    let e = err.to_lowercase();
    !e.contains("cancelled")
        && (e.contains("not available")
            || e.contains("unavailable")
            || e.contains("requested format")
            || e.contains("reloaded"))
}

pub fn sanitize(s: &str) -> String {
    s.chars()
        .map(|c| {
            if "\\/:*?\"<>|".contains(c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect::<String>()
        .trim()
        .chars()
        .take(150)
        .scan(0, |bytes, c| {
            *bytes += c.len_utf8();
            (*bytes <= 200).then_some(c)
        })
        .collect()
}
