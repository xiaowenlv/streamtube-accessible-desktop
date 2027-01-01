(() => {
  "use strict";

  const invoke = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
  let currentContinuation = null;
  let currentCount = 0;
  let isLoadingMore = false;
  let syncSeq = 0;
  let pendingAppendMessage = null;
  let pendingFocusBtn = false;

  function announce(msg) {
    const el = document.getElementById("live-announcer");
    if (!el || !msg) return;
    el.textContent = "";
    setTimeout(() => {
      el.textContent = msg;
    }, 30);
  }

  function updateButton() {
    const btn = document.getElementById("subs-load-more-btn");
    if (!btn) return;
    const canLoad = !!currentContinuation;
    btn.hidden = !canLoad;
    btn.disabled = isLoadingMore;
    btn.textContent = isLoadingMore ? "正在加载…" : "加载更多订阅视频";
  }

  async function syncAccountContinuation() {
    if (!invoke || isLoadingMore) return;
    const statusEl = document.getElementById("subs-feed-status");
    const btn = document.getElementById("subs-load-more-btn");
    const txt = (statusEl && statusEl.textContent) || "";
    if (
      txt.includes("正在加载更多订阅视频") ||
      txt.includes("已追加加载") ||
      txt.includes("没有更多新的订阅视频")
    ) {
      return;
    }
    if (!txt.includes("账号云端订阅")) {
      if (txt.includes("本地订阅") || txt.includes("失败")) {
        currentContinuation = null;
        currentCount = 0;
        pendingAppendMessage = null;
        pendingFocusBtn = false;
        updateButton();
      }
      return;
    }
    const seq = ++syncSeq;
    try {
      const res = await invoke("get_subscription_feed", {
        forceRefresh: false,
        source: "account",
      });
      if (seq !== syncSeq) return;
      const items = (res && Array.isArray(res.items)) ? res.items : [];
      const effectiveSource = (res && res.effective_source) || "local";
      currentCount = items.length;
      currentContinuation = (effectiveSource === "account" && res && res.continuation)
        ? res.continuation
        : null;
      updateButton();
      if (pendingAppendMessage && statusEl) {
        const msg = pendingAppendMessage;
        pendingAppendMessage = null;
        statusEl.textContent = msg;
        announce(msg);
      }
      if (pendingFocusBtn) {
        pendingFocusBtn = false;
        if (btn && !btn.hidden) {
          btn.focus();
        }
      }
    } catch (_err) {
      if (seq !== syncSeq) return;
      currentContinuation = null;
      pendingFocusBtn = false;
      updateButton();
    }
  }

  async function handleLoadMore() {
    if (!invoke || isLoadingMore || !currentContinuation) return;
    const statusEl = document.getElementById("subs-feed-status");
    const prevCount = currentCount;
    const token = currentContinuation;

    isLoadingMore = true;
    pendingFocusBtn = false;
    updateButton();
    if (statusEl) statusEl.textContent = "正在加载更多订阅视频…";

    try {
      const res = await invoke("load_more_subscription_feed", {
        continuation: token,
      });
      const items = (res && Array.isArray(res.items)) ? res.items : [];
      const nextCont = (res && res.effective_source === "account" && res.continuation)
        ? res.continuation
        : null;
      const added = Math.max(0, items.length - prevCount);
      currentCount = items.length;
      currentContinuation = nextCont;

      pendingAppendMessage = added > 0
        ? `已追加加载 ${added} 个视频，当前已显示 ${items.length} 个。`
        : `没有更多新的订阅视频，当前已显示 ${items.length} 个。`;

      // Re-render natively via app.js's cached get_subscription_feed path
      const feedTab = document.getElementById("subs-tab-feed");
      if (feedTab) {
        isLoadingMore = false;
        pendingFocusBtn = !!nextCont;
        updateButton();
        feedTab.click();
      } else if (statusEl) {
        statusEl.textContent = pendingAppendMessage;
        announce(pendingAppendMessage);
        pendingAppendMessage = null;
      }
    } catch (err) {
      const msg = `加载更多订阅视频失败：${err}`;
      if (statusEl) statusEl.textContent = msg;
      announce(msg);
      pendingAppendMessage = null;
      pendingFocusBtn = false;
    } finally {
      isLoadingMore = false;
      updateButton();
    }
  }

  function init() {
    const statusEl = document.getElementById("subs-feed-status");
    const btn = document.getElementById("subs-load-more-btn");
    if (!statusEl || !btn) return;

    btn.addEventListener("click", handleLoadMore);

    const observer = new MutationObserver(() => {
      syncAccountContinuation();
    });
    observer.observe(statusEl, { childList: true, characterData: true, subtree: true });

    syncAccountContinuation();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
