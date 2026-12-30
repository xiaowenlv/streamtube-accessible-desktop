//! Download manager (yt-dlp + FFmpeg when available, native Rust fallback) and transcript export.
//! Ported from Stream-Tube-Desktop (`2468493`) with Tauri-managed state (no `gpui_kit`).
pub mod transcript;

use crate::api::streams::{self, hide_window};
use crate::api::types::{CaptionTrack, VideoItem};
use crate::store;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

pub const TRANSCRIPTS: &[(&str, &str)] = &[
    ("txt", "Transcript (.txt)"),
    ("srt", "Subtitles (.srt)"),
];

/// Download formats: (id, label, whether the menu starts a new group with it).
/// No silent/video-only preset.
pub const FORMATS: &[(&str, &str, bool)] = &[
    ("1080", "1080p (recommended)", false),
    ("mp4", "MP4 (H.264 + AAC, 1080p)", true),
    ("mp4-720", "MP4 (H.264 + AAC, 720p)", false),
    ("mp4-480", "MP4 (H.264 + AAC, 480p)", false),
    ("mp4-360", "MP4 (H.264 + AAC, 360p)", false),
    ("best", "Best available (up to 4K, large files)", true),
    ("720", "Up to 720p", false),
    ("480", "Up to 480p", false),
    ("audio", "Audio only", true),
];

/// yt-dlp extractor arguments for the iOS client, including the formats yt-dlp
/// would otherwise hold back for lack of a PO token.
/// (Exported for `crate::api::streams`.)
pub const YTDLP_IOS: &str = "youtube:player_client=ios,android;formats=missing_pot";

/// Whether a failed yt-dlp run is worth retrying through the iOS client.
/// (Exported for `crate::api::streams`.)
pub fn retry_with_ios(err: &str) -> bool {
    let e = err.to_lowercase();
    !e.contains("cancelled")
        && (e.contains("not available")
            || e.contains("unavailable")
            || e.contains("requested format")
            || e.contains("reloaded"))
}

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

#[derive(Clone, Debug, Serialize)]
pub struct DownloadJobDto {
    pub id: u64,
    pub video_id: String,
    pub title: String,
    pub channel: String,
    pub format: String,
    pub status: String,
    pub progress: f32,
    pub detail: String,
    pub path: Option<String>,
    pub error: Option<String>,
}

impl From<&Job> for DownloadJobDto {
    fn from(j: &Job) -> Self {
        let (status, path, error) = match &j.status {
            JobStatus::Queued => ("queued".to_string(), None, None),
            JobStatus::Running => ("running".to_string(), None, None),
            JobStatus::Done(p) => ("done".to_string(), Some(p.clone()), None),
            JobStatus::Failed(e) => ("failed".to_string(), None, Some(e.clone())),
            JobStatus::Cancelled => ("cancelled".to_string(), None, None),
        };
        Self {
            id: j.id,
            video_id: j.video.id.clone(),
            title: j.video.title.clone(),
            channel: j.video.channel_name.clone(),
            format: j.format.clone(),
            status,
            progress: (j.progress * 100.0).clamp(0.0, 100.0),
            detail: j.detail.clone(),
            path,
            error,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct ToolStatusDto {
    pub installed: bool,
    pub path: Option<String>,
    pub fetching: bool,
    pub progress: u32,
    pub unpacking: bool,
    pub size_hint: String,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct DownloadToolsStatusDto {
    pub ytdlp: ToolStatusDto,
    pub ffmpeg: ToolStatusDto,
    pub download_dir: String,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct SavedJob {
    video: VideoItem,
    format: String,
    path: Option<String>,
    error: Option<String>,
}

const HISTORY_KEY: &str = "download_history";

pub struct DownloadManager {
    jobs: Arc<Mutex<Vec<Job>>>,
    next_id: Mutex<u64>,
    loaded: AtomicBool,
}

impl Default for DownloadManager {
    fn default() -> Self {
        Self {
            jobs: Arc::new(Mutex::new(Vec::new())),
            next_id: Mutex::new(0),
            loaded: AtomicBool::new(false),
        }
    }
}

impl DownloadManager {
    pub fn ensure_loaded(&self) {
        if self.loaded.swap(true, Ordering::SeqCst) {
            return;
        }
        let Some(raw) = store::kv_get(HISTORY_KEY) else {
            return;
        };
        let Ok(saved) = serde_json::from_str::<Vec<SavedJob>>(&raw) else {
            return;
        };
        let mut next = self.next_id.lock();
        let mut jobs = self.jobs.lock();
        for s in saved {
            *next += 1;
            jobs.push(Job {
                id: *next,
                video: s.video,
                format: s.format,
                status: match (s.path, s.error) {
                    (Some(p), _) => JobStatus::Done(p),
                    (None, e) => JobStatus::Failed(e.unwrap_or_default()),
                },
                progress: 1.0,
                detail: String::new(),
                cancel: Arc::new(AtomicBool::new(false)),
            });
        }
    }

    fn save_history_locked(jobs: &[Job]) {
        let saved: Vec<SavedJob> = jobs
            .iter()
            .filter_map(|j| match &j.status {
                JobStatus::Done(p) => Some(SavedJob {
                    video: j.video.clone(),
                    format: j.format.clone(),
                    path: Some(p.clone()),
                    error: None,
                }),
                JobStatus::Failed(e) => Some(SavedJob {
                    video: j.video.clone(),
                    format: j.format.clone(),
                    path: None,
                    error: Some(e.clone()),
                }),
                _ => None,
            })
            .collect();
        if let Ok(s) = serde_json::to_string(&saved) {
            store::kv_set(HISTORY_KEY, &s);
        }
    }

    pub fn list(&self) -> Vec<DownloadJobDto> {
        self.ensure_loaded();
        let jobs = self.jobs.lock();
        jobs.iter().rev().map(DownloadJobDto::from).collect()
    }

    pub fn start(
        &self,
        video_id: String,
        title: String,
        channel: String,
        format: String,
    ) -> anyhow::Result<DownloadJobDto> {
        self.ensure_loaded();
        let id_trimmed = video_id.trim().to_string();
        if id_trimmed.is_empty() {
            anyhow::bail!("视频 ID 不能为空");
        }
        let fmt = normalize_format(&format)?;
        let video = VideoItem {
            id: id_trimmed,
            title: if title.trim().is_empty() {
                video_id
            } else {
                title.trim().to_string()
            },
            channel_name: channel.trim().to_string(),
            ..Default::default()
        };

        let job = {
            let mut next = self.next_id.lock();
            *next += 1;
            let j = Job {
                id: *next,
                video,
                format: fmt.to_string(),
                status: JobStatus::Queued,
                progress: 0.0,
                detail: "等待中…".to_string(),
                cancel: Arc::new(AtomicBool::new(false)),
            };
            self.jobs.lock().push(j.clone());
            j
        };

        let dto = DownloadJobDto::from(&job);
        let jid = job.id;
        let cancel = job.cancel.clone();
        let jobs_arc = self.jobs.clone();

        std::thread::spawn(move || {
            let update = |f: &dyn Fn(&mut Job)| {
                let mut jobs = jobs_arc.lock();
                if let Some(j) = jobs.iter_mut().find(|j| j.id == jid) {
                    f(j);
                }
            };

            // At most 3 concurrent downloads
            loop {
                if cancel.load(Ordering::SeqCst) {
                    update(&|j| {
                        j.status = JobStatus::Cancelled;
                        j.detail = "已取消".to_string();
                    });
                    return;
                }
                {
                    let mut jobs = jobs_arc.lock();
                    if jobs.iter().filter(|j| j.status == JobStatus::Running).count() < 3 {
                        if let Some(j) = jobs.iter_mut().find(|j| j.id == jid) {
                            j.status = JobStatus::Running;
                            j.detail = "正在准备…".to_string();
                        }
                        break;
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(400));
            }

            let res = run_job(&job, None, &cancel, &|p, detail| {
                update(&|j| {
                    j.progress = p;
                    j.detail = detail.to_string();
                });
            })
            .map(|path| resolve_output(&path, &job.video.id).unwrap_or(path));

            let mut jobs = jobs_arc.lock();
            if let Some(j) = jobs.iter_mut().find(|j| j.id == jid) {
                match res {
                    Ok(path) => {
                        j.status = JobStatus::Done(path);
                        j.progress = 1.0;
                        j.detail = "已完成".to_string();
                    }
                    Err(_) if cancel.load(Ordering::SeqCst) => {
                        j.status = JobStatus::Cancelled;
                        j.detail = "已取消".to_string();
                    }
                    Err(e) => {
                        let msg = e.to_string();
                        j.status = JobStatus::Failed(msg.clone());
                        j.detail = msg;
                    }
                }
            }
            Self::save_history_locked(&jobs);
        });

        Ok(dto)
    }

    pub fn cancel(&self, id: u64) -> bool {
        self.ensure_loaded();
        let jobs = self.jobs.lock();
        if let Some(j) = jobs.iter().find(|j| j.id == id) {
            j.cancel.store(true, Ordering::SeqCst);
            true
        } else {
            false
        }
    }

    pub fn remove(&self, id: u64) -> bool {
        self.ensure_loaded();
        let mut jobs = self.jobs.lock();
        let before = jobs.len();
        jobs.retain(|j| j.id != id || matches!(j.status, JobStatus::Running | JobStatus::Queued));
        let removed = jobs.len() != before;
        if removed {
            Self::save_history_locked(&jobs);
        }
        removed
    }
}

fn normalize_format(fmt: &str) -> anyhow::Result<&'static str> {
    match fmt.trim().to_ascii_lowercase().as_str() {
        "audio" => Ok("audio"),
        "1080" => Ok("1080"),
        "720" => Ok("720"),
        "480" => Ok("480"),
        "best" => Ok("best"),
        "mp4" => Ok("mp4"),
        "mp4-720" => Ok("mp4-720"),
        "mp4-480" => Ok("mp4-480"),
        "mp4-360" => Ok("mp4-360"),
        "txt" => Ok("txt"),
        "srt" => Ok("srt"),
        other => anyhow::bail!("不支持的下载格式：{other}"),
    }
}

pub fn effective_download_dir() -> PathBuf {
    let s = store::settings_snapshot();
    let raw = s.download_dir.trim();
    let legacy = dirs::download_dir().map(|d| d.join("Stream Tube"));
    if !raw.is_empty() && (s.download_dir_chosen || legacy.as_deref() != Some(Path::new(raw))) {
        return PathBuf::from(raw);
    }
    let dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("Downloads")))
        .unwrap_or_else(|| store::data_dir().join("downloads"));
    let _ = std::fs::create_dir_all(&dir);
    dir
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
        // Linux limits a name to 255 bytes; this leaves room for the id and yt-dlp's suffixes
        .scan(0, |bytes, c| {
            *bytes += c.len_utf8();
            (*bytes <= 200).then_some(c)
        })
        .collect()
}

/// The user's file name template filled in for a video, or None for the default name.
fn custom_name(video: &VideoItem, template: &str) -> Option<String> {
    if template.trim().is_empty() {
        return None;
    }
    let name = template
        .replace("{title}", &video.title)
        .replace("{channel}", &video.channel_name)
        .replace("{id}", &video.id);
    let name = sanitize(&name).trim_end_matches('.').trim().to_string();
    (!name.is_empty()).then_some(name)
}

/// yt-dlp's format selector for a download format.
fn ytdlp_format(format: &str) -> String {
    match format {
        "audio" => "bestaudio[ext=m4a]/bestaudio".to_string(),
        "single" => "b".to_string(),
        "mp4" => mp4_format(1080),
        f if f.starts_with("mp4-") => mp4_format(f[4..].parse().unwrap_or(1080)),
        "best" => "bv*+ba/b".to_string(),
        h => format!("bv*[height<={h}]+ba/b[height<={h}]/b"),
    }
}

/// The MP4 format selector capped at `height`.
fn mp4_format(height: u16) -> String {
    format!(
        "bv*[height<={height}][vcodec^=avc1][ext=mp4]+ba[acodec^=mp4a][ext=m4a]/b[height<={height}][ext=mp4]"
    )
}

fn run_job(
    job: &Job,
    track: Option<&CaptionTrack>,
    cancel: &AtomicBool,
    progress: &dyn Fn(f32, &str),
) -> anyhow::Result<String> {
    let s = store::settings_snapshot();
    let custom = custom_name(&job.video, &s.download_name);
    let ytdlp_name = custom.as_ref().map(|n| n.replace('%', "%%"));
    let dir = effective_download_dir();
    std::fs::create_dir_all(&dir)?;

    if TRANSCRIPTS.iter().any(|(format, _)| *format == job.format) {
        progress(0.1, "正在导出字幕 / 文稿…");
        return transcript::export(job, &dir, track, cancel);
    }

    let url = format!("https://www.youtube.com/watch?v={}", job.video.id);
    if let Some(bin) = streams::ytdlp_path() {
        let is_video_merge = job.format != "audio" && job.format != "single";
        if is_video_merge && ffmpeg_path().is_none() {
            progress(0.0, "未检测到 FFmpeg，回退到内置 360p MP4 下载…");
            return native_download(job, &dir, custom.as_deref(), cancel, progress);
        }
        let fmt = ytdlp_format(&job.format);
        let res = ytdlp_download(
            &bin,
            &dir,
            &url,
            &fmt,
            job,
            &s,
            ytdlp_name.as_deref(),
            None,
            cancel,
            progress,
        );
        return match res {
            Err(e)
                if (streams::needs_sign_in(&e.to_string()) || e.to_string().contains("bot check"))
                    && !cancel.load(Ordering::SeqCst) =>
            {
                match crate::api::web::write_cookies_file() {
                    Some(cookies) => {
                        progress(0.0, "正在重试…");
                        let res = ytdlp_download(
                            &bin,
                            &dir,
                            &url,
                            &fmt,
                            job,
                            &s,
                            ytdlp_name.as_deref(),
                            Some(&cookies),
                            cancel,
                            progress,
                        );
                        let _ = std::fs::remove_file(&cookies);
                        res
                    }
                    None => Err(e),
                }
            }
            other => other,
        };
    }

    // Native Rust fallback when yt-dlp is not installed (audio or progressive 360p MP4)
    if job.format != "audio" {
        progress(0.0, "未检测到 yt-dlp，使用内置 360p MP4 下载…");
    }
    native_download(job, &dir, custom.as_deref(), cancel, progress)
}

#[allow(clippy::too_many_arguments)]
fn ytdlp_download(
    bin: &str,
    dir: &Path,
    url: &str,
    fmt: &str,
    job: &Job,
    s: &store::Settings,
    ytdlp_name: Option<&str>,
    cookies: Option<&Path>,
    cancel: &AtomicBool,
    progress: &dyn Fn(f32, &str),
) -> anyhow::Result<String> {
    let merge_mp4 = job.format.starts_with("mp4");
    let res = match ytdlp_run(
        bin,
        dir,
        url,
        fmt,
        s,
        &[],
        merge_mp4,
        ytdlp_name,
        cookies,
        cancel,
        progress,
    ) {
        Err(e) if e.to_string().contains("403") && !cancel.load(Ordering::SeqCst) => {
            progress(0.0, "正在使用 HLS 格式重试…");
            let hls = format!("{}/{}", fmt.replace("bv*", "bv*[protocol^=m3u8]"), fmt);
            ytdlp_run(
                bin,
                dir,
                url,
                &hls,
                s,
                &[],
                merge_mp4,
                ytdlp_name,
                cookies,
                cancel,
                progress,
            )
        }
        other => other,
    };

    match res {
        Err(e) if retry_with_ios(&e.to_string()) && !cancel.load(Ordering::SeqCst) => {
            progress(0.0, "正在使用 iOS 客户端重试…");
            match ytdlp_run(
                bin,
                dir,
                url,
                fmt,
                s,
                &["--extractor-args", YTDLP_IOS],
                merge_mp4,
                ytdlp_name,
                cookies,
                cancel,
                progress,
            ) {
                Err(e2) if e2.to_string() == "cancelled" => Err(e2),
                Err(_) if !cancel.load(Ordering::SeqCst) => {
                    match streams::ios_hls_manifest(&job.video.id) {
                        Ok(manifest) => {
                            let fmt = if job.format == "single" {
                                "bv*+ba/b".to_string()
                            } else {
                                fmt.to_string()
                            };
                            let name = ytdlp_name.map(str::to_string).unwrap_or_else(|| {
                                format!(
                                    "{} [{}]",
                                    sanitize(&job.video.title)
                                        .trim_end_matches('.')
                                        .replace('%', "%%"),
                                    job.video.id
                                )
                            });
                            ytdlp_run(
                                bin,
                                dir,
                                &manifest,
                                &fmt,
                                s,
                                &[],
                                merge_mp4,
                                Some(&name),
                                cookies,
                                cancel,
                                progress,
                            )
                            .map_err(|e3| {
                                if e3.to_string() == "cancelled" {
                                    e3
                                } else {
                                    e
                                }
                            })
                        }
                        Err(_) => Err(e),
                    }
                }
                other => other,
            }
        }
        other => other,
    }
}

#[allow(clippy::too_many_arguments)]
fn ytdlp_run(
    bin: &str,
    dir: &Path,
    url: &str,
    fmt: &str,
    s: &store::Settings,
    extra: &[&str],
    merge_mp4: bool,
    name: Option<&str>,
    cookies: Option<&Path>,
    cancel: &AtomicBool,
    progress: &dyn Fn(f32, &str),
) -> anyhow::Result<String> {
    let mut cmd = Command::new(bin);
    cmd.args(extra);
    if merge_mp4 {
        cmd.args(["--merge-output-format", "mp4"]);
    }
    if let Some(c) = cookies {
        cmd.arg("--cookies").arg(c);
    }
    cmd.args(crate::api::jsc::ytdlp_runtime_args());
    cmd.env("PYTHONIOENCODING", "utf-8");
    if let Some(p) = crate::store::proxy_setting() {
        cmd.arg("--proxy").arg(p);
    }
    if let Some(ff) = ffmpeg_path().filter(|f| f != "ffmpeg") {
        cmd.arg("--ffmpeg-location").arg(ff);
    }
    if let Some(flag) = crate::api::http::ytdlp_family_arg() {
        cmd.arg(flag);
    }
    cmd.args([
        "--newline",
        "--no-warnings",
        "--no-playlist",
        "--progress",
        "--progress-delta",
        "0.4",
    ])
    .args([
        "--progress-template",
        "download:[dl] %(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s",
    ])
    .args(["-N", "8", "--http-chunk-size", "10M", "-f", fmt, "-o"])
    .arg(match name {
        Some(n) => dir.join(format!("{n}.%(ext)s")),
        None => dir.join("%(title).150B [%(id)s].%(ext)s"),
    })
    .args(["--print", "after_move:filepath"])
    .arg(url);

    let (stdout, out_end) = std::io::pipe()?;
    let (stderr, err_end) = std::io::pipe()?;
    cmd.stdin(Stdio::null()).stdout(out_end).stderr(err_end);
    if s.sponsorblock && ffmpeg_path().is_some() {
        cmd.args(["--sponsorblock-mark", "all"]);
    }
    hide_window(&mut cmd);
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut cmd, 0);

    let started = std::time::SystemTime::now();
    let mut child = cmd.spawn()?;
    drop(cmd);

    progress(0.0, "正在获取视频信息…");

    let (tx, lines) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    let err_reader = std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = Read::read_to_end(&mut BufReader::new(stderr), &mut b);
        String::from_utf8_lossy(&b).into_owned()
    });

    let mut final_path = String::new();
    let (mut phase, mut last_pct) = (0u32, 0.0f32);
    loop {
        if cancel.load(Ordering::SeqCst) {
            kill_tree(&mut child);
            remove_leftovers(dir, url, name, started);
            anyhow::bail!("cancelled");
        }
        let line = match lines.recv_timeout(std::time::Duration::from_millis(200)) {
            Ok(line) => line,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
        };
        if let Some(rest) = line.strip_prefix("[dl]") {
            let mut parts = rest.trim().split('|');
            let pct = parts
                .next()
                .and_then(|p| p.trim().trim_end_matches('%').parse::<f32>().ok())
                .unwrap_or(0.0);
            let speed = parts.next().unwrap_or("").trim();
            let eta = parts.next().unwrap_or("").trim();
            if pct + 20.0 < last_pct {
                phase += 1;
            }
            last_pct = pct;
            let overall = if phase == 0 {
                pct / 100.0 * 0.9
            } else {
                0.9 + pct / 100.0 * 0.1
            };
            let what = if phase == 0 { "" } else { "音频 " };
            let detail = if pct >= 100.0 {
                "正在收尾…".to_string()
            } else {
                format!("{what}{pct:.0}% · {speed} · 剩余 {eta}")
            };
            progress(overall.min(0.99), &detail);
        } else if !line.starts_with('[') && !line.trim().is_empty() {
            final_path = line.trim().to_string();
        }
    }

    let status = child.wait()?;
    let err = err_reader.join().unwrap_or_default();
    if !status.success() {
        let last = err
            .lines()
            .rev()
            .find(|l| l.contains("ERROR"))
            .or_else(|| err.lines().last())
            .unwrap_or("yt-dlp failed")
            .to_string();
        if last.contains("confirm you") && last.contains("bot") {
            anyhow::bail!("YouTube 触发了人机验证，请尝试配置代理或更新 yt-dlp。");
        }
        anyhow::bail!("{}", last.trim_start_matches("ERROR: ").trim());
    }
    Ok(if final_path.is_empty() {
        dir.to_string_lossy().into_owned()
    } else {
        final_path
    })
}

fn kill_tree(child: &mut std::process::Child) {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/T", "/F", "/PID"]).arg(child.id().to_string());
        hide_window(&mut cmd);
        let _ = cmd.output();
    }
    #[cfg(unix)]
    let _ = Command::new("kill")
        .args(["-KILL", "--"])
        .arg(format!("-{}", child.id()))
        .output();
    let _ = child.kill();
    let _ = child.wait();
}

fn is_leftover(file: &str, url: &str, name: Option<&str>) -> bool {
    let rest = match name {
        Some(n) => file.strip_prefix(n).and_then(|r| r.strip_prefix('.')),
        None => url
            .rsplit_once("v=")
            .and_then(|(_, id)| file.split_once(&format!("[{id}].")))
            .map(|(_, r)| r),
    };
    let Some(rest) = rest else { return false };
    let stream = rest
        .strip_prefix('f')
        .is_some_and(|r| r.starts_with(|c: char| c.is_ascii_digit()) && r.contains('.'));
    stream
        || rest.ends_with(".part")
        || rest.ends_with(".ytdl")
        || rest.contains(".part-Frag")
        || rest.starts_with("temp.")
}

fn remove_leftovers(dir: &Path, url: &str, name: Option<&str>, since: std::time::SystemTime) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let ours = e
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| t >= since);
        if ours && is_leftover(&e.file_name().to_string_lossy(), url, name) {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// Without yt-dlp: progressive (muxed) 360p MP4 stream or audio-only stream.
fn native_download(
    job: &Job,
    dir: &Path,
    name: Option<&str>,
    cancel: &AtomicBool,
    progress: &dyn Fn(f32, &str),
) -> anyhow::Result<String> {
    let info = streams::get_streams(&job.video.id)?;
    let (fmt, ext) = if job.format == "audio" {
        let a = info
            .audio
            .iter()
            .find(|a| a.mime.contains("mp4"))
            .or_else(|| info.audio.first())
            .ok_or_else(|| anyhow::anyhow!("未找到可用音频流"))?;
        (a.clone(), if a.mime.contains("mp4") { "m4a" } else { "webm" })
    } else {
        let m = info
            .muxed
            .iter()
            .max_by_key(|m| m.height)
            .ok_or_else(|| anyhow::anyhow!("未找到可合并的直链视频流，请安装 yt-dlp 和 FFmpeg"))?;
        (m.clone(), "mp4")
    };
    let stem = name
        .map(str::to_string)
        .unwrap_or_else(|| format!("{} [{}]", sanitize(&info.title), job.video.id));
    let path = dir.join(format!("{stem}.{ext}"));
    let part = dir.join(format!("{stem}.{ext}.part"));
    let mut f = std::fs::File::create(&part)?;
    let res = crate::api::http::download_to(&fmt.url, &mut f, |done, total| {
        let p = total.map(|t| done as f32 / t as f32).unwrap_or(0.0);
        progress(p, &format!("{:.1} MB", done as f64 / 1e6));
        !cancel.load(Ordering::SeqCst)
    });
    drop(f);
    if let Err(e) = res
        .map_err(anyhow::Error::from)
        .and_then(|_| Ok(std::fs::rename(&part, &path)?))
    {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    Ok(path.to_string_lossy().into_owned())
}

pub fn resolve_output(path: &str, video_id: &str) -> Option<String> {
    let p = Path::new(path);
    if p.is_file() {
        return Some(path.to_string());
    }
    if matches!(p.extension().and_then(|e| e.to_str()), Some("txt" | "srt")) {
        return None;
    }
    let dir = if p.is_dir() {
        p.to_path_buf()
    } else {
        p.parent()?.to_path_buf()
    };
    let tag = format!("[{video_id}]");
    std::fs::read_dir(&dir)
        .ok()?
        .filter_map(Result::ok)
        .filter(|e| {
            let n = e.file_name().to_string_lossy().into_owned();
            n.contains(&tag)
                && !n.ends_with(".txt")
                && !n.ends_with(".srt")
                && !n.ends_with(".part")
                && !n.ends_with(".ytdl")
                && !n.ends_with(".tmp")
        })
        .filter_map(|e| Some((e.metadata().ok()?.len(), e.path())))
        .max_by_key(|(len, _)| *len)
        .map(|(_, p)| p.to_string_lossy().into_owned())
}

pub fn open_folder(path: Option<&str>) -> anyhow::Result<()> {
    let target = match path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => {
            let p = PathBuf::from(raw);
            if p.exists() {
                p
            } else {
                effective_download_dir()
            }
        }
        None => effective_download_dir(),
    };
    if target.is_dir() {
        let _ = std::fs::create_dir_all(&target);
    } else if !target.exists() {
        std::fs::create_dir_all(&target)?;
    }

    #[cfg(windows)]
    {
        let mut cmd = Command::new("explorer");
        if target.is_file() {
            cmd.arg(format!("/select,{}", target.to_string_lossy()));
        } else {
            cmd.arg(&target);
        }
        cmd.spawn()?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("open");
        if target.is_file() {
            cmd.arg("-R").arg(&target);
        } else {
            cmd.arg(&target);
        }
        cmd.spawn()?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = if target.is_file() {
            target.parent().unwrap_or(&target)
        } else {
            target.as_path()
        };
        Command::new("xdg-open").arg(dir).spawn()?;
        Ok(())
    }
}

// ── Tool installation (yt-dlp & FFmpeg) ──

const FFMPEG_ASSET: (&str, &str, &str) = (
    "yt-dlp/FFmpeg-Builds",
    "tags/latest",
    if cfg!(windows) {
        "ffmpeg-master-latest-win64-gpl-shared.zip"
    } else {
        "ffmpeg-master-latest-linux64-gpl.tar.xz"
    },
);

const YTDLP_ASSET: (&str, &str, &str) = (
    "yt-dlp/yt-dlp",
    "latest",
    if cfg!(windows) {
        "yt-dlp.exe"
    } else {
        "yt-dlp_linux"
    },
);

pub const FFMPEG_SIZE: &str = if cfg!(windows) { "91 MB" } else { "158 MB" };
pub const YTDLP_SIZE: &str = if cfg!(windows) { "24 MB" } else { "41 MB" };

const IDLE: u32 = u32::MAX;
const UNPACKING: u32 = 1000;

static FFMPEG_FETCHING: AtomicBool = AtomicBool::new(false);
static FFMPEG_PCT: AtomicU32 = AtomicU32::new(IDLE);
static FFMPEG_ERROR: Mutex<Option<String>> = Mutex::new(None);

static YTDLP_FETCHING: AtomicBool = AtomicBool::new(false);
static YTDLP_PCT: AtomicU32 = AtomicU32::new(IDLE);
static YTDLP_ERROR: Mutex<Option<String>> = Mutex::new(None);

fn file_sha256(path: &Path) -> anyhow::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

fn download_github_asset_progress(
    (repo, release, name): (&str, &str, &str),
    dest: &Path,
    pct: Option<&AtomicU32>,
) -> anyhow::Result<()> {
    let rel = crate::api::http::get_json(&format!(
        "https://api.github.com/repos/{repo}/releases/{release}"
    ))?;
    let asset = rel
        .get("assets")
        .and_then(|a| a.as_array())
        .and_then(|a| {
            a.iter()
                .find(|x| x.get("name").and_then(|n| n.as_str()) == Some(name))
        })
        .ok_or_else(|| anyhow::anyhow!("{name} is not in the latest release"))?;
    let url = asset
        .get("browser_download_url")
        .and_then(|u| u.as_str())
        .filter(|u| u.starts_with(&format!("https://github.com/{repo}/releases/download/")));
    let sha = asset
        .get("digest")
        .and_then(|d| d.as_str())
        .and_then(|d| d.strip_prefix("sha256:"))
        .map(str::to_ascii_lowercase);
    let (Some(url), Some(sha)) = (url, sha) else {
        anyhow::bail!("GitHub gave no checksum for {name}");
    };
    {
        let mut f = std::fs::File::create(dest)?;
        let size = asset.get("size").and_then(|s| s.as_u64());
        crate::api::http::download_to(url, &mut f, |done, total| {
            if let (Some(p), Some(t)) = (pct, total.or(size).filter(|t| *t > 0)) {
                p.store(((done * 100) / t).min(100) as u32, Ordering::SeqCst);
            }
            true
        })?;
    }
    if file_sha256(dest)? != sha {
        let _ = std::fs::remove_file(dest);
        anyhow::bail!("下载的 {name} 校验和不一致");
    }
    Ok(())
}

fn ffmpeg_dir() -> PathBuf {
    store::data_dir().join("ffmpeg")
}

pub fn ffmpeg_path() -> Option<String> {
    let exe = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    let mut cands = vec![ffmpeg_dir().join(exe)];
    if let Some(d) = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(|p| p.to_path_buf()))
    {
        cands.push(d.join(exe));
        cands.push(d.join("ffmpeg").join(exe));
    }
    if let Some(p) = cands.into_iter().find(|p| p.is_file()) {
        return Some(p.to_string_lossy().into_owned());
    }
    static ON_PATH: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    let on_path = *ON_PATH.get_or_init(|| {
        let mut c = Command::new("ffmpeg");
        c.arg("-version")
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        hide_window(&mut c);
        c.status().map(|s| s.success()).unwrap_or(false)
    });
    on_path.then(|| "ffmpeg".to_string())
}

pub fn tools_status() -> DownloadToolsStatusDto {
    let ytdlp_p = streams::ytdlp_path();
    let ffmpeg_p = ffmpeg_path();
    let ytdlp_raw = YTDLP_PCT.load(Ordering::SeqCst);
    let ffmpeg_raw = FFMPEG_PCT.load(Ordering::SeqCst);
    DownloadToolsStatusDto {
        ytdlp: ToolStatusDto {
            installed: ytdlp_p.is_some(),
            path: ytdlp_p,
            fetching: YTDLP_FETCHING.load(Ordering::SeqCst),
            progress: if ytdlp_raw == IDLE {
                0
            } else if ytdlp_raw == UNPACKING {
                100
            } else {
                ytdlp_raw.min(100)
            },
            unpacking: ytdlp_raw == UNPACKING,
            size_hint: YTDLP_SIZE.to_string(),
            error: YTDLP_ERROR.lock().clone(),
        },
        ffmpeg: ToolStatusDto {
            installed: ffmpeg_p.is_some(),
            path: ffmpeg_p,
            fetching: FFMPEG_FETCHING.load(Ordering::SeqCst),
            progress: if ffmpeg_raw == IDLE {
                0
            } else if ffmpeg_raw == UNPACKING {
                100
            } else {
                ffmpeg_raw.min(100)
            },
            unpacking: ffmpeg_raw == UNPACKING,
            size_hint: FFMPEG_SIZE.to_string(),
            error: FFMPEG_ERROR.lock().clone(),
        },
        download_dir: effective_download_dir().to_string_lossy().into_owned(),
    }
}

pub fn install_tool(tool: &str) -> anyhow::Result<DownloadToolsStatusDto> {
    match tool.trim().to_ascii_lowercase().as_str() {
        "ytdlp" | "yt-dlp" => {
            if YTDLP_FETCHING.swap(true, Ordering::SeqCst) {
                return Ok(tools_status());
            }
            *YTDLP_ERROR.lock() = None;
            YTDLP_PCT.store(0, Ordering::SeqCst);
            std::thread::spawn(|| {
                let res = (|| -> anyhow::Result<()> {
                    let name = if cfg!(windows) {
                        "yt-dlp.exe"
                    } else {
                        "yt-dlp"
                    };
                    let dest = store::data_dir().join(name);
                    let tmp = store::data_dir().join(format!("{name}.part"));
                    download_github_asset_progress(YTDLP_ASSET, &tmp, Some(&YTDLP_PCT))?;
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755))?;
                    }
                    let _ = std::fs::remove_file(&dest);
                    std::fs::rename(&tmp, &dest)?;
                    streams::reset_ytdlp_cache();
                    if streams::ytdlp_path().is_none() {
                        anyhow::bail!("下载的 yt-dlp 无法正常运行");
                    }
                    Ok(())
                })();
                if let Err(e) = res {
                    *YTDLP_ERROR.lock() = Some(e.to_string());
                }
                YTDLP_FETCHING.store(false, Ordering::SeqCst);
                YTDLP_PCT.store(IDLE, Ordering::SeqCst);
            });
            Ok(tools_status())
        }
        "ffmpeg" => {
            if FFMPEG_FETCHING.swap(true, Ordering::SeqCst) {
                return Ok(tools_status());
            }
            *FFMPEG_ERROR.lock() = None;
            FFMPEG_PCT.store(0, Ordering::SeqCst);
            std::thread::spawn(|| {
                let res = (|| -> anyhow::Result<()> {
                    let dir = ffmpeg_dir();
                    let tmp = store::data_dir().join("ffmpeg-download");
                    let _ = std::fs::remove_dir_all(&tmp);
                    std::fs::create_dir_all(&tmp)?;
                    let archive = tmp.join(FFMPEG_ASSET.2);
                    download_github_asset_progress(FFMPEG_ASSET, &archive, Some(&FFMPEG_PCT))?;
                    FFMPEG_PCT.store(UNPACKING, Ordering::SeqCst);
                    let mut c = Command::new("tar");
                    c.arg(if cfg!(windows) { "-xf" } else { "-xJf" })
                        .arg(&archive)
                        .arg("-C")
                        .arg(&tmp);
                    hide_window(&mut c);
                    if !c.status()?.success() {
                        anyhow::bail!("无法解压 FFmpeg 压缩包");
                    }
                    let exe = if cfg!(windows) {
                        "ffmpeg.exe"
                    } else {
                        "ffmpeg"
                    };
                    let bin = std::fs::read_dir(&tmp)?
                        .filter_map(Result::ok)
                        .map(|e| e.path().join("bin"))
                        .find(|p| p.join(exe).is_file())
                        .ok_or_else(|| anyhow::anyhow!("压缩包中未找到 {exe}"))?;
                    let _ = std::fs::remove_dir_all(&dir);
                    std::fs::create_dir_all(&dir)?;
                    for e in std::fs::read_dir(&bin)?.filter_map(Result::ok) {
                        if e.file_name().to_string_lossy().starts_with("ffplay") {
                            continue;
                        }
                        let to = dir.join(e.file_name());
                        std::fs::copy(e.path(), &to)?;
                        #[cfg(unix)]
                        {
                            use std::os::unix::fs::PermissionsExt;
                            std::fs::set_permissions(&to, std::fs::Permissions::from_mode(0o755))?;
                        }
                    }
                    let _ = std::fs::remove_dir_all(&tmp);
                    Ok(())
                })();
                if let Err(e) = res {
                    *FFMPEG_ERROR.lock() = Some(e.to_string());
                }
                FFMPEG_FETCHING.store(false, Ordering::SeqCst);
                FFMPEG_PCT.store(IDLE, Ordering::SeqCst);
            });
            Ok(tools_status())
        }
        other => anyhow::bail!("未知工具：{other}（仅支持 ytdlp 或 ffmpeg）"),
    }
}
