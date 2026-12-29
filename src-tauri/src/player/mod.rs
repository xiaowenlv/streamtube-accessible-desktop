//! Player support modules reused from Stream-Tube-Desktop without libmpv/GPUI.
pub mod aspect;
pub mod captions;
pub mod proxy;

/// No-op stub for `api::streams` (Shorts preload is not used in the accessible WebView2 player).
pub mod shorts_preload {
    pub fn remember_master(_video_id: &str, _master_url: &str, _text: &str) {}
}
