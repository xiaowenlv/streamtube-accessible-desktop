(() => {
  "use strict";

  const tauriCore = window.__TAURI__ && window.__TAURI__.core;
  const origInvoke = tauriCore && typeof tauriCore.invoke === "function"
    ? tauriCore.invoke.bind(tauriCore)
    : null;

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
    channelId: "",
    busy: false,
    selected: new Map(), // videoId -> { id, title, channel }
  };

  let observer = null;
  let viewObserver = null;

  function isHidden(el) {
    return !el || el.hidden;
  }

  function invokeBackend(cmd, args) {
    if (!origInvoke) return Promise.reject(new Error("Tauri API unavailable"));
    return origInvoke(cmd, args);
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
    if (navBtn) {
      navBtn.click();
    }
    const refreshBtn = document.getElementById("refresh-downloads-btn");
    if (refreshBtn) {
      refreshBtn.click();
    }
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

  function pollForVideo(target, viewId, statusId, jumpBtnId) {
    stopPoll(target);
    if (!target.videoId) return;
    target.active = true;
    const polledId = target.videoId;

    const tick = async () => {
      if (!target.active || target.videoId !== polledId) return;
      const viewEl = document.getElementById(viewId);
      if (isHidden(viewEl)) {
        stopPoll(target);
        return;
      }
      try {
        const jobs = await invokeBackend("list_downloads");
        if (!target.active || target.videoId !== polledId) return;
        const list = Array.isArray(jobs) ? jobs : [];
        const matching = list.filter((j) => j && j.video_id === polledId);
        if (matching.length === 0) {
          stopPoll(target);
          return;
        }
        // list_downloads returns newest first
        const activeJob = matching.find((j) => j.status === "running" || j.status === "queued");
        const job = activeJob || matching[0];
        setStatus(statusId, jumpBtnId, formatJobStatus(job, target.title), true);

        if (activeJob) {
          target.pollTimer = setTimeout(tick, 1500);
        } else {
          stopPoll(target);
        }
      } catch (_) {
        stopPoll(target);
      }
    };

    target.pollTimer = setTimeout(tick, 600);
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

  function selectAllCurrentChannel() {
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
    decorateChannelList();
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

  // Wrap Tauri invoke before app.js captures it
  if (tauriCore && origInvoke) {
    tauriCore.invoke = function (cmd, args) {
      if (cmd === "get_video_info" && args && args.videoId) {
        const nextId = String(args.videoId);
        if (watchState.videoId !== nextId) {
          stopPoll(watchState);
          watchState.videoId = nextId;
          watchState.title = "";
          const statusEl = document.getElementById("watch-download-status");
          const jumpBtn = document.getElementById("watch-open-downloads-btn");
          if (statusEl) {
            statusEl.hidden = true;
            statusEl.textContent = "";
          }
          if (jumpBtn) jumpBtn.hidden = true;
        }
      } else if (cmd === "get_channel" && args && args.channelId) {
        const nextChannelId = String(args.channelId);
        if (!args.continuation && batchState.channelId && batchState.channelId !== nextChannelId) {
          resetBatchMode();
        }
        batchState.channelId = nextChannelId;
      }

      const promise = origInvoke(cmd, args);

      if (cmd === "start_download" && args && args.videoId) {
        promise.then(() => {
          const watchView = document.getElementById("watch-view");
          const musicView = document.getElementById("music-view");
          if (watchView && !watchView.hidden && args.videoId === watchState.videoId) {
            watchState.title = args.title || watchState.title || args.videoId;
            setStatus("watch-download-status", "watch-open-downloads-btn", null, true);
            pollForVideo(watchState, "watch-view", "watch-download-status", "watch-open-downloads-btn");
          } else if (musicView && !musicView.hidden) {
            musicState.videoId = String(args.videoId);
            musicState.title = args.title || musicState.videoId;
            setStatus("music-download-status", "music-open-downloads-btn", null, true);
            pollForVideo(musicState, "music-view", "music-download-status", "music-open-downloads-btn");
          }
        }).catch(() => {});
      } else if (cmd === "get_video_info" && args && args.videoId) {
        promise.then((info) => {
          if (info && info.id === watchState.videoId) {
            watchState.title = info.title || "";
          }
        }).catch(() => {});
      }

      return promise;
    };
  }

  function initDom() {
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

    const channelList = document.getElementById("channel-video-list");
    if (channelList && typeof MutationObserver === "function") {
      observer = new MutationObserver(() => {
        if (batchState.enabled) {
          decorateChannelList();
        }
      });
      observer.observe(channelList, { childList: true });
    }

    const watchView = document.getElementById("watch-view");
    const musicView = document.getElementById("music-view");
    if (typeof MutationObserver === "function") {
      viewObserver = new MutationObserver(() => {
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
