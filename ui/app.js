(() => {
  "use strict";

  const invoke = window.__TAURI__?.core?.invoke;
  const announcer = document.getElementById("live-announcer");
  const views = {
    home: document.getElementById("list-view"),
    channel: document.getElementById("channel-view"),
    shorts: document.getElementById("shorts-view"),
    music: document.getElementById("music-view"),
    subscriptions: document.getElementById("subs-view"),
    history: document.getElementById("history-view"),
    downloads: document.getElementById("downloads-view"),
    watch: document.getElementById("watch-view"),
    settings: document.getElementById("settings-view"),
  };

  let state = {
    currentView: "home",
    previousView: "home",
    channelReturnView: "home",
    settings: {
      app_language: "zh-CN",
      audio_only: false,
      captions_enabled: false,
      sponsorblock: true,
      dearrow_titles: true,
      ryd: true,
      resume_playback: true,
      seek_step: 10,
      default_quality: 720,
      proxy: "",
    },
    messages: {},
    searchQuery: "",
    searchContinuation: null,
    currentVideo: null,
    mediaEl: null,
    hlsInstance: null,
    shouldAutoplay: false,
    videoPlaybackRate: 1.0,
    musicPlaybackRate: 1.0,
    subsTab: "feed",
    subsSource: null,
    authSignedIn: false,
    downloadsPollTimer: null,
    downloadsHasActive: false,
    toolsBusy: false,
    commentsContinuation: null,
    skippedUuids: new Set(),
    progressTimer: null,
    authPollTimer: null,
    authDeviceCode: null,
    authPollInterval: 5,
    lastOpened: {},
    channel: {
      id: "",
      info: null,
      tabs: [],
      activeTabParams: null,
      continuation: null,
      loaded: false,
    },
    shorts: {
      items: [],
      index: -1,
      continuation: null,
      autoAdvance: true,
      currentInfo: null,
      mediaEl: null,
      hlsInstance: null,
      loaded: false,
      loadToken: 0,
    },
    music: {
      query: "",
      items: [],
      index: -1,
      continuation: null,
      currentInfo: null,
      mediaEl: null,
      hlsInstance: null,
      loaded: false,
      loadToken: 0,
    },
  };

  const VIDEO_PLAYBACK_RATE_KEY = "streamtube_video_playback_rate";
  const MUSIC_PLAYBACK_RATE_KEY = "streamtube_music_playback_rate";

  function clampPlaybackRate(rate) {
    return Number.isFinite(rate) && rate >= 0.25 && rate <= 4.0 ? rate : 1.0;
  }

  function loadSavedPlaybackRate(mode = "video") {
    const key = mode === "music" ? MUSIC_PLAYBACK_RATE_KEY : VIDEO_PLAYBACK_RATE_KEY;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) {
        const parsed = parseFloat(raw);
        if (Number.isFinite(parsed) && parsed >= 0.25 && parsed <= 4.0) {
          return parsed;
        }
      }
    } catch (_) {}
    return 1.0;
  }

  function savePlaybackRate(rate, mode = "video") {
    const valid = clampPlaybackRate(rate);
    const key = mode === "music" ? MUSIC_PLAYBACK_RATE_KEY : VIDEO_PLAYBACK_RATE_KEY;
    if (mode === "music") state.musicPlaybackRate = valid;
    else state.videoPlaybackRate = valid;
    try {
      window.localStorage.setItem(key, String(valid));
    } catch (_) {}
    return valid;
  }

  function syncSpeedSelect(selectId, rate) {
    const select = document.getElementById(selectId);
    if (!select) return;
    const rateStr = String(rate);
    const match = Array.from(select.options).find((opt) => parseFloat(opt.value) === rate);
    if (match) {
      select.value = match.value;
    } else {
      const opt = document.createElement("option");
      opt.value = rateStr;
      opt.textContent = `${rateStr} 倍速`;
      select.appendChild(opt);
      select.value = rateStr;
    }
  }

  function syncSpeedControl(mode = null) {
    if (!mode || mode === "video") {
      syncSpeedSelect("speed-select", state.videoPlaybackRate);
    }
    if (!mode || mode === "music") {
      syncSpeedSelect("music-speed-select", state.musicPlaybackRate);
    }
  }

  function applyPlaybackRate(el, mode = "video") {
    if (!el) return;
    const rate = mode === "music" ? state.musicPlaybackRate : state.videoPlaybackRate;
    try {
      el.playbackRate = clampPlaybackRate(rate);
    } catch (_) {}
  }

  const ZH_CN_OVERRIDES = {
    "Shorts": "短视频",
    "Music": "音乐",
    "YouTube history": "YouTube 历史",
    "Non-music section": "非音乐部分",
    "Hide Shorts": "隐藏短视频",
  };

  function t(key, fallback) {
    const lang = (state.settings && state.settings.app_language) || "zh-CN";
    if (lang.toLowerCase().startsWith("zh-cn") && Object.prototype.hasOwnProperty.call(ZH_CN_OVERRIDES, key)) {
      return ZH_CN_OVERRIDES[key];
    }
    const val = state.messages && state.messages[key];
    if (typeof val === "string" && val.length > 0) return val;
    return fallback !== undefined ? fallback : key;
  }

  function applyTranslations() {
    const lang = state.settings.app_language || "zh-CN";
    document.documentElement.lang = lang;
    const isZh = lang.toLowerCase().startsWith("zh");

    const setText = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };

    setText("nav-home", t("Home", isZh ? "首页" : "Home"));
    setText("nav-shorts", t("Shorts", isZh ? "短视频" : "Shorts"));
    setText("nav-music", t("Music", isZh ? "音乐" : "Music"));
    setText("nav-subs", t("Subscriptions", isZh ? "订阅" : "Subscriptions"));
    setText("nav-history", t("History", isZh ? "历史" : "History"));
    setText("nav-downloads", t("Downloads", isZh ? "下载" : "Downloads"));
    setText("nav-settings", t("Settings", isZh ? "设置" : "Settings"));
    setText("refresh-btn", t("Refresh", isZh ? "刷新" : "Refresh"));
    setText("search-btn", isZh ? "搜索" : "Search");
    setText("back-btn", isZh ? "返回列表（Esc）" : `${t("Back", "Back")} (Esc)`);
    setText("channel-back-btn", isZh ? "返回上一页（Esc）" : `${t("Back", "Back")} (Esc)`);
    setText("subs-heading", isZh ? "订阅" : t("Subscriptions", "Subscriptions"));
    setText("history-heading", isZh ? "观看历史" : t("History", "History"));
    setText("shorts-heading", t("Shorts", isZh ? "短视频" : "Shorts"));
    setText("music-heading", isZh ? "音乐模式（仅音频）" : "Music (audio only)");
    setText("settings-heading", t("Settings", isZh ? "设置" : "Settings"));
    setText("comments-heading", t("Comments", isZh ? "评论" : "Comments"));
    setText("chapters-heading", t("Chapters", isZh ? "章节" : "Chapters"));
    setText("save-settings-btn", isZh ? "保存设置" : t("Save", "Save"));
    setText("import-heading", isZh ? "导入订阅文件（仅保存到本地订阅，不会覆盖云端订阅）" : "Import subscriptions (local only; does not overwrite cloud)");
    setText("import-sub-btn", isZh ? "导入所选文件" : "Import selected file");
    setText("auth-heading", isZh ? "账号登录" : "Account sign-in");
    setText("auth-start-btn", isZh ? "登录 Google / YouTube 账号" : "Sign in to Google / YouTube");
    setText("auth-logout-btn", t("Sign out", isZh ? "退出登录" : "Sign out"));
    setText("auth-cancel-btn", t("Cancel", isZh ? "取消登录" : "Cancel"));
    setText("auth-copy-url-btn", isZh ? "复制链接" : "Copy link");
    setText("auth-copy-code-btn", isZh ? "复制授权码" : "Copy code");

    const searchInput = document.getElementById("search-input");
    if (searchInput) {
      searchInput.placeholder = isZh
        ? "搜索视频或粘贴 YouTube 链接（快捷键 /）"
        : "Search videos or paste a YouTube link (/)";
    }
    const langSel = document.getElementById("set-lang");
    if (langSel) langSel.value = isZh ? "zh-CN" : "en";
  }

  async function copyText(text, label) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        announce(`已复制${label}`);
        return;
      }
    } catch (_) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      announce(`已复制${label}`);
    } catch (err) {
      announce(`复制${label}失败：${err}`);
    }
  }

  function announce(msg) {
    if (!announcer) return;
    announcer.textContent = "";
    setTimeout(() => {
      announcer.textContent = msg;
    }, 30);
  }

  function setStatusBox(id, msg) {
    const box = document.getElementById(id);
    if (!box) return;
    box.textContent = msg;
    box.hidden = !msg;
  }

  function setMediaStatus(msg) {
    setStatusBox("media-status", msg);
  }

  function formatTime(secs) {
    if (!Number.isFinite(secs) || secs < 0) return "0:00";
    const s = Math.floor(secs);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  function formatSpokenTime(secs) {
    if (!Number.isFinite(secs) || secs < 0) return "0 秒";
    const s = Math.floor(secs);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const parts = [];
    if (h > 0) parts.push(`${h} 小时`);
    if (m > 0) parts.push(`${m} 分`);
    parts.push(`${r} 秒`);
    return parts.join(" ");
  }

  function getViewSection(viewName) {
    if (viewName === "search") return views.home;
    if (viewName === "subs") return views.subscriptions;
    return views[viewName] || null;
  }

  function getViewHeading(viewName) {
    const idMap = {
      home: "list-heading",
      search: "list-heading",
      subscriptions: "subs-heading",
      subs: "subs-heading",
      history: "history-heading",
      channel: "channel-heading",
      shorts: "shorts-heading",
      music: "music-heading",
      settings: "settings-heading",
      watch: "watch-title",
    };
    const id = idMap[viewName];
    return id ? document.getElementById(id) : null;
  }

  function getListContainerForView(viewName) {
    const idMap = {
      home: "video-list",
      search: "video-list",
      subscriptions: state.subsTab === "manage" ? "subs-list" : "subs-feed-container",
      subs: state.subsTab === "manage" ? "subs-list" : "subs-feed-container",
      history: "history-list",
      channel: "channel-video-list",
      shorts: "shorts-list",
      music: "music-list",
    };
    const id = idMap[viewName];
    return id ? document.getElementById(id) : null;
  }

  function recordLastOpened(viewName, videoId, index) {
    if (!viewName || viewName === "watch") return;
    state.lastOpened[viewName] = {
      videoId: videoId || "",
      index: Number.isInteger(index) ? index : -1,
      scrollY: window.scrollY || window.pageYOffset || 0,
    };
  }

  function restoreLastOpenedFocus(viewName) {
    const saved = state.lastOpened[viewName];
    const targetScrollY = saved && Number.isFinite(saved.scrollY) ? saved.scrollY : 0;
    window.scrollTo(0, targetScrollY);

    const applyFocus = () => {
      const container = getListContainerForView(viewName) || getViewSection(viewName);
      let target = null;
      if (container && saved && saved.videoId) {
        const buttons = Array.from(container.querySelectorAll("button[data-video-id]"));
        target = buttons.find((b) => b.dataset.videoId === saved.videoId) || null;
        if (!target && Number.isInteger(saved.index) && saved.index >= 0 && saved.index < buttons.length) {
          target = buttons[saved.index];
        }
      }
      if (!target) {
        target = getViewHeading(viewName);
        if (target && !target.hasAttribute("tabindex")) {
          target.setAttribute("tabindex", "-1");
        }
      }
      if (target) {
        try {
          target.scrollIntoView({ block: "center" });
        } catch (_) {}
        try {
          target.focus({ preventScroll: true });
        } catch (_) {
          try { target.focus(); } catch (_) {}
        }
      }
    };

    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(applyFocus);
    } else {
      setTimeout(applyFocus, 0);
    }
  }

  function destroyHlsInstance(instance) {
    if (instance) {
      try {
        instance.destroy();
      } catch (_) {}
    }
    return null;
  }

  function destroyHls() {
    state.hlsInstance = destroyHlsInstance(state.hlsInstance);
  }

  function destroyShortsMedia() {
    state.shorts.loadToken += 1;
    state.shorts.hlsInstance = destroyHlsInstance(state.shorts.hlsInstance);
    if (state.shorts.mediaEl) {
      try {
        state.shorts.mediaEl.pause();
        state.shorts.mediaEl.removeAttribute("src");
        state.shorts.mediaEl.load();
      } catch (_) {}
      state.shorts.mediaEl = null;
    }
    const container = document.getElementById("shorts-media-container");
    if (container) container.innerHTML = "";
  }

  function destroyMusicMedia() {
    state.music.loadToken += 1;
    state.music.hlsInstance = destroyHlsInstance(state.music.hlsInstance);
    if (state.music.mediaEl) {
      try {
        state.music.mediaEl.pause();
        state.music.mediaEl.removeAttribute("src");
        state.music.mediaEl.load();
      } catch (_) {}
      state.music.mediaEl = null;
    }
    const container = document.getElementById("music-media-container");
    if (container) container.innerHTML = "";
  }

  function pauseWatchMedia() {
    if (state.mediaEl) {
      try {
        state.mediaEl.pause();
      } catch (_) {}
    }
  }

  function returnFromWatch() {
    pauseWatchMedia();
    const targetView = state.previousView || "home";
    setView(targetView);
    restoreLastOpenedFocus(targetView);
  }

  function returnFromChannel() {
    const targetView = state.channelReturnView || "home";
    setView(targetView);
    restoreLastOpenedFocus(targetView);
  }

  function setView(name) {
    const prev = state.currentView;
    if (prev !== name && prev === "shorts") {
      destroyShortsMedia();
    }
    if (prev !== name && prev === "music" && (name === "watch" || name === "shorts")) {
      destroyMusicMedia();
    }
    if (prev !== name && prev === "watch") {
      saveCurrentProgress();
      pauseWatchMedia();
    }
    if (prev !== "watch" && name === "watch") {
      state.previousView = prev;
    } else if (prev !== "watch" && prev !== name) {
      state.previousView = prev;
    }
    state.currentView = name;
    for (const [key, el] of Object.entries(views)) {
      if (el) el.hidden = key !== name;
    }
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      const active = btn.dataset.view === name;
      btn.classList.toggle("active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    if (name === "downloads") {
      refreshDownloadsView();
      scheduleDownloadsPoll(true);
    } else if (!state.downloadsHasActive && !state.toolsBusy) {
      stopDownloadsPoll();
    }
  }

  async function callBackend(cmd, args = {}) {
    if (!invoke) throw new Error("Tauri runtime unavailable");
    return invoke(cmd, args);
  }

  function renderVideoList(ul, videos, emptyMsg, options = {}) {
    const startIndex = Number.isInteger(options.startIndex) ? options.startIndex : 0;
    const sourceView = options.sourceView || null;
    const onSelect = typeof options.onSelect === "function" ? options.onSelect : null;
    const hideChannelLink = !!options.hideChannelLink;
    if (!options.append) ul.innerHTML = "";
    if (!videos || videos.length === 0) {
      if (!options.append) {
        const li = document.createElement("li");
        li.className = "status-text";
        li.textContent = emptyMsg || "暂无视频。";
        ul.appendChild(li);
      }
      return;
    }
    videos.forEach((v, idx) => {
      const itemIndex = startIndex + idx;
      const li = document.createElement("li");
      li.className = "video-item";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "video-open";
      btn.dataset.videoId = v.id;
      btn.dataset.videoIndex = String(itemIndex);
      const title = document.createElement("span");
      title.className = "video-title";
      title.textContent = v.title || v.id;
      const meta = document.createElement("span");
      meta.className = "video-meta";
      const channelName = v.channel_name || v.channel || "";
      const parts = [];
      if (channelName) parts.push(channelName);
      if (v.duration_secs > 0) parts.push(formatTime(v.duration_secs));
      if (v.is_live) parts.push("直播");
      if (v.views_text) parts.push(v.views_text);
      if (v.published_text) parts.push(v.published_text);
      meta.textContent = parts.join(" · ");
      btn.append(title, meta);
      btn.addEventListener("click", () => {
        const viewKey = sourceView || (state.currentView !== "watch" ? state.currentView : state.previousView);
        recordLastOpened(viewKey, v.id, itemIndex);
        if (onSelect) {
          onSelect(v, itemIndex);
        } else {
          openVideo(v.id);
        }
      });
      li.appendChild(btn);

      if (!hideChannelLink && v.channel_id && channelName) {
        const row = document.createElement("div");
        row.className = "video-item-row";
        const chBtn = document.createElement("button");
        chBtn.type = "button";
        chBtn.className = "channel-link-btn";
        chBtn.textContent = `频道：${channelName}`;
        chBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          openChannel(v.channel_id, channelName);
        });
        row.appendChild(chBtn);
        li.appendChild(row);
      }

      ul.appendChild(li);
    });
  }

  async function loadHome() {
    setView("home");
    const heading = document.getElementById("list-heading");
    const status = document.getElementById("list-status");
    const ul = document.getElementById("video-list");
    const loadMore = document.getElementById("load-more-btn");
    heading.textContent = "首页推荐 / 订阅动态";
    status.textContent = "正在加载视频列表…";
    loadMore.hidden = true;
    state.searchQuery = "";
    state.searchContinuation = null;
    try {
      const videos = await callBackend("get_home_or_feed");
      renderVideoList(ul, videos, "暂无可显示的视频。", { sourceView: "home" });
      status.textContent = `已加载 ${videos.length} 个视频。`;
      announce(status.textContent);
    } catch (err) {
      status.textContent = `加载失败：${err}`;
      announce(status.textContent);
    }
  }

  async function doSearch(query, append = false) {
    const q = (query || "").trim();
    if (!q && !append) return;
    setView("home");
    const heading = document.getElementById("list-heading");
    const status = document.getElementById("list-status");
    const ul = document.getElementById("video-list");
    const loadMore = document.getElementById("load-more-btn");

    const urlMatch = q.match(/(?:v=|youtu\.be\/|shorts\/)([A-Za-z0-9_-]{11})/);
    if (!append && urlMatch) {
      openVideo(urlMatch[1]);
      return;
    }

    heading.textContent = `搜索结果：${q}`;
    status.textContent = append ? "正在加载更多搜索结果…" : "正在搜索…";
    try {
      const res = await callBackend("search_videos", {
        query: q,
        continuation: append ? state.searchContinuation : null,
      });
      state.searchQuery = q;
      state.searchContinuation = res.continuation || null;
      if (!append) {
        renderVideoList(ul, res.items, "没有找到相关视频。", { sourceView: "home" });
      } else {
        const existingCount = ul.querySelectorAll("button[data-video-id]").length;
        renderVideoList(ul, res.items, "", { append: true, startIndex: existingCount, sourceView: "home" });
      }
      loadMore.hidden = !state.searchContinuation;
      status.textContent = append
        ? `已追加 ${res.items.length} 个结果。`
        : `找到 ${res.items.length} 个结果。`;
      announce(status.textContent);
    } catch (err) {
      status.textContent = `搜索失败：${err}`;
      announce(status.textContent);
    }
  }

  function mapChannelTabLabel(tab) {
    const kind = (tab.kind || "").toLowerCase();
    const isZh = (state.settings.app_language || "zh-CN").toLowerCase().startsWith("zh");
    if (!isZh) return tab.title || kind || "Tab";
    const map = {
      featured: "首页",
      videos: "视频",
      shorts: "短视频",
      streams: "直播",
      live: "直播",
      playlists: "播放列表",
      releases: "发行",
      podcasts: "播客",
      community: "动态",
    };
    return map[kind] || tab.title || kind || "分页";
  }

  function renderChannelTabs() {
    const bar = document.getElementById("channel-tabs");
    if (!bar) return;
    bar.innerHTML = "";
    (state.channel.tabs || []).forEach((tab) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "tab");
      const isSelected = state.channel.activeTabParams
        ? tab.params === state.channel.activeTabParams
        : !!tab.selected;
      btn.setAttribute("aria-selected", String(isSelected));
      btn.textContent = mapChannelTabLabel(tab);
      btn.addEventListener("click", () => {
        loadChannelData(state.channel.id, tab.params || null, false);
      });
      bar.appendChild(btn);
    });
  }

  function syncChannelSubButton() {
    const btn = document.getElementById("channel-sub-btn");
    if (!btn || !state.channel.info) return;
    const isSub = !!state.channel.info.is_subscribed;
    btn.setAttribute("aria-pressed", String(isSub));
    btn.textContent = isSub ? "已订阅" : "订阅频道";
  }

  async function loadChannelData(channelId, tabParams = null, append = false) {
    const heading = document.getElementById("channel-heading");
    const metaEl = document.getElementById("channel-meta");
    const descEl = document.getElementById("channel-description");
    const statusEl = document.getElementById("channel-status");
    const ul = document.getElementById("channel-video-list");
    const loadMore = document.getElementById("channel-load-more-btn");

    statusEl.textContent = append ? "正在加载更多频道视频…" : "正在加载频道…";
    loadMore.hidden = true;
    if (!append) {
      ul.innerHTML = "";
    }

    try {
      const res = await callBackend("get_channel", {
        channelId,
        tabParams: append ? null : tabParams,
        continuation: append ? state.channel.continuation : null,
      });

      if (!append) {
        state.channel.id = channelId;
        state.channel.info = res.info || state.channel.info;
        state.channel.tabs = res.tabs || [];
        state.channel.activeTabParams = tabParams;
        state.channel.loaded = true;

        if (state.channel.info) {
          heading.textContent = state.channel.info.name || channelId;
          const parts = [];
          if (state.channel.info.handle) parts.push(state.channel.info.handle);
          if (state.channel.info.subscribers_text) parts.push(state.channel.info.subscribers_text);
          if (state.channel.info.video_count_text) parts.push(state.channel.info.video_count_text);
          metaEl.textContent = parts.join(" · ");
          if (state.channel.info.description) {
            descEl.textContent = state.channel.info.description;
            descEl.hidden = false;
          } else {
            descEl.textContent = "";
            descEl.hidden = true;
          }
          syncChannelSubButton();
        }
        renderChannelTabs();
        renderVideoList(ul, res.items || [], "该分页暂无视频。", {
          sourceView: "channel",
          hideChannelLink: true,
        });
      } else {
        const existingCount = ul.querySelectorAll("button[data-video-id]").length;
        renderVideoList(ul, res.items || [], "", {
          append: true,
          startIndex: existingCount,
          sourceView: "channel",
          hideChannelLink: true,
        });
      }

      state.channel.continuation = res.continuation || null;
      loadMore.hidden = !state.channel.continuation;
      statusEl.textContent = append
        ? `已追加 ${(res.items || []).length} 个视频。`
        : `已加载 ${(res.items || []).length} 个视频。`;
      announce(statusEl.textContent);
    } catch (err) {
      statusEl.textContent = `加载频道失败：${err}`;
      announce(statusEl.textContent);
    }
  }

  async function openChannel(channelId, fallbackName = "") {
    if (!channelId) {
      announce("未找到频道 ID。");
      return;
    }
    if (state.currentView !== "channel" && state.currentView !== "watch") {
      state.channelReturnView = state.currentView;
    } else if (state.currentView === "watch") {
      state.channelReturnView = state.previousView || "home";
    }
    setView("channel");
    const heading = document.getElementById("channel-heading");
    heading.textContent = fallbackName || "正在加载频道…";
    document.getElementById("channel-meta").textContent = "";
    document.getElementById("channel-description").hidden = true;
    document.getElementById("channel-tabs").innerHTML = "";
    await loadChannelData(channelId, null, false);
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => heading.focus?.());
    }
  }

  function classifyFeedDay(video, nowSec, startTodaySec, startYesterdaySec, startWeekSec, startMonthSec) {
    const ts = Number(video && video.published_ts);
    if (Number.isFinite(ts) && ts > 0) {
      if (ts >= startTodaySec) return "今天";
      if (ts >= startYesterdaySec) return "昨天";
      if (ts >= startWeekSec) return "本周";
      if (ts >= startMonthSec) return "本月";
      return "更早";
    }
    const text = String((video && video.published_text) || "").toLowerCase();
    if (!text) return "更早";
    if (
      text.includes("秒") || text.includes("分钟") || text.includes("小时") ||
      text.includes("刚刚") || text.includes("今天") ||
      text.includes("sec") || text.includes("min") || text.includes("hour") ||
      text.includes("today") || text.includes("just now")
    ) {
      return "今天";
    }
    if (text.includes("昨天") || text.includes("yesterday")) return "昨天";
    const dayMatch = text.match(/(\d+)\s*(?:天|day)/);
    if (dayMatch) {
      const days = parseInt(dayMatch[1], 10);
      if (days <= 1) return "昨天";
      if (days < 7) return "本周";
      if (days < 30) return "本月";
      return "更早";
    }
    if (text.includes("周") || text.includes("week")) return "本月";
    return "更早";
  }

  function renderSubscriptionFeedGroups(container, videos) {
    container.innerHTML = "";
    if (!videos || videos.length === 0) {
      const p = document.createElement("p");
      p.className = "status-text";
      p.textContent = "暂无订阅动态。请先订阅频道或点击“刷新动态”。";
      container.appendChild(p);
      return;
    }

    const sorted = videos.slice().sort((a, b) => {
      const ta = Number.isFinite(Number(a && a.published_ts)) ? Number(a.published_ts) : 0;
      const tb = Number.isFinite(Number(b && b.published_ts)) ? Number(b.published_ts) : 0;
      return tb - ta;
    });

    const now = new Date();
    const nowSec = Math.floor(now.getTime() / 1000);
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startTodaySec = Math.floor(todayStart.getTime() / 1000);
    const startYesterdaySec = startTodaySec - 86400;
    const startWeekSec = startTodaySec - 6 * 86400;
    const startMonthSec = startTodaySec - 29 * 86400;

    const order = ["今天", "昨天", "本周", "本月", "更早"];
    const groups = new Map(order.map((label) => [label, []]));
    for (const v of sorted) {
      const label = classifyFeedDay(v, nowSec, startTodaySec, startYesterdaySec, startWeekSec, startMonthSec);
      groups.get(label).push(v);
    }

    let runningIndex = 0;
    for (const label of order) {
      const groupItems = groups.get(label);
      if (!groupItems || groupItems.length === 0) continue;
      const sec = document.createElement("section");
      sec.setAttribute("aria-label", label);
      const h3 = document.createElement("h3");
      h3.className = "feed-group-heading";
      h3.textContent = label;
      const ul = document.createElement("ul");
      ul.className = "video-list";
      ul.setAttribute("aria-label", `${label}的订阅视频`);
      renderVideoList(ul, groupItems, "", {
        sourceView: "subscriptions",
        startIndex: runningIndex,
      });
      runningIndex += groupItems.length;
      sec.append(h3, ul);
      container.appendChild(sec);
    }
  }

  function syncSubsSourceControls(signedIn, effectiveSource, notice) {
    state.authSignedIn = !!signedIn;
    const select = document.getElementById("subs-source-select");
    const note = document.getElementById("subs-source-note");
    if (select) {
      const accountOpt = Array.from(select.options).find((o) => o.value === "account");
      if (accountOpt) {
        accountOpt.disabled = !signedIn;
        accountOpt.textContent = signedIn ? "账号云端订阅" : "账号云端订阅（未登录）";
      }
      const chosen = effectiveSource || state.subsSource || (signedIn ? "account" : "local");
      select.value = chosen === "account" && signedIn ? "account" : "local";
    }
    if (note) {
      if (notice) {
        note.textContent = notice;
      } else if ((effectiveSource || state.subsSource || (signedIn ? "account" : "local")) === "account" && signedIn) {
        note.textContent = "当前来源：账号云端订阅（不会覆盖本地导入的订阅）。";
      } else if (!signedIn) {
        note.textContent = "未登录账号，当前默认使用本地订阅。";
      } else {
        note.textContent = "当前来源：本地订阅（不会覆盖账号云端订阅）。";
      }
    }
  }

  async function loadSubscriptionFeed(forceRefresh = false) {
    const statusEl = document.getElementById("subs-feed-status");
    const container = document.getElementById("subs-feed-container");
    const refreshBtn = document.getElementById("subs-feed-refresh-btn");
    if (!statusEl || !container) return;
    if (refreshBtn) refreshBtn.disabled = true;
    statusEl.textContent = forceRefresh ? "正在刷新订阅动态…" : "正在加载订阅动态…";
    try {
      const requestedSource = state.subsSource || null;
      const res = await callBackend("get_subscription_feed", {
        forceRefresh: !!forceRefresh,
        source: requestedSource,
      });
      const videos = Array.isArray(res) ? res : (res && res.items) || [];
      const effectiveSource = (res && res.effective_source) || (state.authSignedIn ? "account" : "local");
      const signedIn = res && typeof res.signed_in === "boolean" ? res.signed_in : state.authSignedIn;
      const notice = (res && res.notice) || null;
      syncSubsSourceControls(signedIn, effectiveSource, notice);
      renderSubscriptionFeedGroups(container, videos);
      const count = videos.length;
      const srcLabel = effectiveSource === "account" ? "账号云端订阅" : "本地订阅";
      statusEl.textContent = count > 0
        ? `已从${srcLabel}加载 ${count} 条订阅动态。`
        : `${srcLabel}暂无动态。`;
      announce(statusEl.textContent);
    } catch (err) {
      statusEl.textContent = `加载订阅动态失败：${err}`;
      announce(statusEl.textContent);
    } finally {
      if (refreshBtn) refreshBtn.disabled = false;
    }
  }

  async function loadSubscriptionsManage() {
    const ul = document.getElementById("subs-list");
    if (!ul) return;
    ul.innerHTML = "";
    try {
      const requestedSource = state.subsSource || null;
      const res = await callBackend("get_subscriptions", { source: requestedSource });
      const subs = Array.isArray(res) ? res : (res && res.items) || [];
      const effectiveSource = (res && res.effective_source) || (state.authSignedIn ? "account" : "local");
      const signedIn = res && typeof res.signed_in === "boolean" ? res.signed_in : state.authSignedIn;
      const notice = (res && res.notice) || null;
      syncSubsSourceControls(signedIn, effectiveSource, notice);
      if (subs.length === 0) {
        const li = document.createElement("li");
        li.textContent = effectiveSource === "account"
          ? "账号云端订阅列表为空。"
          : "本地还没有订阅任何频道。";
        ul.appendChild(li);
        announce(li.textContent);
        return;
      }
      const isAccount = effectiveSource === "account";
      for (const s of subs) {
        const li = document.createElement("li");
        li.className = "video-item video-item-row";
        const chBtn = document.createElement("button");
        chBtn.type = "button";
        chBtn.className = "channel-link-btn";
        chBtn.textContent = s.name;
        chBtn.addEventListener("click", () => openChannel(s.channel_id, s.name));
        if (isAccount) {
          const badge = document.createElement("span");
          badge.className = "video-meta";
          badge.textContent = "云端订阅";
          li.append(chBtn, badge);
        } else {
          const unsub = document.createElement("button");
          unsub.type = "button";
          unsub.textContent = "取消订阅";
          unsub.addEventListener("click", async () => {
            await callBackend("unsubscribe", { channelId: s.channel_id });
            announce(`已取消订阅 ${s.name}`);
            loadSubscriptionsManage();
          });
          li.append(chBtn, unsub);
        }
        ul.appendChild(li);
      }
      const srcLabel = isAccount ? "账号云端订阅" : "本地订阅";
      announce(`已加载 ${subs.length} 个${srcLabel}频道。`);
    } catch (err) {
      announce(`加载订阅失败：${err}`);
    }
  }

  function switchSubsTab(tab, options = {}) {
    const nextTab = tab === "manage" ? "manage" : "feed";
    state.subsTab = nextTab;
    const feedTab = document.getElementById("subs-tab-feed");
    const manageTab = document.getElementById("subs-tab-manage");
    const feedPanel = document.getElementById("subs-panel-feed");
    const managePanel = document.getElementById("subs-panel-manage");
    if (feedTab) feedTab.setAttribute("aria-selected", String(nextTab === "feed"));
    if (manageTab) manageTab.setAttribute("aria-selected", String(nextTab === "manage"));
    if (feedPanel) feedPanel.hidden = nextTab !== "feed";
    if (managePanel) managePanel.hidden = nextTab !== "manage";
    if (options.load !== false) {
      if (nextTab === "manage") loadSubscriptionsManage();
      else loadSubscriptionFeed(false);
    }
  }

  async function loadSubscriptions() {
    setView("subscriptions");
    switchSubsTab(state.subsTab || "feed", { load: true });
  }

  async function loadHistory() {
    setView("history");
    const ul = document.getElementById("history-list");
    try {
      const entries = await callBackend("get_history", { query: "", limit: 100 });
      renderVideoList(
        ul,
        entries.map((e) => e.video),
        "暂无观看历史。",
        { sourceView: "history" }
      );
      announce(`已加载 ${entries.length} 条观看历史。`);
    } catch (err) {
      announce(`加载历史失败：${err}`);
    }
  }

  function saveCurrentProgress() {
    if (!state.currentVideo || !state.mediaEl) return;
    const pos = state.mediaEl.currentTime || 0;
    const dur = state.mediaEl.duration || state.currentVideo.duration_secs || 0;
    if (pos > 0 && Number.isFinite(pos)) {
      callBackend("save_progress", {
        videoId: state.currentVideo.id,
        progress: pos,
        duration: Number.isFinite(dur) ? dur : 0,
      }).catch(() => {});
    }
  }

  function pickStream(info, audioOnly) {
    if (audioOnly) {
      if (info.audio_url) return { url: info.audio_url, mime: info.audio_mime || "audio", kind: "audio" };
      if (info.muxed_url) return { url: info.muxed_url, mime: info.muxed_mime || "muxed", kind: "muxed" };
      if (info.hls_url) return { url: info.hls_url, mime: "application/vnd.apple.mpegurl", kind: "hls" };
      return null;
    }
    if (info.muxed_url) return { url: info.muxed_url, mime: info.muxed_mime || "muxed", kind: "muxed" };
    if (info.audio_url) return { url: info.audio_url, mime: info.audio_mime || "audio", kind: "audio" };
    if (info.hls_url) return { url: info.hls_url, mime: "application/vnd.apple.mpegurl", kind: "hls" };
    if (info.video_url) return { url: info.video_url, mime: info.video_mime || "video", kind: "video" };
    return null;
  }

  function isHlsStream(picked) {
    if (!picked) return false;
    const kind = (picked.kind || "").toLowerCase();
    const url = (picked.url || "").toLowerCase();
    const mime = (picked.mime || "").toLowerCase();
    return kind === "hls" || url.includes(".m3u8") || mime.includes("mpegurl");
  }

  function attachHlsOrSrc(el, picked, info, options = {}) {
    const statusFn = options.setStatus || setMediaStatus;
    const onHlsCreated = options.onHlsCreated || ((h) => { state.hlsInstance = h; });
    const onDestroyHls = options.onDestroyHls || destroyHls;
    const rateMode = options.rateMode || "video";
    const autoplay = !!options.autoplay;
    const isProxied = picked.url.startsWith("http://127.0.0.1");
    const useHls = isHlsStream(picked);
    const availSummary = `可用流：audio=${info.audio_url ? "有" : "无"}, muxed=${info.muxed_url ? "有" : "无"}, video=${info.video_url ? "有" : "无"}, hls=${info.hls_url ? "有" : "无"}`;
    const tryAutoplay = options.tryAutoplay || (() => {});

    if (useHls) {
      if (window.Hls && window.Hls.isSupported()) {
        const formatHlsDiag = (data) => {
          const parts = [];
          if (data.response && data.response.code) parts.push(`HTTP ${data.response.code}`);
          const respText = data.response && typeof data.response.text === "string"
            ? data.response.text.replace(/\s+/g, " ").trim().slice(0, 80)
            : "";
          if (respText) parts.push(`resp=${respText}`);
          if (data.reason) parts.push(`reason=${data.reason}`);
          if (data.error && data.error.message) parts.push(`err=${data.error.message}`);
          const rawUrl = (data.context && data.context.url) || (data.frag && data.frag.url) || data.url || "";
          if (rawUrl) {
            try {
              const u = new URL(rawUrl, window.location.href);
              parts.push(`url=${u.host}${u.pathname}`);
            } catch (_) {
              parts.push(`url=${String(rawUrl).split("?")[0].slice(0, 100)}`);
            }
          }
          return parts.length ? `，${parts.join("，")}` : "";
        };

        const hls = new window.Hls({
          enableWorker: false,
          startFragPrefetch: true,
          maxBufferLength: 15,
          maxMaxBufferLength: 30,
          xhrSetup(xhr) {
            xhr.withCredentials = false;
          },
        });
        onHlsCreated(hls);
        let networkRetries = 0;
        let mediaRetries = 0;
        const maxRetries = 2;

        hls.on(window.Hls.Events.MANIFEST_PARSED, (_event, data) => {
          const levelCount = data && Array.isArray(data.levels) ? data.levels.length : 0;
          statusFn(`HLS 已解析（${levelCount} 个码率档位，${isProxied ? "本地代理" : "直连"}），已就绪…`);
          applyPlaybackRate(el, rateMode);
          tryAutoplay();
        });

        hls.on(window.Hls.Events.ERROR, (_event, data) => {
          if (!data || !data.fatal) return;
          const errType = data.type || "UNKNOWN";
          const errDetails = data.details || "unknown";
          const detailSuffix = formatHlsDiag(data);

          if (errType === window.Hls.ErrorTypes.NETWORK_ERROR && networkRetries < maxRetries) {
            networkRetries += 1;
            statusFn(`HLS 网络错误（${errDetails}${detailSuffix}），正在第 ${networkRetries}/${maxRetries} 次重试…`);
            hls.startLoad();
          } else if (errType === window.Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < maxRetries) {
            mediaRetries += 1;
            statusFn(`HLS 媒体错误（${errDetails}${detailSuffix}），正在第 ${mediaRetries}/${maxRetries} 次自动恢复…`);
            hls.recoverMediaError();
          } else {
            const diag = `HLS 致命错误：type=${errType}，details=${errDetails}${detailSuffix}；当前=${picked.kind}（${picked.mime}，${isProxied ? "本地代理" : "直连"}）；${availSummary}。`;
            statusFn(diag);
            announce(diag);
            onDestroyHls();
          }
        });

        hls.loadSource(picked.url);
        hls.attachMedia(el);
      } else if (el.canPlayType("application/vnd.apple.mpegurl")) {
        el.autoplay = autoplay;
        el.src = picked.url;
        el.addEventListener("loadedmetadata", () => {
          applyPlaybackRate(el, rateMode);
          tryAutoplay();
        }, { once: true });
      } else {
        const msg = `当前 WebView 环境不支持 HLS 播放（hls.js / MSE 不可用，且原生不支持 application/vnd.apple.mpegurl）；${availSummary}。`;
        statusFn(msg);
        announce(msg);
      }
    } else {
      el.autoplay = autoplay;
      el.src = picked.url;
    }
  }

  function buildMediaElement(info, options = {}) {
    destroyHls();
    const autoplay = options.autoplay !== undefined ? !!options.autoplay : !!state.shouldAutoplay;
    state.shouldAutoplay = false;
    const container = document.getElementById("media-container");
    container.innerHTML = "";
    const audioOnly = !!state.settings.audio_only;

    const picked = pickStream(info, audioOnly);
    const src = picked ? picked.url : "";
    const isProxied = src.startsWith("http://127.0.0.1");
    const useHls = isHlsStream(picked);
    const availSummary = `可用流：audio=${info.audio_url ? "有" : "无"}, muxed=${info.muxed_url ? "有" : "无"}, video=${info.video_url ? "有" : "无"}, hls=${info.hls_url ? "有" : "无"}`;

    if (!src) {
      const msg = `没有找到可播放的流地址（${audioOnly ? "仅音频" : "视频"}模式，来源：${info.stream_source || "未知"}，${availSummary}）。`;
      setMediaStatus(msg);
      announce(msg);
      state.mediaEl = null;
      return;
    }

    const el = document.createElement(audioOnly ? "audio" : "video");
    el.preload = "auto";
    if (audioOnly) {
      el.hidden = true;
      el.setAttribute("aria-hidden", "true");
      el.tabIndex = -1;
      container.hidden = true;
    } else {
      container.hidden = false;
      el.setAttribute("aria-label", `视频播放：${info.title}`);
    }

    if (info.captions && info.captions.length > 0) {
      for (const cap of info.captions) {
        const track = document.createElement("track");
        track.kind = "subtitles";
        track.label = `${cap.name}${cap.auto ? "（自动）" : ""}`;
        track.srclang = cap.lang;
        track.src = cap.url;
        el.appendChild(track);
      }
    }

    el.volume = Math.max(0, Math.min(1, (state.settings.volume ?? 100) / 100));
    applyPlaybackRate(el, "video");
    let autoplayTriggered = false;
    const tryAutoplay = () => {
      if (!autoplay || autoplayTriggered || state.currentView !== "watch") return;
      autoplayTriggered = true;
      el.play().catch((err) => {
        console.debug?.("Autoplay blocked or deferred:", err);
      });
    };

    setMediaStatus(`正在加载流：${picked.kind}（${picked.mime}，${isProxied ? "本地代理" : "直连"}，来源：${info.stream_source || "未知"}）…`);

    el.addEventListener("loadedmetadata", () => {
      setMediaStatus(`已就绪：${picked.kind}（${picked.mime}，${isProxied ? "本地代理" : "直连"}）`);
      applyPlaybackRate(el, "video");
      updateSeekSlider();
      applyCaptionSelection();
      if (state.settings.resume_playback && info.resume_position && info.resume_position > 5) {
        el.currentTime = info.resume_position;
        announce(`已恢复到 ${formatSpokenTime(info.resume_position)}`);
      }
      if (!useHls) {
        tryAutoplay();
      }
    });

    if (!useHls) {
      el.addEventListener("canplay", () => {
        applyPlaybackRate(el, "video");
        tryAutoplay();
      }, { once: true });
    }

    el.addEventListener("timeupdate", () => {
      updateSeekSlider();
      checkSponsorBlock();
    });

    el.addEventListener("play", () => {
      applyPlaybackRate(el, "video");
      announce("开始播放");
    });
    el.addEventListener("pause", () => {
      announce("已暂停");
      saveCurrentProgress();
    });

    el.addEventListener("error", () => {
      const codeNames = {
        1: "MEDIA_ERR_ABORTED（已中止）",
        2: "MEDIA_ERR_NETWORK（网络错误）",
        3: "MEDIA_ERR_DECODE（解码错误）",
        4: "MEDIA_ERR_SRC_NOT_SUPPORTED（格式或地址不支持）",
      };
      const code = el.error ? el.error.code : 0;
      const label = codeNames[code] || `未知错误(${code})`;
      const detail = el.error && el.error.message ? ` / ${el.error.message}` : "";
      const diag = `播放失败：${label}${detail}；当前=${picked.kind}（${picked.mime}，${isProxied ? "本地代理" : "直连"}）；${availSummary}。可按 A 切换仅音频/视频模式。`;
      setMediaStatus(diag);
      announce(diag);
    });

    container.appendChild(el);
    state.mediaEl = el;

    attachHlsOrSrc(el, picked, info, {
      autoplay,
      rateMode: "video",
      setStatus: setMediaStatus,
      onHlsCreated: (h) => { state.hlsInstance = h; },
      onDestroyHls: destroyHls,
      tryAutoplay,
    });
  }

  function highlightActiveItem(listId, activeVideoId) {
    const ul = document.getElementById(listId);
    if (!ul) return;
    ul.querySelectorAll(".video-item").forEach((li) => {
      const btn = li.querySelector("button[data-video-id]");
      li.classList.toggle("active-item", !!btn && btn.dataset.videoId === activeVideoId);
    });
  }

  function syncShortsSubButton() {
    const btn = document.getElementById("shorts-sub-btn");
    if (!btn) return;
    const isSub = !!(state.shorts.currentInfo && state.shorts.currentInfo.is_subscribed);
    btn.setAttribute("aria-pressed", String(isSub));
    btn.textContent = isSub ? "已订阅" : "订阅频道";
  }

  function renderShortsList() {
    const ul = document.getElementById("shorts-list");
    if (!ul) return;
    renderVideoList(ul, state.shorts.items, "暂无短视频。", {
      sourceView: "shorts",
      onSelect: (_v, idx) => {
        playShortAt(idx);
      },
    });
    const cur = state.shorts.items[state.shorts.index];
    if (cur) highlightActiveItem("shorts-list", cur.id);
  }

  async function loadShortsFeed(append = false) {
    const statusEl = document.getElementById("shorts-status");
    const loadMore = document.getElementById("shorts-load-more-btn");
    statusEl.textContent = append ? "正在加载更多短视频…" : "正在加载短视频…";
    loadMore.hidden = true;
    try {
      const res = await callBackend("get_shorts_feed", {
        continuation: append ? state.shorts.continuation : null,
        seed: null,
      });
      const items = res.items || [];
      state.shorts.continuation = res.continuation || null;
      state.shorts.loaded = true;
      if (append) {
        state.shorts.items = state.shorts.items.concat(items);
      } else {
        state.shorts.items = items;
        state.shorts.index = -1;
      }
      renderShortsList();
      loadMore.hidden = !state.shorts.continuation;
      statusEl.textContent = append
        ? `已追加 ${items.length} 条短视频，共 ${state.shorts.items.length} 条。`
        : `已加载 ${state.shorts.items.length} 条短视频。`;
      announce(statusEl.textContent);
      if (!append && state.shorts.items.length > 0 && state.currentView === "shorts") {
        await playShortAt(0);
      }
    } catch (err) {
      statusEl.textContent = `加载短视频失败：${err}`;
      announce(statusEl.textContent);
    }
  }

  async function playShortAt(idx) {
    if (idx < 0 || idx >= state.shorts.items.length) return;
    destroyShortsMedia();
    const myToken = state.shorts.loadToken;
    state.shorts.index = idx;
    const item = state.shorts.items[idx];
    recordLastOpened("shorts", item.id, idx);
    highlightActiveItem("shorts-list", item.id);

    const titleEl = document.getElementById("shorts-title");
    const metaEl = document.getElementById("shorts-meta");
    const container = document.getElementById("shorts-media-container");
    const setShortStatus = (msg) => setStatusBox("shorts-media-status", msg);

    titleEl.textContent = `正在加载：${item.title || item.id}`;
    metaEl.textContent = "";
    setShortStatus("");

    try {
      const info = await callBackend("get_video_info", { videoId: item.id });
      if (state.currentView !== "shorts" || state.shorts.loadToken !== myToken) {
        return;
      }
      state.shorts.currentInfo = info;
      titleEl.textContent = info.title || item.title || item.id;

      const parts = [info.author];
      if (info.views_text) parts.push(info.views_text);
      if (info.likes_text) parts.push(`赞 ${info.likes_text}`);
      if (info.dislikes_text) parts.push(`踩 ${info.dislikes_text}`);
      metaEl.textContent = parts.filter(Boolean).join(" · ");
      syncShortsSubButton();

      const picked = pickStream(info, false);
      if (!picked || !picked.url) {
        setShortStatus("未找到可播放的短视频流地址。");
        return;
      }
      const el = document.createElement("video");
      el.preload = "auto";
      el.volume = Math.max(0, Math.min(1, (state.settings.volume ?? 100) / 100));
      el.setAttribute("aria-label", `短视频播放：${info.title}`);
      applyPlaybackRate(el, "video");

      let autoplayTriggered = false;
      const tryAutoplay = () => {
        if (autoplayTriggered || state.currentView !== "shorts" || state.shorts.loadToken !== myToken) return;
        autoplayTriggered = true;
        el.play().catch(() => {});
      };

      el.addEventListener("loadedmetadata", () => {
        applyPlaybackRate(el, "video");
        setShortStatus(`已就绪：${picked.kind}（${picked.mime}）`);
        if (!isHlsStream(picked)) tryAutoplay();
      });
      el.addEventListener("ended", () => {
        if (state.shorts.autoAdvance && state.currentView === "shorts") {
          nextShort();
        }
      });
      el.addEventListener("error", () => {
        setShortStatus("短视频播放失败，可按 J 跳过或点击“打开完整播放页”。");
      });

      container.innerHTML = "";
      container.appendChild(el);
      state.shorts.mediaEl = el;
      attachHlsOrSrc(el, picked, info, {
        autoplay: true,
        rateMode: "video",
        setStatus: setShortStatus,
        onHlsCreated: (h) => { state.shorts.hlsInstance = h; },
        onDestroyHls: () => { state.shorts.hlsInstance = destroyHlsInstance(state.shorts.hlsInstance); },
        tryAutoplay,
      });
      announce(`正在播放第 ${idx + 1} 条短视频：${info.title}`);
    } catch (err) {
      if (state.shorts.loadToken === myToken) {
        titleEl.textContent = `加载失败：${err}`;
        setShortStatus(`获取短视频信息失败：${err}`);
        announce(titleEl.textContent);
      }
    }
  }

  function prevShort() {
    if (state.shorts.items.length === 0) return;
    if (state.shorts.index > 0) {
      playShortAt(state.shorts.index - 1);
    } else {
      announce("已经是第一条短视频。");
    }
  }

  function nextShort() {
    if (state.shorts.items.length === 0) return;
    if (state.shorts.index + 1 < state.shorts.items.length) {
      playShortAt(state.shorts.index + 1);
    } else if (state.shorts.continuation) {
      loadShortsFeed(true).then(() => {
        if (state.shorts.index + 1 < state.shorts.items.length && state.currentView === "shorts") {
          playShortAt(state.shorts.index + 1);
        }
      });
    } else {
      announce("已经是最后一条短视频。");
    }
  }

  async function openShorts() {
    setView("shorts");
    if (!state.shorts.loaded || state.shorts.items.length === 0) {
      await loadShortsFeed(false);
    } else if (state.shorts.index >= 0) {
      await playShortAt(state.shorts.index);
    }
  }

  function renderMusicList() {
    const ul = document.getElementById("music-list");
    if (!ul) return;
    renderVideoList(ul, state.music.items, "暂无音乐曲目。", {
      sourceView: "music",
      onSelect: (_v, idx) => {
        playMusicAt(idx);
      },
    });
    const cur = state.music.items[state.music.index];
    if (cur) highlightActiveItem("music-list", cur.id);
  }

  async function loadMusicRecommendations() {
    const statusEl = document.getElementById("music-status");
    const loadMore = document.getElementById("music-load-more-btn");
    statusEl.textContent = "正在加载推荐音乐…";
    loadMore.hidden = true;
    state.music.query = "";
    state.music.continuation = null;
    try {
      const res = await callBackend("search_videos", { query: "music official audio", continuation: null });
      const items = (res && res.items && res.items.length > 0)
        ? res.items
        : await callBackend("get_home_or_feed");
      state.music.items = items || [];
      state.music.continuation = (res && res.continuation) || null;
      state.music.loaded = true;
      renderMusicList();
      loadMore.hidden = !state.music.continuation;
      statusEl.textContent = `已加载 ${state.music.items.length} 首曲目（仅音频模式）。`;
      announce(statusEl.textContent);
    } catch (err) {
      statusEl.textContent = `加载音乐失败：${err}`;
      announce(statusEl.textContent);
    }
  }

  async function searchMusic(query, append = false) {
    const q = (query || "").trim();
    if (!q && !append) {
      await loadMusicRecommendations();
      return;
    }
    const statusEl = document.getElementById("music-status");
    const loadMore = document.getElementById("music-load-more-btn");
    statusEl.textContent = append ? "正在加载更多曲目…" : `正在搜索音乐：${q}…`;
    try {
      const res = await callBackend("search_videos", {
        query: q,
        continuation: append ? state.music.continuation : null,
      });
      state.music.query = q;
      state.music.continuation = res.continuation || null;
      state.music.loaded = true;
      if (append) {
        state.music.items = state.music.items.concat(res.items || []);
      } else {
        state.music.items = res.items || [];
        state.music.index = -1;
      }
      renderMusicList();
      loadMore.hidden = !state.music.continuation;
      statusEl.textContent = append
        ? `已追加 ${(res.items || []).length} 首曲目。`
        : `找到 ${state.music.items.length} 首曲目。`;
      announce(statusEl.textContent);
    } catch (err) {
      statusEl.textContent = `搜索音乐失败：${err}`;
      announce(statusEl.textContent);
    }
  }

  async function playMusicAt(idx) {
    if (idx < 0 || idx >= state.music.items.length) return;
    destroyMusicMedia();
    const myToken = state.music.loadToken;
    state.music.index = idx;
    const item = state.music.items[idx];
    recordLastOpened("music", item.id, idx);
    highlightActiveItem("music-list", item.id);

    const nowEl = document.getElementById("music-now-playing");
    const metaEl = document.getElementById("music-meta");
    const container = document.getElementById("music-media-container");
    const setMusicStatus = (msg) => setStatusBox("music-media-status", msg);

    nowEl.textContent = `正在加载：${item.title || item.id}`;
    metaEl.textContent = "";
    setMusicStatus("");

    try {
      const info = await callBackend("get_video_info", { videoId: item.id });
      if (state.music.loadToken !== myToken) return;
      state.music.currentInfo = info;
      nowEl.textContent = info.title || item.title || item.id;
      const parts = [info.author];
      if (info.duration_secs > 0) parts.push(formatTime(info.duration_secs));
      if (info.views_text) parts.push(info.views_text);
      metaEl.textContent = parts.filter(Boolean).join(" · ");

      const picked = pickStream(info, true);
      if (!picked || !picked.url) {
        setMusicStatus("未找到可播放的音频流地址。");
        return;
      }
      const el = document.createElement("audio");
      el.preload = "auto";
      el.hidden = true;
      el.setAttribute("aria-hidden", "true");
      el.tabIndex = -1;
      el.volume = Math.max(0, Math.min(1, (state.settings.volume ?? 100) / 100));
      applyPlaybackRate(el, "music");

      let autoplayTriggered = false;
      const tryAutoplay = () => {
        if (autoplayTriggered || state.music.loadToken !== myToken) return;
        autoplayTriggered = true;
        el.play().catch(() => {});
      };

      el.addEventListener("loadedmetadata", () => {
        applyPlaybackRate(el, "music");
        setMusicStatus(`音频已就绪：${picked.kind}（${picked.mime}）`);
        if (!isHlsStream(picked)) tryAutoplay();
      });
      el.addEventListener("ended", () => {
        if (state.music.index + 1 < state.music.items.length) {
          playMusicAt(state.music.index + 1);
        }
      });
      el.addEventListener("error", () => {
        setMusicStatus("音频播放失败，可尝试下一首或打开完整播放页。");
      });

      container.innerHTML = "";
      container.hidden = true;
      container.appendChild(el);
      state.music.mediaEl = el;
      attachHlsOrSrc(el, picked, info, {
        autoplay: true,
        rateMode: "music",
        setStatus: setMusicStatus,
        onHlsCreated: (h) => { state.music.hlsInstance = h; },
        onDestroyHls: () => { state.music.hlsInstance = destroyHlsInstance(state.music.hlsInstance); },
        tryAutoplay,
      });
      announce(`正在播放音乐：${info.title}`);
    } catch (err) {
      if (state.music.loadToken === myToken) {
        nowEl.textContent = `加载失败：${err}`;
        setMusicStatus(`获取音频失败：${err}`);
        announce(nowEl.textContent);
      }
    }
  }

  function prevMusic() {
    if (state.music.items.length === 0) return;
    if (state.music.index > 0) playMusicAt(state.music.index - 1);
    else announce("已经是第一首。");
  }

  function nextMusic() {
    if (state.music.items.length === 0) return;
    if (state.music.index + 1 < state.music.items.length) playMusicAt(state.music.index + 1);
    else announce("已经是最后一首。");
  }

  async function openMusic() {
    setView("music");
    if (!state.music.loaded || state.music.items.length === 0) {
      await loadMusicRecommendations();
    }
  }

  function updateSeekSlider() {
    const el = state.mediaEl;
    const slider = document.getElementById("seek-slider");
    const display = document.getElementById("time-display");
    if (!el || !slider) return;
    const cur = el.currentTime || 0;
    const dur = Number.isFinite(el.duration) ? el.duration : (state.currentVideo?.duration_secs || 0);
    slider.max = Math.max(1, Math.floor(dur));
    slider.value = Math.floor(cur);
    slider.setAttribute("aria-valuemax", String(Math.floor(dur)));
    slider.setAttribute("aria-valuenow", String(Math.floor(cur)));
    slider.setAttribute("aria-valuetext", `${formatSpokenTime(cur)} / ${formatSpokenTime(dur)}`);
    if (display) display.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
  }

  function checkSponsorBlock() {
    if (!state.settings.sponsorblock || !state.currentVideo || !state.mediaEl) return;
    const cur = state.mediaEl.currentTime || 0;
    const notice = document.getElementById("sponsor-notice");
    for (const seg of state.currentVideo.sponsor_segments || []) {
      if (state.skippedUuids.has(seg.uuid)) continue;
      if (cur >= seg.start && cur < seg.end - 0.5) {
        state.skippedUuids.add(seg.uuid);
        state.mediaEl.currentTime = seg.end;
        const msg = `已自动跳过赞助片段：${seg.label}（${formatTime(seg.start)} - ${formatTime(seg.end)}）`;
        notice.textContent = msg;
        notice.hidden = false;
        announce(msg);
        break;
      }
    }
  }

  function applyCaptionSelection() {
    const el = state.mediaEl;
    if (!el || !el.textTracks) return;
    const select = document.getElementById("caption-select");
    const chosen = select ? select.value : "";
    for (let i = 0; i < el.textTracks.length; i++) {
      const tr = el.textTracks[i];
      if (!state.settings.captions_enabled || !chosen) {
        tr.mode = "disabled";
      } else {
        tr.mode = String(i) === chosen ? "showing" : "disabled";
      }
    }
    const btn = document.getElementById("captions-toggle-btn");
    btn.setAttribute("aria-pressed", String(!!state.settings.captions_enabled));
  }

  function renderWatchMeta(info) {
    const metaTextEl = document.getElementById("watch-meta-text");
    if (!metaTextEl || !info) return;
    const parts = [];
    if (!info.channel_id && info.author) parts.push(info.author);
    if (info.views_text) parts.push(info.views_text);
    if (info.date_text) parts.push(info.date_text);
    if (info.likes_text) parts.push(`赞 ${info.likes_text}`);
    if (info.dislikes_text) parts.push(`踩 ${info.dislikes_text}`);
    metaTextEl.textContent = parts.filter(Boolean).join(" · ");
  }

  async function openVideo(videoId) {
    destroyHls();
    state.shouldAutoplay = true;
    syncSpeedControl("video");
    setView("watch");
    const titleEl = document.getElementById("watch-title");
    const chBtn = document.getElementById("watch-channel-btn");
    const metaTextEl = document.getElementById("watch-meta-text");
    const descEl = document.getElementById("watch-description");
    const notice = document.getElementById("sponsor-notice");
    notice.hidden = true;
    setMediaStatus("");
    titleEl.textContent = "正在加载视频…";
    if (chBtn) chBtn.hidden = true;
    if (metaTextEl) metaTextEl.textContent = "";
    descEl.textContent = "";
    document.getElementById("comments-list").innerHTML = "";
    document.getElementById("more-comments-btn").hidden = true;
    state.skippedUuids.clear();
    state.commentsContinuation = null;

    if (state.progressTimer) clearInterval(state.progressTimer);

    try {
      const info = await callBackend("get_video_info", { videoId });
      state.currentVideo = info;
      titleEl.textContent = info.title;
      titleEl.focus?.();

      if (chBtn && info.channel_id && info.author) {
        chBtn.textContent = info.author;
        chBtn.hidden = false;
      } else if (chBtn) {
        chBtn.hidden = true;
      }

      renderWatchMeta(info);
      descEl.textContent = info.description || "无简介。";

      const subBtn = document.getElementById("sub-toggle-btn");
      subBtn.setAttribute("aria-pressed", String(!!info.is_subscribed));
      subBtn.textContent = info.is_subscribed ? "已订阅" : "订阅频道";

      const aoBtn = document.getElementById("audio-only-btn");
      aoBtn.setAttribute("aria-pressed", String(!!state.settings.audio_only));

      const capSelect = document.getElementById("caption-select");
      capSelect.innerHTML = "";
      const offOpt = document.createElement("option");
      offOpt.value = "";
      offOpt.textContent = "无字幕";
      capSelect.appendChild(offOpt);
      (info.captions || []).forEach((c, idx) => {
        const opt = document.createElement("option");
        opt.value = String(idx);
        opt.textContent = `${c.name}${c.auto ? "（自动）" : ""}`;
        capSelect.appendChild(opt);
      });
      if (info.captions && info.captions.length > 0 && state.settings.captions_enabled) {
        capSelect.value = "0";
      }

      const chapSec = document.getElementById("chapters-section");
      const chapList = document.getElementById("chapters-list");
      chapList.innerHTML = "";
      if (info.chapters && info.chapters.length > 0) {
        chapSec.hidden = false;
        for (const ch of info.chapters) {
          const li = document.createElement("li");
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = `${formatTime(ch.start)} ${ch.title}`;
          btn.addEventListener("click", () => {
            if (state.mediaEl) {
              state.mediaEl.currentTime = ch.start;
              announce(`跳转到章节：${ch.title}`);
            }
          });
          li.appendChild(btn);
          chapList.appendChild(li);
        }
      } else {
        chapSec.hidden = true;
      }

      buildMediaElement(info);
      callBackend("get_video_extras", { videoId })
        .then((extras) => {
          if (!extras || !state.currentVideo || state.currentVideo.id !== videoId) return;
          if (extras.title_override) {
            state.currentVideo.original_title = state.currentVideo.title;
            state.currentVideo.title = extras.title_override;
            titleEl.textContent = extras.title_override;
            if (state.mediaEl && !state.settings.audio_only) {
              state.mediaEl.setAttribute("aria-label", `视频播放：${extras.title_override}`);
            }
          }
          if (extras.likes && !state.currentVideo.likes_text) {
            state.currentVideo.likes_text = extras.likes;
          }
          if (extras.dislikes) {
            state.currentVideo.dislikes_text = extras.dislikes;
          }
          renderWatchMeta(state.currentVideo);
          if (Array.isArray(extras.sponsor_segments)) {
            state.currentVideo.sponsor_segments = extras.sponsor_segments;
            checkSponsorBlock();
          }
        })
        .catch(() => {});
      renderVideoList(document.getElementById("related-list"), info.related || [], "暂无相关视频。");
      state.commentsContinuation = info.comments_token || null;
      document.getElementById("load-comments-btn").disabled = !state.commentsContinuation;
      state.progressTimer = setInterval(saveCurrentProgress, 10000);
      announce(`已打开视频：${info.title}`);
    } catch (err) {
      titleEl.textContent = `加载失败：${err}`;
      setMediaStatus(`获取视频信息失败：${err}`);
      announce(titleEl.textContent);
    }
  }

  async function loadComments(append = false) {
    const token = state.commentsContinuation;
    if (!token) {
      announce("没有更多评论。");
      return;
    }
    const ul = document.getElementById("comments-list");
    const moreBtn = document.getElementById("more-comments-btn");
    try {
      const page = await callBackend("get_comments", { token });
      state.commentsContinuation = page.continuation || null;
      if (!append) ul.innerHTML = "";
      for (const c of page.items) {
        const li = document.createElement("li");
        li.className = "comment-item";
        const meta = document.createElement("div");
        meta.className = "comment-meta";
        const flags = [];
        if (c.is_pinned) flags.push("置顶");
        if (c.is_creator) flags.push("作者");
        if (c.hearted) flags.push("赞赏");
        meta.textContent = [c.author, ...flags, c.published, c.likes ? `赞 ${c.likes}` : "", c.reply_count ? `回复 ${c.reply_count}` : ""].filter(Boolean).join(" · ");
        const body = document.createElement("div");
        body.textContent = c.text;
        li.append(meta, body);
        ul.appendChild(li);
      }
      moreBtn.hidden = !state.commentsContinuation;
      announce(`已加载 ${page.items.length} 条评论。`);
    } catch (err) {
      announce(`加载评论失败：${err}`);
    }
  }

  async function handleImportSubscriptions() {
    const input = document.getElementById("import-file-input");
    const statusEl = document.getElementById("import-status");
    const btn = document.getElementById("import-sub-btn");
    if (!input || !input.files || input.files.length === 0) {
      const msg = "请先选择一个订阅或备份文件。";
      if (statusEl) statusEl.textContent = msg;
      announce(msg);
      return;
    }
    const file = input.files[0];
    if (btn) btn.disabled = true;
    if (statusEl) statusEl.textContent = `正在读取并导入 ${file.name}…`;
    try {
      const content = await file.text();
      const res = await callBackend("import_subscriptions_content", {
        filename: file.name,
        content,
      });
      const msg = res.message || `已从 ${res.format} 导入 ${res.subscriptions} 个订阅。`;
      if (statusEl) statusEl.textContent = msg;
      announce(msg);
      input.value = "";
      state.subsSource = "local";
      state.subsTab = "manage";
      await loadSubscriptions();
    } catch (err) {
      const msg = `导入失败：${err}`;
      if (statusEl) statusEl.textContent = msg;
      announce(msg);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function stopAuthPolling() {
    if (state.authPollTimer) {
      clearTimeout(state.authPollTimer);
      state.authPollTimer = null;
    }
    state.authDeviceCode = null;
  }

  function renderAuthStatus(info) {
    const statusText = document.getElementById("auth-status-text");
    const signedOutBox = document.getElementById("auth-signed-out");
    const pendingBox = document.getElementById("auth-pending");
    const signedInBox = document.getElementById("auth-signed-in");
    const nameEl = document.getElementById("auth-account-name");
    if (!statusText || !signedOutBox || !pendingBox || !signedInBox) return;

    const signedIn = !!(info && info.signed_in);
    const changed = state.authSignedIn !== signedIn;
    state.authSignedIn = signedIn;
    if (changed) {
      state.subsSource = null;
    }
    if (signedIn) {
      const display = [info.name || "YouTube 账号", info.handle ? `(${info.handle})` : ""].filter(Boolean).join(" ");
      statusText.textContent = `已登录：${display}`;
      if (nameEl) nameEl.textContent = display;
      signedOutBox.hidden = true;
      pendingBox.hidden = true;
      signedInBox.hidden = false;
    } else {
      statusText.textContent = "当前未登录账号。";
      signedOutBox.hidden = false;
      pendingBox.hidden = true;
      signedInBox.hidden = true;
    }
    syncSubsSourceControls(signedIn, state.subsSource || (signedIn ? "account" : "local"), null);
  }

  async function refreshAuthStatus() {
    try {
      const info = await callBackend("auth_status");
      if (!state.authDeviceCode) {
        renderAuthStatus(info);
      }
    } catch (err) {
      const statusText = document.getElementById("auth-status-text");
      if (statusText) statusText.textContent = `检查登录状态失败：${err}`;
    }
  }

  function scheduleAuthPoll(delaySecs) {
    if (state.authPollTimer) clearTimeout(state.authPollTimer);
    state.authPollTimer = setTimeout(pollAuthOnce, Math.max(1, delaySecs) * 1000);
  }

  async function pollAuthOnce() {
    const deviceCode = state.authDeviceCode;
    if (!deviceCode) return;
    const statusText = document.getElementById("auth-status-text");
    try {
      const res = await callBackend("auth_poll_login", { deviceCode });
      if (state.authDeviceCode !== deviceCode) return;
      if (res.status === "pending") {
        scheduleAuthPoll(state.authPollInterval);
      } else if (res.status === "slow_down") {
        state.authPollInterval = Math.min(30, state.authPollInterval + 5);
        if (statusText && res.message) statusText.textContent = res.message;
        scheduleAuthPoll(state.authPollInterval);
      } else if (res.status === "signed_in") {
        stopAuthPolling();
        renderAuthStatus(res.account || { signed_in: true, name: "YouTube 账号" });
        announce(res.message || "账号登录成功。");
      } else {
        stopAuthPolling();
        renderAuthStatus({ signed_in: false });
        const msg = res.message || (res.status === "expired" ? "授权码已过期，请重新登录。" : "登录失败。");
        if (statusText) statusText.textContent = msg;
        announce(msg);
      }
    } catch (err) {
      if (state.authDeviceCode !== deviceCode) return;
      stopAuthPolling();
      renderAuthStatus({ signed_in: false });
      const msg = `登录轮询失败：${err}`;
      if (statusText) statusText.textContent = msg;
      announce(msg);
    }
  }

  async function startAuthLogin() {
    stopAuthPolling();
    const statusText = document.getElementById("auth-status-text");
    const signedOutBox = document.getElementById("auth-signed-out");
    const pendingBox = document.getElementById("auth-pending");
    const signedInBox = document.getElementById("auth-signed-in");
    const urlLink = document.getElementById("auth-url-link");
    const codeEl = document.getElementById("auth-user-code");
    const startBtn = document.getElementById("auth-start-btn");

    if (startBtn) startBtn.disabled = true;
    if (statusText) statusText.textContent = "正在请求 Google / YouTube 授权码…";
    try {
      const dto = await callBackend("auth_start_login");
      state.authDeviceCode = dto.device_code;
      state.authPollInterval = Math.max(2, dto.interval || 5);
      if (urlLink) {
        urlLink.href = dto.verification_url;
        urlLink.textContent = dto.verification_url;
      }
      if (codeEl) codeEl.textContent = dto.user_code;
      if (signedOutBox) signedOutBox.hidden = true;
      if (signedInBox) signedInBox.hidden = true;
      if (pendingBox) pendingBox.hidden = false;
      const msg = `请在浏览器打开激活页面并输入授权码：${dto.user_code}，完成后会自动登录。`;
      if (statusText) statusText.textContent = msg;
      announce(msg);
      scheduleAuthPoll(state.authPollInterval);
    } catch (err) {
      const msg = `启动登录失败：${err}`;
      if (statusText) statusText.textContent = msg;
      announce(msg);
    } finally {
      if (startBtn) startBtn.disabled = false;
    }
  }

  async function cancelAuthLogin() {
    stopAuthPolling();
    const statusText = document.getElementById("auth-status-text");
    renderAuthStatus({ signed_in: false });
    const msg = "已取消登录。";
    if (statusText) statusText.textContent = msg;
    announce(msg);
  }

  async function logoutAuth() {
    stopAuthPolling();
    try {
      const info = await callBackend("auth_logout");
      renderAuthStatus(info);
      announce("已退出登录。");
    } catch (err) {
      const statusText = document.getElementById("auth-status-text");
      const msg = `退出登录失败：${err}`;
      if (statusText) statusText.textContent = msg;
      announce(msg);
    }
  }

  function populateSettingsForm() {
    const s = state.settings;
    document.getElementById("set-lang").value = s.app_language || "zh-CN";
    document.getElementById("set-audio-only").checked = !!s.audio_only;
    document.getElementById("set-captions").checked = !!s.captions_enabled;
    document.getElementById("set-sponsorblock").checked = !!s.sponsorblock;
    document.getElementById("set-dearrow").checked = !!s.dearrow_titles;
    document.getElementById("set-ryd").checked = !!s.ryd;
    document.getElementById("set-resume").checked = !!s.resume_playback;
    document.getElementById("set-seek-step").value = s.seek_step || 10;
    document.getElementById("set-quality").value = String(s.default_quality ?? 720);
    document.getElementById("set-proxy").value = s.proxy || "";
  }

  function seekRelative(delta) {
    if (!state.mediaEl) return;
    const next = Math.max(0, (state.mediaEl.currentTime || 0) + delta);
    state.mediaEl.currentTime = next;
    updateSeekSlider();
    announce(`${delta >= 0 ? "前进" : "后退"} ${Math.abs(delta)} 秒，当前 ${formatSpokenTime(next)}`);
  }

  function togglePlayPause() {
    if (!state.mediaEl) return;
    if (state.mediaEl.paused) state.mediaEl.play().catch((err) => {
      setMediaStatus(`播放调用失败：${err}`);
      announce(`播放失败：${err}`);
    });
    else state.mediaEl.pause();
  }

  function toggleMute() {
    if (!state.mediaEl) return;
    state.mediaEl.muted = !state.mediaEl.muted;
    document.getElementById("mute-btn").setAttribute("aria-pressed", String(state.mediaEl.muted));
    announce(state.mediaEl.muted ? "已静音" : "已取消静音");
  }

  function toggleAudioOnly() {
    state.settings.audio_only = !state.settings.audio_only;
    callBackend("update_settings", { patch: { audio_only: state.settings.audio_only } }).catch(() => {});
    const btn = document.getElementById("audio-only-btn");
    btn.setAttribute("aria-pressed", String(state.settings.audio_only));
    announce(state.settings.audio_only ? "已切换到仅音频模式" : "已切换到视频模式");
    if (state.currentVideo) {
      const pos = state.mediaEl ? state.mediaEl.currentTime : 0;
      const shouldResumePlay = state.mediaEl ? (!state.mediaEl.paused || state.mediaEl.readyState < 2) : true;
      buildMediaElement(state.currentVideo, { autoplay: shouldResumePlay });
      if (state.mediaEl && pos > 0) {
        state.mediaEl.addEventListener(
          "loadedmetadata",
          () => {
            state.mediaEl.currentTime = pos;
          },
          { once: true }
        );
      }
    }
  }

  function toggleCaptions() {
    state.settings.captions_enabled = !state.settings.captions_enabled;
    const select = document.getElementById("caption-select");
    if (state.settings.captions_enabled && select.value === "" && select.options.length > 1) {
      select.value = "0";
    }
    applyCaptionSelection();
    callBackend("update_settings", { patch: { captions_enabled: state.settings.captions_enabled } }).catch(() => {});
    announce(state.settings.captions_enabled ? "字幕已开启" : "字幕已关闭");
  }


  const DOWNLOAD_FORMAT_LABELS = {
    audio: "仅音频",
    "1080": "1080p",
    "720": "720p",
    "480": "480p",
    best: "最高画质",
    mp4: "MP4 1080p",
    "mp4-720": "MP4 720p",
    "mp4-480": "MP4 480p",
    "mp4-360": "MP4 360p",
    txt: "文稿 .txt",
    srt: "字幕 .srt",
  };

  function formatDownloadStatusLabel(status) {
    switch (status) {
      case "queued": return "等待中";
      case "running": return "下载中";
      case "done": return "已完成";
      case "failed": return "失败";
      case "cancelled": return "已取消";
      default: return status || "";
    }
  }

  function stopDownloadsPoll() {
    if (state.downloadsPollTimer) {
      clearTimeout(state.downloadsPollTimer);
      state.downloadsPollTimer = null;
    }
  }

  function scheduleDownloadsPoll(force = false) {
    stopDownloadsPoll();
    if (force || state.currentView === "downloads" || state.downloadsHasActive || state.toolsBusy) {
      state.downloadsPollTimer = setTimeout(async () => {
        await refreshDownloadsView();
        if (state.currentView === "downloads" || state.downloadsHasActive || state.toolsBusy) {
          scheduleDownloadsPoll(false);
        } else {
          stopDownloadsPoll();
        }
      }, 1500);
    }
  }

  function renderDownloadToolsStatus(dto) {
    const statusEl = document.getElementById("download-tools-status");
    const ytdlpBtn = document.getElementById("install-ytdlp-btn");
    const ffmpegBtn = document.getElementById("install-ffmpeg-btn");
    if (!statusEl || !dto) return;

    const describeTool = (name, t) => {
      if (t.fetching) {
        return t.unpacking ? `${name}：正在解压…` : `${name}：正在下载 ${t.progress || 0}%…`;
      }
      if (t.installed) return `${name}：已就绪（${t.path}）`;
      if (t.error) return `${name}：安装失败（${t.error}）`;
      return `${name}：未安装（约 ${t.size_hint}）`;
    };

    statusEl.textContent = `${describeTool("yt-dlp", dto.ytdlp)} ｜ ${describeTool("ffmpeg", dto.ffmpeg)} ｜ 下载目录：${dto.download_dir}`;
    state.toolsBusy = !!(dto.ytdlp.fetching || dto.ffmpeg.fetching);

    if (ytdlpBtn) {
      ytdlpBtn.disabled = !!dto.ytdlp.fetching;
      ytdlpBtn.textContent = dto.ytdlp.installed
        ? "重新安装 / 更新 yt-dlp"
        : `安装 yt-dlp（${dto.ytdlp.size_hint}）`;
    }
    if (ffmpegBtn) {
      ffmpegBtn.disabled = !!dto.ffmpeg.fetching;
      ffmpegBtn.textContent = dto.ffmpeg.installed
        ? "重新安装 / 更新 ffmpeg"
        : `安装 ffmpeg（${dto.ffmpeg.size_hint}）`;
    }
  }

  function renderDownloadsList(jobs) {
    const ul = document.getElementById("downloads-list");
    const statusEl = document.getElementById("downloads-status");
    if (!ul) return;
    ul.innerHTML = "";
    const list = Array.isArray(jobs) ? jobs : [];
    state.downloadsHasActive = list.some((j) => j.status === "queued" || j.status === "running");

    if (list.length === 0) {
      const li = document.createElement("li");
      li.className = "status-text";
      li.textContent = "暂无下载任务。";
      ul.appendChild(li);
      if (statusEl) statusEl.textContent = "";
      return;
    }

    const activeCount = list.filter((j) => j.status === "queued" || j.status === "running").length;
    if (statusEl) {
      statusEl.textContent = activeCount > 0
        ? `共 ${list.length} 个任务，其中 ${activeCount} 个正在进行。`
        : `共 ${list.length} 个下载记录。`;
    }

    for (const j of list) {
      const li = document.createElement("li");
      li.className = "video-item";

      const title = document.createElement("div");
      title.className = "video-title";
      title.textContent = j.title || j.video_id;

      const fmtLabel = DOWNLOAD_FORMAT_LABELS[j.format] || j.format;
      const pct = Math.round(Number(j.progress) || 0);
      const meta = document.createElement("div");
      meta.className = "video-meta";
      const parts = [fmtLabel, formatDownloadStatusLabel(j.status)];
      if (j.status === "running") parts.push(`${pct}%`);
      if (j.detail && j.detail !== formatDownloadStatusLabel(j.status)) parts.push(j.detail);
      if (j.channel) parts.push(j.channel);
      meta.textContent = parts.join(" · ");

      li.append(title, meta);

      if (j.status === "running" || j.status === "queued") {
        const prog = document.createElement("progress");
        prog.className = "download-progress";
        prog.max = 100;
        prog.value = pct;
        prog.setAttribute("aria-label", `${j.title} 下载进度 ${pct}%`);
        li.appendChild(prog);
      }

      if (j.status === "failed" && j.error) {
        const errEl = document.createElement("div");
        errEl.className = "status-text";
        errEl.textContent = `错误：${j.error}`;
        li.appendChild(errEl);
      }

      const actions = document.createElement("div");
      actions.className = "download-job-actions";

      if (j.status === "queued" || j.status === "running") {
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.textContent = "取消";
        cancelBtn.addEventListener("click", async () => {
          try {
            await callBackend("cancel_download", { id: j.id });
            announce(`已请求取消：${j.title}`);
            refreshDownloadsView();
          } catch (err) {
            announce(`取消失败：${err}`);
          }
        });
        actions.appendChild(cancelBtn);
      } else {
        if (j.status === "done" && j.path) {
          const openBtn = document.createElement("button");
          openBtn.type = "button";
          openBtn.textContent = "打开所在目录";
          openBtn.addEventListener("click", async () => {
            try {
              await callBackend("open_download_folder", { path: j.path });
            } catch (err) {
              announce(`打开目录失败：${err}`);
            }
          });
          actions.appendChild(openBtn);
        }
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.textContent = "移除";
        removeBtn.addEventListener("click", async () => {
          try {
            await callBackend("remove_download", { id: j.id });
            announce(`已移除记录：${j.title}`);
            refreshDownloadsView();
          } catch (err) {
            announce(`移除失败：${err}`);
          }
        });
        actions.appendChild(removeBtn);
      }

      li.appendChild(actions);
      ul.appendChild(li);
    }
  }

  async function refreshDownloadsView() {
    try {
      const [tools, jobs] = await Promise.all([
        callBackend("get_download_tools_status"),
        callBackend("list_downloads"),
      ]);
      renderDownloadToolsStatus(tools);
      renderDownloadsList(jobs);
    } catch (err) {
      const statusEl = document.getElementById("download-tools-status");
      if (statusEl) statusEl.textContent = `获取下载状态失败：${err}`;
    }
  }

  async function triggerInstallTool(tool) {
    const label = tool === "ytdlp" ? "yt-dlp" : "ffmpeg";
    try {
      const dto = await callBackend("install_download_tool", { tool });
      renderDownloadToolsStatus(dto);
      announce(`已开始下载安装 ${label}，完成后状态会自动更新。`);
      scheduleDownloadsPoll(true);
    } catch (err) {
      announce(`安装 ${label} 失败：${err}`);
    }
  }

  async function startDownloadFromUI({ videoId, title, channel, format, statusElId }) {
    const statusEl = document.getElementById(statusElId);
    if (!videoId) {
      const msg = "当前没有可下载的视频或曲目。";
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.textContent = msg;
      }
      announce(msg);
      return;
    }
    const fmtLabel = DOWNLOAD_FORMAT_LABELS[format] || format;
    try {
      await callBackend("start_download", {
        videoId,
        title: title || videoId,
        channel: channel || "",
        format,
      });
      const msg = `已加入下载队列：${title || videoId}（${fmtLabel}）。可在“下载”页查看进度。`;
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.textContent = msg;
      }
      announce(msg);
      state.downloadsHasActive = true;
      scheduleDownloadsPoll(false);
    } catch (err) {
      const msg = `创建下载任务失败：${err}`;
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.textContent = msg;
      }
      announce(msg);
    }
  }

  function bindEvents() {
    document.getElementById("search-form").addEventListener("submit", (e) => {
      e.preventDefault();
      doSearch(document.getElementById("search-input").value, false);
    });

    document.getElementById("refresh-btn").addEventListener("click", loadHome);
    document.getElementById("load-more-btn").addEventListener("click", () => {
      doSearch(state.searchQuery, true);
    });

    document.getElementById("nav-home").addEventListener("click", loadHome);
    document.getElementById("nav-shorts").addEventListener("click", openShorts);
    document.getElementById("nav-music").addEventListener("click", openMusic);
    document.getElementById("nav-subs").addEventListener("click", loadSubscriptions);
    document.getElementById("nav-history").addEventListener("click", loadHistory);
    document.getElementById("nav-downloads").addEventListener("click", () => {
      setView("downloads");
    });
    document.getElementById("nav-settings").addEventListener("click", () => {
      populateSettingsForm();
      refreshAuthStatus();
      setView("settings");
    });

    // Channel view events
    document.getElementById("channel-back-btn").addEventListener("click", returnFromChannel);
    document.getElementById("channel-load-more-btn").addEventListener("click", () => {
      if (state.channel.id && state.channel.continuation) {
        loadChannelData(state.channel.id, null, true);
      }
    });
    document.getElementById("channel-sub-btn").addEventListener("click", async () => {
      const info = state.channel.info;
      if (!info || !info.id) return;
      if (info.is_subscribed) {
        await callBackend("unsubscribe", { channelId: info.id });
        info.is_subscribed = false;
        announce(`已取消订阅 ${info.name}`);
      } else {
        await callBackend("subscribe", { channelId: info.id, name: info.name, avatar: info.avatar || null });
        info.is_subscribed = true;
        announce(`已订阅 ${info.name}`);
      }
      syncChannelSubButton();
    });
    document.getElementById("watch-channel-btn").addEventListener("click", () => {
      if (state.currentVideo && state.currentVideo.channel_id) {
        openChannel(state.currentVideo.channel_id, state.currentVideo.author || "");
      }
    });

    // Shorts view events
    document.getElementById("shorts-refresh-btn").addEventListener("click", () => loadShortsFeed(false));
    document.getElementById("shorts-load-more-btn").addEventListener("click", () => loadShortsFeed(true));
    document.getElementById("shorts-play-pause-btn").addEventListener("click", () => {
      const el = state.shorts.mediaEl;
      if (!el) return;
      if (el.paused) el.play().catch(() => {});
      else el.pause();
    });
    document.getElementById("shorts-mute-btn").addEventListener("click", () => {
      const el = state.shorts.mediaEl;
      if (!el) return;
      el.muted = !el.muted;
      document.getElementById("shorts-mute-btn").setAttribute("aria-pressed", String(el.muted));
      announce(el.muted ? "短视频已静音" : "短视频已取消静音");
    });
    document.getElementById("shorts-prev-btn").addEventListener("click", prevShort);
    document.getElementById("shorts-next-btn").addEventListener("click", nextShort);
    document.getElementById("shorts-auto-advance-btn").addEventListener("click", () => {
      state.shorts.autoAdvance = !state.shorts.autoAdvance;
      const btn = document.getElementById("shorts-auto-advance-btn");
      btn.setAttribute("aria-pressed", String(state.shorts.autoAdvance));
      btn.textContent = state.shorts.autoAdvance ? "播完自动下一条：开" : "播完自动下一条：关";
      announce(btn.textContent);
    });
    document.getElementById("shorts-sub-btn").addEventListener("click", async () => {
      const info = state.shorts.currentInfo;
      if (!info || !info.channel_id) return;
      if (info.is_subscribed) {
        await callBackend("unsubscribe", { channelId: info.channel_id });
        info.is_subscribed = false;
        announce(`已取消订阅 ${info.author}`);
      } else {
        await callBackend("subscribe", { channelId: info.channel_id, name: info.author, avatar: null });
        info.is_subscribed = true;
        announce(`已订阅 ${info.author}`);
      }
      syncShortsSubButton();
    });
    document.getElementById("shorts-open-watch-btn").addEventListener("click", () => {
      const cur = state.shorts.items[state.shorts.index];
      if (cur) {
        recordLastOpened("shorts", cur.id, state.shorts.index);
        openVideo(cur.id);
      }
    });

    // Music view events
    document.getElementById("music-refresh-btn").addEventListener("click", loadMusicRecommendations);
    document.getElementById("music-search-form").addEventListener("submit", (e) => {
      e.preventDefault();
      searchMusic(document.getElementById("music-search-input").value, false);
    });
    document.getElementById("music-load-more-btn").addEventListener("click", () => {
      searchMusic(state.music.query, true);
    });
    document.getElementById("music-prev-btn").addEventListener("click", prevMusic);
    document.getElementById("music-next-btn").addEventListener("click", nextMusic);
    document.getElementById("music-play-pause-btn").addEventListener("click", () => {
      const el = state.music.mediaEl;
      if (!el) return;
      if (el.paused) el.play().catch(() => {});
      else el.pause();
    });
    document.getElementById("music-mute-btn").addEventListener("click", () => {
      const el = state.music.mediaEl;
      if (!el) return;
      el.muted = !el.muted;
      document.getElementById("music-mute-btn").setAttribute("aria-pressed", String(el.muted));
      announce(el.muted ? "音乐已静音" : "音乐已取消静音");
    });
    document.getElementById("music-open-watch-btn").addEventListener("click", () => {
      const cur = state.music.items[state.music.index];
      if (cur) {
        recordLastOpened("music", cur.id, state.music.index);
        openVideo(cur.id);
      }
    });

    const subsSourceSelect = document.getElementById("subs-source-select");
    if (subsSourceSelect) {
      subsSourceSelect.addEventListener("change", (e) => {
        const val = e.target.value;
        if (val === "account" && !state.authSignedIn) {
          e.target.value = "local";
          state.subsSource = "local";
          syncSubsSourceControls(false, "local", "请先在设置中登录 Google / YouTube 账号后查看云端订阅。");
          announce("请先登录账号后查看云端订阅。");
          return;
        }
        state.subsSource = val;
        if (state.subsTab === "manage") loadSubscriptionsManage();
        else loadSubscriptionFeed(false);
      });
    }
    document.getElementById("watch-download-btn").addEventListener("click", () => {
      if (!state.currentVideo) return;
      const fmt = document.getElementById("watch-download-format").value || "1080";
      startDownloadFromUI({
        videoId: state.currentVideo.id,
        title: state.currentVideo.title,
        channel: state.currentVideo.author || "",
        format: fmt,
        statusElId: "watch-download-status",
      });
    });
    document.getElementById("music-download-btn").addEventListener("click", () => {
      const cur = state.music.items[state.music.index];
      const info = state.music.currentInfo;
      const videoId = (info && info.id) || (cur && cur.id) || "";
      const title = (info && info.title) || (cur && cur.title) || "";
      const channel = (info && info.author) || (cur && cur.channel_name) || "";
      const fmt = document.getElementById("music-download-format").value || "audio";
      startDownloadFromUI({
        videoId,
        title,
        channel,
        format: fmt,
        statusElId: "music-download-status",
      });
    });
    document.getElementById("install-ytdlp-btn").addEventListener("click", () => triggerInstallTool("ytdlp"));
    document.getElementById("install-ffmpeg-btn").addEventListener("click", () => triggerInstallTool("ffmpeg"));
    document.getElementById("refresh-downloads-btn").addEventListener("click", refreshDownloadsView);
    document.getElementById("open-downloads-dir-btn").addEventListener("click", async () => {
      try {
        await callBackend("open_download_folder", { path: null });
      } catch (err) {
        announce(`打开下载文件夹失败：${err}`);
      }
    });
    document.getElementById("subs-tab-feed").addEventListener("click", () => switchSubsTab("feed", { load: true }));
    document.getElementById("subs-tab-manage").addEventListener("click", () => switchSubsTab("manage", { load: true }));
    document.getElementById("subs-feed-refresh-btn").addEventListener("click", () => loadSubscriptionFeed(true));
    document.getElementById("import-sub-btn").addEventListener("click", handleImportSubscriptions);
    document.getElementById("auth-start-btn").addEventListener("click", startAuthLogin);
    document.getElementById("auth-cancel-btn").addEventListener("click", cancelAuthLogin);
    document.getElementById("auth-logout-btn").addEventListener("click", logoutAuth);
    document.getElementById("auth-copy-url-btn").addEventListener("click", () => {
      const link = document.getElementById("auth-url-link");
      if (link && link.href) copyText(link.href, "激活链接");
    });
    document.getElementById("auth-copy-code-btn").addEventListener("click", () => {
      const code = document.getElementById("auth-user-code");
      if (code && code.textContent) copyText(code.textContent.trim(), "授权码");
    });

    document.getElementById("back-btn").addEventListener("click", returnFromWatch);

    document.getElementById("sub-toggle-btn").addEventListener("click", async () => {
      if (!state.currentVideo) return;
      const v = state.currentVideo;
      const btn = document.getElementById("sub-toggle-btn");
      if (v.is_subscribed) {
        await callBackend("unsubscribe", { channelId: v.channel_id });
        v.is_subscribed = false;
        btn.setAttribute("aria-pressed", "false");
        btn.textContent = "订阅频道";
        announce(`已取消订阅 ${v.author}`);
      } else {
        await callBackend("subscribe", { channelId: v.channel_id, name: v.author, avatar: null });
        v.is_subscribed = true;
        btn.setAttribute("aria-pressed", "true");
        btn.textContent = "已订阅";
        announce(`已订阅 ${v.author}`);
      }
    });

    document.getElementById("audio-only-btn").addEventListener("click", toggleAudioOnly);
    document.getElementById("captions-toggle-btn").addEventListener("click", toggleCaptions);
    document.getElementById("caption-select").addEventListener("change", () => {
      state.settings.captions_enabled = document.getElementById("caption-select").value !== "";
      applyCaptionSelection();
    });
    document.getElementById("speed-select").addEventListener("change", (e) => {
      const rate = savePlaybackRate(parseFloat(e.target.value) || 1.0, "video");
      applyPlaybackRate(state.mediaEl, "video");
      applyPlaybackRate(state.shorts.mediaEl, "video");
      announce(`视频播放速度已设为 ${rate} 倍`);
    });
    document.getElementById("music-speed-select").addEventListener("change", (e) => {
      const rate = savePlaybackRate(parseFloat(e.target.value) || 1.0, "music");
      applyPlaybackRate(state.music.mediaEl, "music");
      announce(`音乐播放速度已设为 ${rate} 倍`);
    });

    document.getElementById("play-pause-btn").addEventListener("click", togglePlayPause);
    document.getElementById("rewind-btn").addEventListener("click", () => seekRelative(-(state.settings.seek_step || 10)));
    document.getElementById("forward-btn").addEventListener("click", () => seekRelative(state.settings.seek_step || 10));
    document.getElementById("mute-btn").addEventListener("click", toggleMute);

    document.getElementById("seek-slider").addEventListener("input", (e) => {
      if (!state.mediaEl) return;
      const val = parseFloat(e.target.value) || 0;
      state.mediaEl.currentTime = val;
      updateSeekSlider();
    });

    document.getElementById("volume-slider").addEventListener("input", (e) => {
      const pct = parseFloat(e.target.value) || 0;
      state.settings.volume = pct;
      e.target.setAttribute("aria-valuetext", `${pct}%`);
      if (state.mediaEl) state.mediaEl.volume = pct / 100;
      if (state.shorts.mediaEl) state.shorts.mediaEl.volume = pct / 100;
      if (state.music.mediaEl) state.music.mediaEl.volume = pct / 100;
    });

    document.getElementById("load-comments-btn").addEventListener("click", () => loadComments(false));
    document.getElementById("more-comments-btn").addEventListener("click", () => loadComments(true));

    document.getElementById("settings-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const patch = {
        app_language: document.getElementById("set-lang").value,
        audio_only: document.getElementById("set-audio-only").checked,
        captions_enabled: document.getElementById("set-captions").checked,
        sponsorblock: document.getElementById("set-sponsorblock").checked,
        dearrow_titles: document.getElementById("set-dearrow").checked,
        ryd: document.getElementById("set-ryd").checked,
        resume_playback: document.getElementById("set-resume").checked,
        seek_step: parseFloat(document.getElementById("set-seek-step").value) || 10,
        default_quality: parseInt(document.getElementById("set-quality").value, 10),
        proxy: document.getElementById("set-proxy").value.trim(),
      };
      try {
        state.settings = await callBackend("update_settings", { patch });
        try {
          const i18n = await callBackend("t_all");
          state.messages = (i18n && i18n.messages) || {};
        } catch (_) {}
        applyTranslations();
        document.getElementById("settings-status").textContent =
          state.settings.app_language === "en" ? "Settings saved." : "设置已保存。";
        announce(document.getElementById("settings-status").textContent);
      } catch (err) {
        document.getElementById("settings-status").textContent = `保存失败：${err}`;
      }
    });

    document.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (e.key === "/" && !typing) {
        e.preventDefault();
        document.getElementById("search-input").focus();
        return;
      }
      if (e.key === "Escape") {
        if (state.currentView === "watch") {
          e.preventDefault();
          returnFromWatch();
          return;
        }
        if (state.currentView === "channel") {
          e.preventDefault();
          returnFromChannel();
          return;
        }
      }
      if (typing) return;

      if (state.currentView === "shorts") {
        if (e.key === " ") {
          e.preventDefault();
          const el = state.shorts.mediaEl;
          if (el) {
            if (el.paused) el.play().catch(() => {});
            else el.pause();
          }
        } else if (e.key === "j" || e.key === "J") {
          e.preventDefault();
          nextShort();
        } else if (e.key === "k" || e.key === "K") {
          e.preventDefault();
          prevShort();
        } else if (e.key === "m" || e.key === "M") {
          e.preventDefault();
          const el = state.shorts.mediaEl;
          if (el) {
            el.muted = !el.muted;
            document.getElementById("shorts-mute-btn").setAttribute("aria-pressed", String(el.muted));
            announce(el.muted ? "短视频已静音" : "短视频已取消静音");
          }
        }
        return;
      }

      if (state.currentView === "music") {
        if (e.key === " ") {
          e.preventDefault();
          const el = state.music.mediaEl;
          if (el) {
            if (el.paused) el.play().catch(() => {});
            else el.pause();
          }
        } else if (e.key === "m" || e.key === "M") {
          e.preventDefault();
          const el = state.music.mediaEl;
          if (el) {
            el.muted = !el.muted;
            document.getElementById("music-mute-btn").setAttribute("aria-pressed", String(el.muted));
            announce(el.muted ? "音乐已静音" : "音乐已取消静音");
          }
        }
        return;
      }

      if (state.currentView !== "watch") return;

      const step = state.settings.seek_step || 10;
      if (e.key === " " || e.key === "k" || e.key === "K") {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === "j" || e.key === "J" || e.key === "ArrowLeft") {
        e.preventDefault();
        seekRelative(-step);
      } else if (e.key === "l" || e.key === "L" || e.key === "ArrowRight") {
        e.preventDefault();
        seekRelative(step);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const pct = Math.min(100, (state.settings.volume ?? 100) + 5);
        state.settings.volume = pct;
        if (state.mediaEl) state.mediaEl.volume = pct / 100;
        const vs = document.getElementById("volume-slider");
        vs.value = pct;
        vs.setAttribute("aria-valuetext", `${pct}%`);
        announce(`音量 ${pct}%`);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const pct = Math.max(0, (state.settings.volume ?? 100) - 5);
        state.settings.volume = pct;
        if (state.mediaEl) state.mediaEl.volume = pct / 100;
        const vs = document.getElementById("volume-slider");
        vs.value = pct;
        vs.setAttribute("aria-valuetext", `${pct}%`);
        announce(`音量 ${pct}%`);
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        toggleMute();
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        toggleCaptions();
      } else if (e.key === "a" || e.key === "A") {
        e.preventDefault();
        toggleAudioOnly();
      }
    });
  }

  async function init() {
    state.videoPlaybackRate = loadSavedPlaybackRate("video");
    state.musicPlaybackRate = loadSavedPlaybackRate("music");
    syncSpeedControl();
    bindEvents();
    try {
      const [settings, i18n] = await Promise.all([
        callBackend("get_settings"),
        callBackend("t_all"),
      ]);
      state.settings = { ...state.settings, ...settings };
      state.messages = (i18n && i18n.messages) || {};
      populateSettingsForm();
      applyTranslations();
      refreshAuthStatus();
    } catch (err) {
      announce(`初始化提示：${err}`);
    }
    loadHome();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
