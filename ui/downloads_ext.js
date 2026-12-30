(() => {
  "use strict";

  function invokeBackend(cmd, args) {
    const fn = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
    if (typeof fn !== "function") {
      return Promise.reject(new Error("Tauri API unavailable"));
    }
    return fn(cmd, args);
  }

  const watchState = {
    videoId: "",
    title: "",
    pollTimer: null,
    active: false,
  };

  const musicState = {
    videoId: "",
    title: "",
    pollTimer: null,
    active: false,
  };

  const batchState = {
    enabled: false,
    channelKey: "",
    busy: false,
    selected: new Map(), // videoId -> { id, title, channel }
  };

  function isHidden(el) {
    return !el || el.hidden;
  }

  function formatJobStatus(job, fallbackTitle) {
    const title = (job && job.title) || fallbackTitle || "";
    const pct = Math.max(0, Math.min(100, Math.round(Number(job && job.progress) || 0)));
    if (job.status === "queued") return `等待中：${title}`;
    if (job.status === "running") return `下载中（${pct}%）：${title}`;
    if (job.status === "done") return `已完成：${title}`;
    if (job.status === "failed") return `下载失败：${job.error || job.detail || "未知错误"}`;
    if (job.status === "cancelled") return `已取消：${title}`;
    return `${title}`;
  }

  function openDownloadsPage() {
    const navBtn = document.getElementById("nav-downloads");
    if (navBtn) navBtn.click();
    const refreshBtn = document.getElementById("refresh-downloads-btn");
    if (refreshBtn) refreshBtn.click();
    setTimeout(() => {
      const heading = document.getElementById("downloads-heading");
      if (heading) {
        if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
        heading.focus();
      }
    }, 60);
  }

  function stopPoll(target) {
    if (target.pollTimer) {
      clearTimeout(target.pollTimer);
      target.pollTimer = null;
    }
    target.active = false;
  }

  function setStatus(statusId, jumpBtnId, text, showJump) {
    const statusEl = document.getElementById(statusId);
    const jumpBtn = document.getElementById(jumpBtnId);
    if (statusEl && text !== null) {
      statusEl.hidden = false;
      statusEl.textContent = text;
    }
    if (jumpBtn) {
      jumpBtn.hidden = !showJump;
    }
  }

  function pickMatchingJob(list, targetId, targetTitle) {
    if (targetId) {
      const byId = list.filter((j) => j && j.video_id === targetId);
      if (byId.length > 0) return byId;
    }
    const cleanTitle = (targetTitle || "").trim();
    if (cleanTitle) {
      const byTitle = list.filter((j) => j && (j.title || "").trim() === cleanTitle);
      if (byTitle.length > 0) return byTitle;
    }
    return [];
  }

  function pollForVideo(target, viewId, statusId, jumpBtnId, titleElId) {
    stopPoll(target);
    target.active = true;
    const pollToken = Date.now() + Math.random();
    target.pollToken = pollToken;
    let emptyRetries = 0;

    const tick = async () => {
      if (!target.active || target.pollToken !== pollToken) return;
      const viewEl = document.getElementById(viewId);
      if (isHidden(viewEl)) {
        stopPoll(target);
        return;
      }
      const titleEl = document.getElementById(titleElId);
      const currentTitle = target.title || (titleEl ? titleEl.textContent.trim() : "");
      try {
        const jobs = await invokeBackend("list_downloads");
        if (!target.active || target.pollToken !== pollToken) return;
        const list = Array.isArray(jobs) ? jobs : [];
        const matching = pickMatchingJob(list, target.videoId, currentTitle);
        if (matching.length === 0) {
          emptyRetries++;
          if (emptyRetries <= 4) {
            target.pollTimer = setTimeout(tick, 1000);
          } else {
            stopPoll(target);
          }
          return;
        }
        emptyRetries = 0;
        const activeJob = matching.find((j) => j.status === "running" || j.status === "queued");
        const job = activeJob || matching[0];
        if (!target.videoId && job.video_id) target.videoId = job.video_id;
        setStatus(statusId, jumpBtnId, formatJobStatus(job, currentTitle), true);

        if (activeJob) {
          target.pollTimer = setTimeout(tick, 1500);
        } else {
          stopPoll(target);
        }
      } catch (_) {
        stopPoll(target);
      }
    };

    target.pollTimer = setTimeout(tick, 700);
  }

  function getChannelKey() {
    const heading = document.getElementById("channel-heading");
    const meta = document.getElementById("channel-meta");
    const h = heading ? heading.textContent.trim() : "";
    const m = meta ? meta.textContent.trim() : "";
    return h && h !== "频道主页" ? `${h}|${m}` : h;
  }

  function getChannelName() {
    const heading = document.getElementById("channel-heading");
    return heading ? heading.textContent.trim() : "";
  }

  function updateBatchStatus(customText) {
    const count = batchState.selected.size;
    const startBtn = document.getElementById("channel-batch-start");
    const statusEl = document.getElementById("channel-batch-status");
    if (startBtn) {
      startBtn.textContent = `开始下载（已选 ${count} 个）`;
      startBtn.disabled = batchState.busy || count === 0;
    }
    if (statusEl) {
      statusEl.textContent = customText !== undefined
        ? customText
        : (batchState.enabled ? `已选 ${count} 个视频。` : "");
    }
  }

  function decorateChannelList() {
    const ul = document.getElementById("channel-video-list");
    if (!ul) return;
    const channelName = getChannelName();
    const items = Array.from(ul.querySelectorAll("li.video-item"));
    items.forEach((li) => {
      const btn = li.querySelector("button[data-video-id]");
      const existingCb = li.querySelector("input.batch-select-checkbox");
      if (!batchState.enabled || !btn) {
        li.classList.remove("batch-mode");
        if (existingCb) existingCb.remove();
        return;
      }
      const videoId = btn.dataset.videoId || "";
      if (!videoId) return;
      const titleEl = btn.querySelector(".video-title");
      const title = (titleEl ? titleEl.textContent : btn.textContent || videoId).trim();

      li.classList.add("batch-mode");
      let cb = existingCb;
      if (!cb) {
        cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "batch-select-checkbox";
        cb.addEventListener("change", () => {
          if (cb.checked) {
            batchState.selected.set(videoId, { id: videoId, title, channel: channelName });
          } else {
            batchState.selected.delete(videoId);
          }
          updateBatchStatus();
        });
        li.insertBefore(cb, li.firstChild);
      }
      cb.setAttribute("aria-label", `选择下载：${title}`);
      cb.checked = batchState.selected.has(videoId);
    });
  }

  function syncBatchUI() {
    const toggleBtn = document.getElementById("channel-batch-toggle-btn");
    const bar = document.getElementById("channel-batch-bar");
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-pressed", String(batchState.enabled));
      toggleBtn.textContent = batchState.enabled ? "退出批量下载" : "批量下载";
    }
    if (bar) {
      bar.hidden = !batchState.enabled;
    }
    decorateChannelList();
    updateBatchStatus();
  }

  function resetBatchMode() {
    batchState.enabled = false;
    batchState.busy = false;
    batchState.selected.clear();
    syncBatchUI();
  }

  function selectAllCurrentChannel() {
    if (!batchState.enabled) {
      batchState.enabled = true;
    }
    const ul = document.getElementById("channel-video-list");
    if (!ul) return;
    const channelName = getChannelName();
    ul.querySelectorAll("li.video-item button[data-video-id]").forEach((btn) => {
      const videoId = btn.dataset.videoId || "";
      if (!videoId) return;
      const titleEl = btn.querySelector(".video-title");
      const title = (titleEl ? titleEl.textContent : btn.textContent || videoId).trim();
      batchState.selected.set(videoId, { id: videoId, title, channel: channelName });
    });
    syncBatchUI();
    updateBatchStatus(`已全选当前列表，共 ${batchState.selected.size} 个视频。`);
  }

  function clearBatchSelection() {
    batchState.selected.clear();
    decorateChannelList();
    updateBatchStatus("已取消全选，当前已选 0 个视频。");
  }

  async function startBatchDownload() {
    if (batchState.busy || batchState.selected.size === 0) return;
    const formatSel = document.getElementById("channel-batch-format");
    const format = (formatSel && formatSel.value) || "1080";
    const queue = Array.from(batchState.selected.values());
    batchState.busy = true;
    updateBatchStatus(`正在加入下载队列（0/${queue.length}）…`);

    let okCount = 0;
    let failCount = 0;
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      try {
        await invokeBackend("start_download", {
          videoId: item.id,
          title: item.title || item.id,
          channel: item.channel || getChannelName(),
          format,
        });
        okCount++;
      } catch (_) {
        failCount++;
      }
      updateBatchStatus(`正在加入下载队列（${i + 1}/${queue.length}）…`);
      await new Promise((r) => setTimeout(r, 0));
    }

    batchState.busy = false;
    const summary = failCount > 0
      ? `已将 ${okCount} 个视频加入下载队列，${failCount} 个失败。`
      : `已将 ${okCount} 个视频加入下载队列。`;
    updateBatchStatus(summary);
  }

  function handleVideoClickCapture(ev) {
    const btn = ev.target && ev.target.closest ? ev.target.closest("button[data-video-id]") : null;
    if (!btn) return;
    const videoId = btn.dataset.videoId || "";
    const titleEl = btn.querySelector(".video-title");
    const title = (titleEl ? titleEl.textContent : btn.textContent || "").trim();
    const inMusic = !!btn.closest("#music-view");
    if (inMusic) {
      if (musicState.videoId !== videoId) {
        stopPoll(musicState);
        musicState.videoId = videoId;
        musicState.title = title;
      }
    } else if (videoId) {
      if (watchState.videoId !== videoId) {
        stopPoll(watchState);
        watchState.videoId = videoId;
        watchState.title = title;
        const jumpBtn = document.getElementById("watch-open-downloads-btn");
        if (jumpBtn) jumpBtn.hidden = true;
      }
    }
  }

  function initDom() {
    // Capture video clicks without touching frozen Tauri globals
    document.addEventListener("click", handleVideoClickCapture, true);

    const watchDlBtn = document.getElementById("watch-download-btn");
    if (watchDlBtn) {
      watchDlBtn.addEventListener("click", () => {
        const watchTitle = document.getElementById("watch-title");
        if (!watchState.title && watchTitle) {
          watchState.title = watchTitle.textContent.trim();
        }
        setStatus("watch-download-status", "watch-open-downloads-btn", null, true);
        pollForVideo(watchState, "watch-view", "watch-download-status", "watch-open-downloads-btn", "watch-title");
      });
    }

    const musicDlBtn = document.getElementById("music-download-btn");
    if (musicDlBtn) {
      musicDlBtn.addEventListener("click", () => {
        const musicTitle = document.getElementById("music-now-playing");
        if (!musicState.title && musicTitle) {
          musicState.title = musicTitle.textContent.trim();
        }
        setStatus("music-download-status", "music-open-downloads-btn", null, true);
        pollForVideo(musicState, "music-view", "music-download-status", "music-open-downloads-btn", "music-now-playing");
      });
    }

    const watchJump = document.getElementById("watch-open-downloads-btn");
    if (watchJump) watchJump.addEventListener("click", openDownloadsPage);

    const musicJump = document.getElementById("music-open-downloads-btn");
    if (musicJump) musicJump.addEventListener("click", openDownloadsPage);

    const batchToggle = document.getElementById("channel-batch-toggle-btn");
    if (batchToggle) {
      batchToggle.addEventListener("click", () => {
        batchState.enabled = !batchState.enabled;
        if (!batchState.enabled) {
          batchState.selected.clear();
        }
        batchState.channelKey = getChannelKey();
        syncBatchUI();
      });
    }

    const selectAllBtn = document.getElementById("channel-batch-select-all");
    if (selectAllBtn) selectAllBtn.addEventListener("click", selectAllCurrentChannel);

    const clearBtn = document.getElementById("channel-batch-clear");
    if (clearBtn) clearBtn.addEventListener("click", clearBatchSelection);

    const startBtn = document.getElementById("channel-batch-start");
    if (startBtn) startBtn.addEventListener("click", startBatchDownload);

    const batchJumpBtn = document.getElementById("channel-batch-open-downloads");
    if (batchJumpBtn) batchJumpBtn.addEventListener("click", openDownloadsPage);

    const exitBtn = document.getElementById("channel-batch-exit");
    if (exitBtn) exitBtn.addEventListener("click", resetBatchMode);

    // Ensure initial DOM matches hidden state
    syncBatchUI();

    if (typeof MutationObserver === "function") {
      const channelList = document.getElementById("channel-video-list");
      if (channelList) {
        const listObserver = new MutationObserver(() => {
          if (batchState.enabled) {
            decorateChannelList();
          }
        });
        listObserver.observe(channelList, { childList: true });
      }

      const channelHeading = document.getElementById("channel-heading");
      if (channelHeading) {
        const chObserver = new MutationObserver(() => {
          const nextKey = getChannelKey();
          if (nextKey && nextKey !== "频道主页" && batchState.channelKey && nextKey !== batchState.channelKey) {
            resetBatchMode();
          }
          if (nextKey && nextKey !== "频道主页") {
            batchState.channelKey = nextKey;
          }
        });
        chObserver.observe(channelHeading, { childList: true, characterData: true, subtree: true });
      }

      const watchView = document.getElementById("watch-view");
      const musicView = document.getElementById("music-view");
      const viewObserver = new MutationObserver(() => {
        if (watchView && watchView.hidden) stopPoll(watchState);
        if (musicView && musicView.hidden) stopPoll(musicState);
      });
      if (watchView) viewObserver.observe(watchView, { attributes: true, attributeFilter: ["hidden"] });
      if (musicView) viewObserver.observe(musicView, { attributes: true, attributeFilter: ["hidden"] });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initDom);
  } else {
    initDom();
  }
})();
