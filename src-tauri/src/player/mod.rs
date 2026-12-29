//! Player support modules reused from Stream-Tube-Desktop without libmpv/GPUI.
pub mod aspect;
pub mod captions;
pub mod proxy;

/// No-op stub for `api::streams` and `player::proxy` (Shorts preload is not used in the accessible WebView2 player).
pub mod shorts_preload {
    use std::sync::Arc;

    #[derive(Clone)]
    pub(super) struct Media {
        pub bytes: Arc<[u8]>,
        pub total: u64,
        pub mime: String,
    }

    impl Media {
        pub(super) fn record_served(&self, _bytes: u64) {}
    }

    pub(crate) fn remember_master(_video_id: &str, _master_url: &str, _text: &str) {}

    pub(super) fn cached(_url: &str) -> Option<Media> {
        None
    }

    pub(super) fn response(_url: &str) -> Option<Media> {
        None
    }
}
