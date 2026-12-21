(() => {
  const isTopWindow = window.top === window.self;
  let playbackHotkeyTriggered = false;
  let suppressAltMenuFocus = false;

  function handleAltPlaybackKeyDown(e, executeCommand) {
    if (!document.querySelector('video')) return false;
    const isAltC = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyC';
    const isAltSpace = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'Space';
    if (!isAltC && !isAltSpace) return false;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    suppressAltMenuFocus = true;
    if (!playbackHotkeyTriggered) {
      playbackHotkeyTriggered = true;
      executeCommand();
    }
    return true;
  }

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' || e.code === 'KeyC') {
      playbackHotkeyTriggered = false;
    }

    if (!suppressAltMenuFocus || !(e.key === 'Alt' || e.code === 'AltLeft' || e.code === 'AltRight')) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    suppressAltMenuFocus = false;
  }, true);
  // ==========================================
  // 0. 擴充功能上下文防護與全域可擴充參數設定
  // ==========================================
  const DEFAULT_SETTINGS = {
    panelOpacity: 1.0,
    preferredSpeed: 1.8,
    speedStep: 0.2,
    seekStepShort: 3,
    seekStepLong: 30
  };

  let currentSettings = { ...DEFAULT_SETTINGS };

  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      panelOpacity: Math.min(1.0, Math.max(0.2, Math.round((Number(src.panelOpacity) || DEFAULT_SETTINGS.panelOpacity) * 100) / 100)),
      preferredSpeed: Math.min(16.0, Math.max(0.25, Number(src.preferredSpeed) || DEFAULT_SETTINGS.preferredSpeed)),
      speedStep: Math.min(2.0, Math.max(0.05, Number(src.speedStep) || DEFAULT_SETTINGS.speedStep)),
      seekStepShort: Math.min(60, Math.max(1, Math.round(Number(src.seekStepShort) || DEFAULT_SETTINGS.seekStepShort))),
      seekStepLong: Math.min(300, Math.max(5, Math.round(Number(src.seekStepLong) || DEFAULT_SETTINGS.seekStepLong)))
    };
  }

  function renderMarkdownWithMath(rawText) {
    const mathBlocks = [];
    const raw = String(rawText || '');
    let placeholderPrefix = '\uE000VMD_MATH_';
    while (raw.includes(placeholderPrefix)) placeholderPrefix += '\uE000';
    const escapeHtml = (value) => String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
    let text = raw.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => {
      const idx = mathBlocks.push({ tex: tex.trim(), displayMode: true }) - 1;
      return `${placeholderPrefix}${idx}\uE001`;
    });

    text = text.replace(/(?<!\\)\$([^\n$]+?)(?<!\\)\$/g, (_, tex) => {
      const idx = mathBlocks.push({ tex: tex.trim(), displayMode: false }) - 1;
      return `${placeholderPrefix}${idx}\uE001`;
    });

    let html = escapeHtml(text)
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
      .replace(/==([^=\n]+)==/g, '<mark>$1</mark>')
      .replace(/\n/g, '<br>');

    const placeholderRegex = new RegExp(`${placeholderPrefix}(\\d+)\\uE001`, 'g');
    html = html.replace(placeholderRegex, (_, idxStr) => {
      const item = mathBlocks[Number(idxStr)];
      if (!item) return '';

      const delimiter = item.displayMode ? '$$' : '$';
      if (typeof katex === 'undefined') {
        return escapeHtml(delimiter + item.tex + delimiter);
      }

      try {
        return katex.renderToString(item.tex, {
          displayMode: item.displayMode,
          throwOnError: false
        });
      } catch (err) {
        const message = escapeHtml(err && err.message ? err.message : 'KaTeX 渲染失敗');
        return `<span style="color:#f87171;" title="${message}">${escapeHtml(delimiter + item.tex + delimiter)}</span>`;
      }
    });

    return html;
  }

  function isExtensionContextValid() {
    try {
      return Boolean(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
    } catch (e) {
      return false;
    }
  }

  function safeStorageGet(keys, callback) {
    if (!isExtensionContextValid()) return;
    try {
      chrome.storage.local.get(keys, (res) => {
        if (!isExtensionContextValid() || chrome.runtime.lastError) return;
        callback(res || {});
      });
    } catch (e) {}
  }

  function safeStorageSet(dataObj) {
    if (!isExtensionContextValid()) return;
    try {
      chrome.storage.local.set(dataObj, () => {
        void chrome.runtime?.lastError;
      });
    } catch (e) {}
  }

  // ==========================================
  // 1. 通用播放器偵測與左上角懸浮倍速標示器
  // ==========================================
  function findAllLoadedVideos() {
    const videos = Array.from(document.querySelectorAll('video'));
    const loaded = videos.filter(v => v.readyState > 0);
    return loaded.length > 0 ? loaded : videos;
  }

  function findBestVideo() {
    const videos = Array.from(document.querySelectorAll('video'));
    const youtubeMain = document.querySelector('video.html5-main-video');
    if (youtubeMain) return youtubeMain;
    const bilibiliMain = document.querySelector('.bpx-player-video-wrap video');
    if (bilibiliMain) return bilibiliMain;
    return videos.find((v) => {
      if (v.readyState <= 0 || v.offsetWidth <= 0 || v.offsetHeight <= 0 || v.getClientRects().length === 0) {
        return false;
      }
      const style = window.getComputedStyle(v);
      return style.display !== 'none' && style.visibility !== 'hidden';
    }) || null;
  }

  const speedBadge = document.createElement('div');
  speedBadge.id = 'vmd-speed-badge';
  speedBadge.className = 'vmd-hidden';
  speedBadge.textContent = '1.00';

  let trackedVideo = null;
  let transientStatusText = '';
  let transientTimer = null;
  let savedMarkerSeconds = null;

  function formatSecondsMMSS(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function showTransientStatus(msg) {
    transientStatusText = msg;
    updateSpeedBadgeDisplay();
    if (transientTimer) clearTimeout(transientTimer);
    transientTimer = setTimeout(() => {
      transientStatusText = '';
      updateSpeedBadgeDisplay();
    }, 1300);
  }

  function updateSpeedBadgeDisplay() {
    if (!trackedVideo) {
      speedBadge.classList.add('vmd-hidden');
      return;
    }
    const rateStr = trackedVideo.playbackRate.toFixed(2);
    speedBadge.textContent = transientStatusText ? (rateStr + '  |  ' + transientStatusText) : rateStr;
  }

  function syncSpeedBadgePosition() {
    const v = findBestVideo();
    if (!v || v.offsetWidth < 120 || v.offsetHeight < 80) {
      trackedVideo = null;
      speedBadge.classList.add('vmd-hidden');
      return;
    }

    const hostParent = document.fullscreenElement || document.body;
    if (speedBadge.parentElement !== hostParent && hostParent) {
      hostParent.appendChild(speedBadge);
    }

    if (trackedVideo !== v) {
      if (trackedVideo) {
        trackedVideo.removeEventListener('ratechange', updateSpeedBadgeDisplay);
      }
      trackedVideo = v;
      trackedVideo.addEventListener('ratechange', updateSpeedBadgeDisplay);
      updateSpeedBadgeDisplay();
    }

    const rect = v.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || rect.bottom < 0 || rect.top > window.innerHeight) {
      speedBadge.classList.add('vmd-hidden');
      return;
    }

    speedBadge.style.left = Math.max(8, rect.left + 14) + 'px';
    speedBadge.style.top = Math.max(8, rect.top + 14) + 'px';
    speedBadge.classList.remove('vmd-hidden');
  }

  setInterval(syncSpeedBadgePosition, 250);
  window.addEventListener('scroll', syncSpeedBadgePosition, { passive: true, capture: true });
  window.addEventListener('resize', syncSpeedBadgePosition, { passive: true });
  document.addEventListener('fullscreenchange', syncSpeedBadgePosition);

  function executeVideoCommand(cmd, overrideSettings = null) {
    const cfg = overrideSettings ? normalizeSettings(overrideSettings) : currentSettings;
    const primaryVideo = findBestVideo();
    const allVideos = findAllLoadedVideos();
    if (!primaryVideo && allVideos.length === 0) return false;

    switch (cmd) {
      case 'TOGGLE_PLAY': {
        if (primaryVideo) {
          if (primaryVideo.paused) {
            primaryVideo.play().catch(() => {});
            showTransientStatus('播放');
          } else {
            primaryVideo.pause();
            showTransientStatus('暫停');
          }
        }
        return true;
      }
      case 'DEC_SPEED': {
        const baseRate = primaryVideo ? primaryVideo.playbackRate : allVideos[0].playbackRate;
        const next = Math.max(0.1, +(baseRate - cfg.speedStep).toFixed(2));
        allVideos.forEach(v => { v.playbackRate = next; });
        updateSpeedBadgeDisplay();
        return true;
      }
      case 'INC_SPEED': {
        const baseRate = primaryVideo ? primaryVideo.playbackRate : allVideos[0].playbackRate;
        const next = Math.min(16.0, +(baseRate + cfg.speedStep).toFixed(2));
        allVideos.forEach(v => { v.playbackRate = next; });
        updateSpeedBadgeDisplay();
        return true;
      }
      case 'RESET_SPEED': {
        allVideos.forEach(v => { v.playbackRate = 1.0; });
        showTransientStatus('重設 1.00');
        return true;
      }
      case 'PREF_SPEED': {
        const baseRate = primaryVideo ? primaryVideo.playbackRate : allVideos[0].playbackRate;
        const targetPref = cfg.preferredSpeed;
        const next = Math.abs(baseRate - targetPref) < 0.01 ? 1.0 : targetPref;
        allVideos.forEach(v => { v.playbackRate = next; });
        updateSpeedBadgeDisplay();
        return true;
      }
      case 'REWIND_SHORT': {
        const step = cfg.seekStepShort;
        if (primaryVideo) primaryVideo.currentTime = Math.max(0, primaryVideo.currentTime - step);
        showTransientStatus('-' + step + 's');
        return true;
      }
      case 'ADVANCE_SHORT': {
        const step = cfg.seekStepShort;
        if (primaryVideo) {
          const maxT = isFinite(primaryVideo.duration) ? primaryVideo.duration : Infinity;
          primaryVideo.currentTime = Math.min(maxT, primaryVideo.currentTime + step);
        }
        showTransientStatus('+' + step + 's');
        return true;
      }
      case 'REWIND_LONG': {
        const step = cfg.seekStepLong;
        if (primaryVideo) primaryVideo.currentTime = Math.max(0, primaryVideo.currentTime - step);
        showTransientStatus('-' + step + 's');
        return true;
      }
      case 'ADVANCE_LONG': {
        const step = cfg.seekStepLong;
        if (primaryVideo) {
          const maxT = isFinite(primaryVideo.duration) ? primaryVideo.duration : Infinity;
          primaryVideo.currentTime = Math.min(maxT, primaryVideo.currentTime + step);
        }
        showTransientStatus('+' + step + 's');
        return true;
      }
      case 'SET_MARKER': {
        if (primaryVideo) {
          savedMarkerSeconds = primaryVideo.currentTime;
          showTransientStatus('M: ' + formatSecondsMMSS(savedMarkerSeconds));
        }
        return true;
      }
      case 'JUMP_MARKER': {
        if (primaryVideo && savedMarkerSeconds !== null) {
          primaryVideo.currentTime = savedMarkerSeconds;
          showTransientStatus('→ ' + formatSecondsMMSS(savedMarkerSeconds));
        } else {
          showTransientStatus('無標記');
        }
        return true;
      }
    }
    return false;
  }

  function matchVideoShortcutCommand(e) {
    if (!document.querySelector('video')) return null;
    if (!e.altKey || e.ctrlKey || e.metaKey) return null;
    const code = e.code;
    const keyLower = (e.key || '').toLowerCase();

    if (e.shiftKey) {
      if (code === 'Digit3') return 'JUMP_MARKER';
      return null;
    }

    if (code === 'KeyC' || code === 'Space' || e.key === ' ') return 'TOGGLE_PLAY';
    if (code === 'ArrowLeft' || e.key === 'ArrowLeft') return 'REWIND_SHORT';
    if (code === 'ArrowRight' || e.key === 'ArrowRight') return 'ADVANCE_SHORT';
    if (code === 'KeyS' || keyLower === 's') return 'DEC_SPEED';
    if (code === 'KeyW' || keyLower === 'w') return 'INC_SPEED';
    if (code === 'KeyA' || keyLower === 'a') return 'REWIND_LONG';
    if (code === 'KeyD' || keyLower === 'd') return 'ADVANCE_LONG';
    if (code === 'KeyR' || keyLower === 'r') return 'RESET_SPEED';
    if (code === 'KeyE' || keyLower === 'e') return 'PREF_SPEED';
    if (code === 'Digit3') return 'SET_MARKER';
    return null;
  }

  if (!isTopWindow) {
    safeStorageGet(['vmd_settings'], (res) => {
      if (res.vmd_settings) currentSettings = normalizeSettings(res.vmd_settings);
    });

    if (isExtensionContextValid()) {
      try {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === 'local' && changes.vmd_settings) {
            currentSettings = normalizeSettings(changes.vmd_settings.newValue);
          }
        });
      } catch (e) {}
    }

window.addEventListener('keydown', (e) => {
      if (handleAltPlaybackKeyDown(e, () => executeVideoCommand('TOGGLE_PLAY'))) return;
      if (e.altKey && e.code === 'KeyX') {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.top.postMessage({ type: 'VMD_TOGGLE_PANEL' }, '*');
        return;
      }
      const cmd = matchVideoShortcutCommand(e);
      if (cmd) {
        e.preventDefault();
        e.stopImmediatePropagation();
        executeVideoCommand(cmd);
      }
    }, true);

    window.addEventListener('message', (e) => {
      if (!e.data || typeof e.data !== 'object') return;
      if (e.data.type === 'VMD_QUERY_TIME') {
        const video = findBestVideo();
        if (video && video.readyState > 0) {
          window.top.postMessage({
            type: 'VMD_REPORT_TIME',
            seconds: Math.floor(video.currentTime),
            requestId: e.data.requestId
          }, '*');
        }
      } else if (e.data.type === 'VMD_SEEK_TIME') {
        const video = findBestVideo();
        if (video) {
          video.currentTime = e.data.seconds;
          if (video.paused) video.play().catch(() => {});
        }
      } else if (e.data.type === 'VMD_VIDEO_CMD') {
        executeVideoCommand(e.data.cmd, e.data.settings);
      }
    });
    return;
  }

  // ==========================================
  // 2. 頂層視窗 UI 建立（筆記面板 + 設定視圖 + 幫助視圖 + 懸浮註腳框）
  // ==========================================
  if (document.getElementById('vmd-panel')) return;

  if (!document.getElementById('vmd-ext-dynamic-style')) {
    const dynStyle = document.createElement('style');
    dynStyle.id = 'vmd-ext-dynamic-style';
    dynStyle.textContent = `
      #vmd-settings-view {
        flex: 1;
        overflow-y: auto;
        padding: 12px 14px 18px;
        color: #e4e4e7;
        font-size: 13px;
        line-height: 1.5;
      }
      .vmd-setting-group {
        background: rgba(38, 36, 44, 0.72);
        border: 1px solid rgba(161, 161, 170, 0.18);
        border-radius: 8px;
        padding: 11px 12px;
        margin-bottom: 11px;
      }
      .vmd-setting-group-title {
        font-size: 12px;
        font-weight: 600;
        color: #a78bfa;
        letter-spacing: 0.03em;
        margin-bottom: 10px;
      }
      .vmd-setting-row {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 7px 0;
        border-bottom: 1px solid rgba(161, 161, 170, 0.1);
      }
      .vmd-setting-row:last-child {
        border-bottom: none;
        padding-bottom: 0;
      }
      .vmd-setting-row-inline {
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
      }
      .vmd-setting-label-wrap {
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .vmd-setting-label {
        font-weight: 500;
        color: #f4f4f5;
      }
      .vmd-setting-sub {
        font-size: 11.5px;
        color: #a1a1aa;
      }
      .vmd-setting-val-badge {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 12px;
        color: #a78bfa;
        background: rgba(167, 139, 250, 0.16);
        padding: 1px 7px;
        border-radius: 4px;
      }
      .vmd-slider {
        width: 100%;
        height: 14px;
        padding: 0;
        border-radius: 999px;
        appearance: none;
        -webkit-appearance: none;
        accent-color: #a78bfa;
        background-size: 100% 6px;
        background-repeat: no-repeat;
        background-position: center;
        cursor: pointer;
      }
      .vmd-slider::-webkit-slider-runnable-track {
        height: 6px;
        border-radius: 999px;
        background: transparent;
      }
      .vmd-slider::-webkit-slider-thumb {
        width: 14px;
        height: 14px;
        appearance: none;
        -webkit-appearance: none;
        border: 2px solid #1e1e1e;
        border-radius: 50%;
        background: #a78bfa;
        box-shadow: 0 0 0 1px rgba(167, 139, 250, 0.45);
        cursor: pointer;
      }
      .vmd-slider::-moz-range-track {
        height: 6px;
        border: 0;
        border-radius: 999px;
        background: transparent;
      }
      .vmd-slider::-moz-range-thumb {
        width: 10px;
        height: 10px;
        border: 2px solid #1e1e1e;
        border-radius: 50%;
        background: #a78bfa;
        box-shadow: 0 0 0 1px rgba(167, 139, 250, 0.45);
        cursor: pointer;
      }
      .vmd-slider:focus-visible {
        outline: 1px solid rgba(167, 139, 250, 0.45);
        outline-offset: 3px;
        border-radius: 4px;
      }
      .vmd-preset-row {
        display: flex;
        gap: 6px;
        margin-top: 2px;
      }
      .vmd-preset-btn {
        flex: 1;
        background: rgba(28, 27, 32, 0.75);
        color: #d4d4d8;
        border: 1px solid rgba(161, 161, 170, 0.25);
        border-radius: 5px;
        padding: 3px 0;
        font-size: 11.5px;
        cursor: pointer;
        transition: all 0.15s ease;
      }
      .vmd-preset-btn:hover {
        border-color: #8b5cf6;
        color: #ffffff;
      }
      .vmd-preset-btn.vmd-preset-active {
        background: rgba(167, 139, 250, 0.16);
        border-color: rgba(167, 139, 250, 0.45);
        color: #ede9fe;
        font-weight: 600;
      }
      .vmd-num-input {
        width: 72px;
        background: rgba(28, 27, 32, 0.85);
        color: #fafafa;
        border: 1px solid rgba(161, 161, 170, 0.3);
        border-radius: 5px;
        padding: 3px 7px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 12.5px;
        text-align: right;
      }
      .vmd-num-input:focus {
        outline: none;
        border-color: rgba(167, 139, 250, 0.45);
      }
    `;
    document.head.appendChild(dynStyle);
  }

  const panel = document.createElement('div');
  panel.id = 'vmd-panel';
  panel.className = 'vmd-hidden';

  panel.innerHTML =
    '<div class="vmd-header" id="vmd-drag-header">' +
      '<span id="vmd-panel-title"></span>' +
      '<div class="vmd-actions">' +
        '<button id="vmd-settings-btn" class="vmd-btn" title="調整面板透明度與播放快捷鍵參數">設定</button>' +
        '<button id="vmd-help-btn" class="vmd-btn" title="查看所有功能與完整 LaTeX 快捷鍵說明">幫助</button>' +
        '<button id="vmd-clear-btn" class="vmd-btn" title="清空內容">清空</button>' +
        '<button id="vmd-copy-btn" class="vmd-btn" title="複製 Markdown">複製</button>' +
      '</div>' +
    '</div>' +
    '<div id="vmd-workspace">' +
      '<aside id="vmd-left-sidebar" class="vmd-sidebar vmd-hidden">' +
        '<div class="vmd-sb-header vmd-sb-file-toolbar">' +
          '<button id="vmd-folder-btn" class="vmd-btn vmd-folder-btn" title="連結或切換本機資料夾"><span id="vmd-sb-folder-icon">📁</span><span id="vmd-sb-folder-name">連結資料夾</span></button>' +
          '<button id="vmd-new-file-btn" class="vmd-btn" title="在目前資料夾新增 Markdown 檔案">+ 新增</button>' +
          '<button id="vmd-folder-collapse-all" class="vmd-btn vmd-sb-toggle-all" type="button" title="全部收闔">▾</button>' +
        '</div>' +
        '<div id="vmd-file-status" class="vmd-file-status" title="同步狀態">未連結</div>' +
        '<div id="vmd-new-file-bar" class="vmd-hidden">' +
          '<input id="vmd-new-file-input" type="text" spellcheck="false" placeholder="檔名（或 子資料夾/檔名.md）..." />' +
          '<button id="vmd-new-file-confirm" class="vmd-btn vmd-active">建立</button>' +
          '<button id="vmd-new-file-cancel" class="vmd-btn">取消</button>' +
        '</div>' +
        '<input id="vmd-sb-file-search" class="vmd-sb-search" type="text" spellcheck="false" placeholder="搜尋檔名或資料夾..." />' +
        '<div id="vmd-sb-file-list" class="vmd-sb-list"></div>' +
      '</aside>' +
      '<div id="vmd-center-pane">' +
        '<div id="vmd-replace-bar" class="vmd-hidden">' +
          '<div class="vmd-replace-row">' +
            '<input id="vmd-find-input" class="vmd-replace-input" type="text" spellcheck="false" placeholder="尋找..." />' +
            '<button id="vmd-find-case" class="vmd-btn" title="區分大小寫">Aa</button>' +
            '<button id="vmd-find-regex" class="vmd-btn" title="使用正規表達式">.*</button>' +
            '<span id="vmd-replace-count">0 / 0</span>' +
            '<button id="vmd-find-prev" class="vmd-btn" title="上一個">↑</button>' +
            '<button id="vmd-find-next" class="vmd-btn" title="下一個">↓</button>' +
            '<button id="vmd-replace-close" class="vmd-btn" title="關閉">×</button>' +
          '</div>' +
          '<div class="vmd-replace-row">' +
            '<input id="vmd-replace-input" class="vmd-replace-input" type="text" spellcheck="false" placeholder="取代為..." />' +
            '<button id="vmd-replace-one" class="vmd-btn">取代</button>' +
            '<button id="vmd-replace-all" class="vmd-btn">全部取代</button>' +
          '</div>' +
        '</div>' +
        '<div id="vmd-editor" contenteditable="true" spellcheck="false" data-placeholder="Alt+C 播放/暫停 · Alt+Q 時間戳 · Ctrl+Q 註腳 · Alt+X 隱藏/顯示"></div>' +
      '</div>' +
      '<aside id="vmd-right-sidebar" class="vmd-sidebar vmd-hidden">' +
        '<div class="vmd-sb-header"><span>大綱 Outline</span><button id="vmd-outline-collapse-all" class="vmd-btn vmd-sb-toggle-all" type="button" title="全部收闔">▾</button></div>' +
        '<div id="vmd-sb-outline-list" class="vmd-sb-list"></div>' +
      '</aside>' +
    '</div>' +
    '<div id="vmd-settings-view" class="vmd-hidden">' +
      '<div class="vmd-help-sticky-bar">' +
        '<div class="vmd-help-top">' +
          '<span class="vmd-help-top-title">面板與播放器參數設定</span>' +
          '<button id="vmd-settings-close-btn" class="vmd-btn">返回編輯 (Esc)</button>' +
        '</div>' +
      '</div>' +
      '<div class="vmd-setting-group">' +
        '<div class="vmd-setting-group-title">外觀顯示</div>' +
        '<div class="vmd-setting-row">' +
          '<div class="vmd-setting-label-wrap">' +
            '<span class="vmd-setting-label">面板透明度</span>' +
            '<span id="vmd-opacity-val" class="vmd-setting-val-badge">100%</span>' +
          '</div>' +
          '<input id="vmd-opacity-slider" class="vmd-slider" type="range" min="20" max="100" step="1" value="100" />' +
          '<div class="vmd-preset-row">' +
            '<button type="button" class="vmd-preset-btn" data-value="50">50%</button>' +
            '<button type="button" class="vmd-preset-btn" data-value="70">70%</button>' +
            '<button type="button" class="vmd-preset-btn" data-value="85">85%</button>' +
            '<button type="button" class="vmd-preset-btn" data-value="100">100%</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="vmd-setting-group">' +
        '<div class="vmd-setting-group-title">播放器快捷鍵參數</div>' +
        '<div class="vmd-setting-row vmd-setting-row-inline">' +
          '<div><div class="vmd-setting-label">快速切換倍速（Alt + E）</div><div class="vmd-setting-sub">在 1.00x 與此倍速之間來回切換</div></div>' +
          '<input id="vmd-pref-speed-input" class="vmd-num-input" type="number" min="0.25" max="16" step="0.05" value="1.80" />' +
        '</div>' +
        '<div class="vmd-setting-row vmd-setting-row-inline">' +
          '<div><div class="vmd-setting-label">倍速微調幅度（Alt + W / S）</div><div class="vmd-setting-sub">每次加減的倍速間隔</div></div>' +
          '<input id="vmd-speed-step-input" class="vmd-num-input" type="number" min="0.05" max="2" step="0.05" value="0.20" />' +
        '</div>' +
        '<div class="vmd-setting-row vmd-setting-row-inline">' +
          '<div><div class="vmd-setting-label">短快進／回退秒數（Alt + ← / →）</div><div class="vmd-setting-sub">精細回看句子的跳轉秒數</div></div>' +
          '<input id="vmd-seek-short-input" class="vmd-num-input" type="number" min="1" max="60" step="1" value="3" />' +
        '</div>' +
        '<div class="vmd-setting-row vmd-setting-row-inline">' +
          '<div><div class="vmd-setting-label">長快進／回退秒數（Alt + A / D）</div><div class="vmd-setting-sub">大幅度跳過段落的秒數</div></div>' +
          '<input id="vmd-seek-long-input" class="vmd-num-input" type="number" min="5" max="300" step="5" value="30" />' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;justify-content:flex-end;margin-top:4px;">' +
        '<button id="vmd-settings-reset-btn" class="vmd-btn" title="還原所有參數為初始預設值">重設為預設值</button>' +
      '</div>' +
    '</div>' +
    '<div id="vmd-help-view" class="vmd-hidden">' +
      '<div class="vmd-help-sticky-bar">' +
        '<div class="vmd-help-top">' +
          '<span class="vmd-help-top-title">系統功能與 LaTeX Suite 完整說明</span>' +
          '<button id="vmd-help-close-btn" class="vmd-btn">返回編輯 (Esc)</button>' +
        '</div>' +
        '<input id="vmd-help-search" type="text" spellcheck="false" placeholder="輸入關鍵字快速篩選（例如：Space、xrf、outer、par、Alt、註腳）..." />' +
      '</div>' +

      '<div class="vmd-help-group-title">一、播放器控制、時間戳、註腳與編輯器快捷鍵</div>' +

      '<div class="vmd-help-section">' +
        '<h4>1. 影片倍速與進度控制 <span class="vmd-help-badge">全域 / 全螢幕</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td><span class="vmd-kbd">Alt + C</span> / <span class="vmd-kbd">Alt + Space</span></td><td>播放 / 暫停切換</td></tr>' +
          '<tr><td><span class="vmd-kbd">Alt + W</span> / <span class="vmd-kbd">Alt + S</span></td><td>播放速度 +0.20 / -0.20（可於「設定」調整幅度）</td></tr>' +
          '<tr><td><span class="vmd-kbd">Alt + R</span></td><td>重設播放速度為 1.00 倍速</td></tr>' +
          '<tr><td><span class="vmd-kbd">Alt + E</span></td><td>在自訂倍速（預設 1.80）與 1.00 倍速之間快速切換</td></tr>' +
          '<tr><td><span class="vmd-kbd">Alt + ←</span> / <span class="vmd-kbd">Alt + →</span></td><td>影片回退 3 秒 / 前進 3 秒（可於「設定」調整秒數）</td></tr>' +
          '<tr><td><span class="vmd-kbd">Alt + A</span> / <span class="vmd-kbd">Alt + D</span></td><td>影片倒退 30 秒 / 前進 30 秒（可於「設定」調整秒數）</td></tr>' +
          '<tr><td><span class="vmd-kbd">Alt + 3</span></td><td>設下當前秒數記憶標記（左上角顯示 M: mm:ss）</td></tr>' +
          '<tr><td><span class="vmd-kbd">Alt + Shift + 3</span></td><td>立即跳回先前設下的記憶標記時間點</td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-section">' +
        '<h4>2. 時間戳連結與 Obsidian 雙向註腳 <span class="vmd-help-badge">雙向跳轉</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td><span class="vmd-kbd">Alt + Q</span> / <span class="vmd-kbd">Alt + Shift + Q</span></td><td>行內無縫插入時間戳 <code>[](url)</code> 或清單時間戳 <code>- [](url)</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">Ctrl + 點擊連結</span></td><td>同影片時間戳無縫跳轉；其他網址開新分頁；雙鏈開啟本機筆記（可定位標題）</td></tr>' +
          '<tr><td><span class="vmd-kbd">Ctrl + 懸停雙鏈</span></td><td>顯示本機筆記唯讀預覽，可在預覽中捲動或按「開啟筆記」</td></tr>' +
          '<tr><td><span class="vmd-kbd">Ctrl + Q</span></td><td>插入遞增註腳 <code>[^N]</code>、底部建立 <code>[^N]:</code> 並開啟懸浮編輯框</td></tr>' +
          '<tr><td>懸浮註腳框操作</td><td><span class="vmd-kbd">Enter</span> 完成返回 · <span class="vmd-kbd">Shift + Enter</span> 換行 · 點擊 <span class="vmd-kbd">⤢</span> 跳至底部 · 點擊上標重編</td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-section">' +
        '<h4>3. Obsidian Live Preview 編輯與視窗操作 <span class="vmd-help-badge">筆記排版</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td><span class="vmd-kbd">Alt + X</span></td><td>快速顯示或隱藏 Markdown 浮動面板</td></tr>' +
          '<tr><td><span class="vmd-kbd">Ctrl + ←</span> / <span class="vmd-kbd">Ctrl + →</span></td><td>開關左側資料夾檔案樹 / 右側標題大綱</td></tr>' +
          '<tr><td><span class="vmd-kbd">Alt + H</span> / <span class="vmd-kbd">Ctrl + H</span></td><td>開啟尋找與取代列（Windows 瀏覽器可能攔截 Ctrl + H）</td></tr>' +
          '<tr><td>左右側欄節點</td><td>檔案樹與標題大綱標題列的箭頭按鈕可全部展開或收闔；大綱箭頭可單獨折疊子標題</td></tr>' +
          '<tr><td>左側檔案樹</td><td>連結或切換資料夾；展開子資料夾瀏覽 Markdown 檔；「+ 新增」可在目前資料夾建立檔案，也可輸入 <code>子資料夾/檔名.md</code>；懸停檔案可重新命名或刪除</td></tr>' +
          '<tr><td>移動、縮放與透明度</td><td>拖曳頂部標題列移動；拖曳<strong>四邊或四角</strong>調整大小；右上「設定」可調整面板透明度</td></tr>' +
          '<tr><td><span class="vmd-kbd">Ctrl + B</span> / <span class="vmd-kbd">Ctrl + I</span></td><td>加粗 <code>**粗體**</code> / 斜體 <code>*斜體*</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">Ctrl + E</span> / <span class="vmd-kbd">Ctrl + /</span></td><td>行內程式碼 <code>`code`</code> / 隱藏註解 <code>%%註解%%</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">Ctrl + K</span></td><td>插入標準 Markdown 連結 <code>[文字](網址)</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">Alt + `</span></td><td>切換當前行或多選區塊的無序清單項目符號（<code>- </code>）</td></tr>' +
          '<tr><td><span class="vmd-kbd">Alt + ↑</span> / <span class="vmd-kbd">Alt + ↓</span></td><td>將當前行或選取多行整段向上 / 向下移動</td></tr>' +
          '<tr><td><span class="vmd-kbd">Tab</span> / <span class="vmd-kbd">Shift + Tab</span></td><td>展開手動公式模板、跳轉下一個佔位符、跳出括號，或增減縮排</td></tr>' +
          '<tr><td><span class="vmd-kbd">Ctrl + Z</span> / <span class="vmd-kbd">Ctrl + Y</span></td><td>復原（Undo） / 重做（Redo）</td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-group-title">二、LaTeX Suite 數學快捷鍵完整對照表</div>' +
      '<p class="vmd-help-note" style="margin:0 0 10px 2px;">操作提示：標註<strong>自動</strong>者輸入即展開；標註<strong>Tab 展開</strong>者需在指令後按 <span class="vmd-kbd">Tab</span>；含多個佔位符的模板（如 <code>//</code>、<code>tayl</code>、<code>outer</code>）可持續按 <span class="vmd-kbd">Tab</span> 依序跳轉並即時連動同名變數，按 <span class="vmd-kbd">Esc</span> 退出佔位符。</p>' +

      '<div class="vmd-help-section">' +
        '<h4>1. 數學模式與環境（Math Mode & Environments） <span class="vmd-help-badge">自動</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td><span class="vmd-kbd">mk</span>（正文）</td><td>進入行內數學模式 <code>$|$</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">dm</span>（正文詞首）</td><td>進入獨立區塊數學模式 <code>$$\\n|\\n$$</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">beg</span>（數學內）</td><td>展開自訂環境 <code>\\begin{$0}\\n$1\\n\\end{$0}</code>（首尾環境名即時連動）</td></tr>' +
          '<tr><td><span class="vmd-kbd">pmat</span> / <span class="vmd-kbd">bmat</span> / <span class="vmd-kbd">Bmat</span></td><td>圓括號 <code>pmatrix</code> / 方括號 <code>bmatrix</code> / 花括號 <code>Bmatrix</code>（行內單行、區塊多行）</td></tr>' +
          '<tr><td><span class="vmd-kbd">vmat</span> / <span class="vmd-kbd">Vmat</span> / <span class="vmd-kbd">matrix</span></td><td>單豎線行列式 <code>vmatrix</code> / 雙豎線 <code>Vmatrix</code> / 無括號 <code>matrix</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">cases</span> / <span class="vmd-kbd">align</span> / <span class="vmd-kbd">array</span></td><td>展開分段函數 <code>\\begin{cases}</code>、對齊 <code>\\begin{align}</code>、陣列 <code>\\begin{array}</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">iden1</span> ~ <span class="vmd-kbd">iden9</span></td><td>動態生成 N×N 單位矩陣 <code>\\begin{pmatrix}...\\end{pmatrix}</code>（如 <code>iden3</code>）</td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-section">' +
        '<h4>2. 希臘字母與自動空格（Greek Letters） <span class="vmd-help-badge">自動</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td><span class="vmd-kbd">@a</span> / <span class="vmd-kbd">@b</span> / <span class="vmd-kbd">@g</span> / <span class="vmd-kbd">@G</span></td><td><code>\\alpha</code> (α) / <code>\\beta</code> (β) / <code>\\gamma</code> (γ) / <code>\\Gamma</code> (Γ)</td></tr>' +
          '<tr><td><span class="vmd-kbd">@d</span> / <span class="vmd-kbd">@D</span> / <span class="vmd-kbd">@e</span> / <span class="vmd-kbd">:e</span></td><td><code>\\delta</code> (δ) / <code>\\Delta</code> (Δ) / <code>\\epsilon</code> (ε) / <code>\\varepsilon</code> (ε)</td></tr>' +
          '<tr><td><span class="vmd-kbd">@z</span> / <span class="vmd-kbd">@t</span> / <span class="vmd-kbd">@T</span> / <span class="vmd-kbd">:t</span></td><td><code>\\zeta</code> (ζ) / <code>\\theta</code> (θ) / <code>\\Theta</code> (Θ) / <code>\\vartheta</code> (ϑ)</td></tr>' +
          '<tr><td><span class="vmd-kbd">@i</span> / <span class="vmd-kbd">@k</span> / <span class="vmd-kbd">@l</span> / <span class="vmd-kbd">@L</span></td><td><code>\\iota</code> (ι) / <code>\\kappa</code> (κ) / <code>\\lambda</code> (λ) / <code>\\Lambda</code> (Λ)</td></tr>' +
          '<tr><td><span class="vmd-kbd">@s</span> / <span class="vmd-kbd">@S</span> / <span class="vmd-kbd">@u</span> / <span class="vmd-kbd">@U</span></td><td><code>\\sigma</code> (σ) / <code>\\Sigma</code> (Σ) / <code>\\upsilon</code> (υ) / <code>\\Upsilon</code> (Υ)</td></tr>' +
          '<tr><td><span class="vmd-kbd">@o</span> / <span class="vmd-kbd">@O</span> / <span class="vmd-kbd">ome</span> / <span class="vmd-kbd">Ome</span></td><td><code>\\omega</code> (ω) / <code>\\Omega</code> (Ω)</td></tr>' +
          '<tr><td>直接輸入希臘英文（如 <code>alpha</code>）</td><td>自動補反斜線變 <code>\\alpha</code>；希臘字母或符號後接英文字母（如 <code>\\alpha x</code>）自動補空格</td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-section">' +
        '<h4>3. 文字環境、字體與特殊數集（Text, Fonts & Sets） <span class="vmd-help-badge">自動</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td><span class="vmd-kbd">"</span> 或 <span class="vmd-kbd">text</span></td><td>插入文字環境 <code>\\text{$0}$1</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">bf</span> / <span class="vmd-kbd">rm</span></td><td>粗體 <code>\\mathbf{$0}</code> / 正體 <code>\\mathrm{$0}$1</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">x,.</span> 或 <span class="vmd-kbd">x.,</span></td><td>英文字母轉粗體向量 <code>\\mathbf{x}</code>（如 <code>v,.</code> → <code>\\mathbf{v}</code>）</td></tr>' +
          '<tr><td><span class="vmd-kbd">\\alpha,.</span> 或 <span class="vmd-kbd">\\alpha.,</span></td><td>希臘字母轉粗斜體 <code>\\boldsymbol{\\alpha}</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">Re</span> / <span class="vmd-kbd">Im</span> / <span class="vmd-kbd">trace</span></td><td>實部 <code>\\mathrm{Re}</code> / 虛部 <code>\\mathrm{Im}</code> / 矩陣跡 <code>\\mathrm{Tr}</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">LL</span> / <span class="vmd-kbd">HH</span></td><td>花體拉格朗日/哈密頓量 <code>\\mathcal{L}</code> / <code>\\mathcal{H}</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">CC</span> / <span class="vmd-kbd">RR</span> / <span class="vmd-kbd">ZZ</span> / <span class="vmd-kbd">NN</span></td><td>複數 <code>\\mathbb{C}</code> / 實數 <code>\\mathbb{R}</code> / 整數 <code>\\mathbb{Z}</code> / 自然數 <code>\\mathbb{N}</code></td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-section">' +
        '<h4>4. 基本運算、分式、根號與上下標 <span class="vmd-help-badge">自動</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td><span class="vmd-kbd">//</span></td><td>分式 <code>\\frac{$0}{$1}$2</code>（按 Tab 依序填分子、分母、跳出）</td></tr>' +
          '<tr><td><span class="vmd-kbd">sq</span> / <span class="vmd-kbd">ee</span> / <span class="vmd-kbd">ol</span></td><td>平方根 <code>\\sqrt{ $0 }$1</code> / 自然指數 <code>e^{ $0 }$1</code> / 上劃線 <code>\\overline{$0}$1</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">sr</span> / <span class="vmd-kbd">cb</span> / <span class="vmd-kbd">rd</span></td><td>平方 <code>^{2}</code> / 立方 <code>^{3}</code> / 任意次方 <code>^{$0}$1</code>（亦支援接在希臘字母後）</td></tr>' +
          '<tr><td><span class="vmd-kbd">invs</span> / <span class="vmd-kbd">conj</span></td><td>反元素/倒數 <code>^{-1}</code> / 共軛 <code>^{*}</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">_</span> / <span class="vmd-kbd">sts</span></td><td>下標 <code>_{$0}$1</code> / 文字下標 <code>_\\text{$0}</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">xrf</span> / <span class="vmd-kbd">xff</span></td><td>上升階乘 <code>x^{ \\overline{ $0 } }</code> / 下降階乘 <code>x^{ \\underline{ $0 } }</code>（任意字母皆可）</td></tr>' +
          '<tr><td>字母 + 數字（如 <span class="vmd-kbd">x1</span>、<span class="vmd-kbd">a12</span>）</td><td>自動轉下標 <code>x_{1}</code>、<code>a_{12}</code>（亦支援 <code>\\hat{x}1</code>、<code>\\vec{x}1</code>、<code>\\mathbf{x}1</code>）</td></tr>' +
          '<tr><td><span class="vmd-kbd">xnn</span> / <span class="vmd-kbd">xii</span> / <span class="vmd-kbd">xjj</span> / <span class="vmd-kbd">xp1</span></td><td><code>x_{n}</code> / <code>x_{i}</code> / <code>x_{j}</code> / <code>x_{n+1}</code>（另支援 <code>ynn</code>、<code>yii</code>、<code>yjj</code>）</td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-section">' +
        '<h4>5. 向量、帽子與上下修飾符號（Accents） <span class="vmd-help-badge">自動</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td>單字母 + <span class="vmd-kbd">vec</span> / <span class="vmd-kbd">hat</span> / <span class="vmd-kbd">bar</span></td><td>如 <code>xvec</code> → <code>\\vec{x}</code>、<code>xhat</code> → <code>\\hat{x}</code>、<code>xbar</code> → <code>\\bar{x}</code></td></tr>' +
          '<tr><td>單字母 + <span class="vmd-kbd">dot</span> / <span class="vmd-kbd">ddot</span> / <span class="vmd-kbd">tilde</span> / <span class="vmd-kbd">und</span></td><td>一階導點 <code>\\dot{x}</code> / 二階導點 <code>\\ddot{x}</code> / 波浪 <code>\\tilde{x}</code> / 底線 <code>\\underline{x}</code></td></tr>' +
          '<tr><td>希臘字母 + 空格 + 修飾詞</td><td>如 <code>\\alpha hat</code> → <code>\\hat{\\alpha}</code>（支援 <code>hat/dot/bar/vec/tilde/und</code>）</td></tr>' +
          '<tr><td>單獨輸入 <span class="vmd-kbd">vec</span> / <span class="vmd-kbd">hat</span> / <span class="vmd-kbd">bar</span> / <span class="vmd-kbd">dot</span> / <span class="vmd-kbd">ddot</span> / <span class="vmd-kbd">tilde</span> / <span class="vmd-kbd">und</span></td><td>展開空模板 <code>\\vec{$0}$1</code> 供填入多字元表達式（另 <code>cdot</code> → <code>\\cdot</code>）</td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-section">' +
        '<h4>6. 微積分、級數與泰勒展開（Calculus & Series） <span class="vmd-help-badge">自動 / Tab 展開</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr data-keywords="微積分 級數 求和 總和"><td><span class="vmd-kbd">sum</span> → 再按 <span class="vmd-kbd">Tab</span></td><td>先自動轉 <code>\\sum</code>，按 <code>Tab</code> 展開 <code>\\sum_{i=1}^{N} $3</code>（每個上下限皆可 Tab 編輯）</td></tr>' +
          '<tr data-keywords="乘積 級乘"><td><span class="vmd-kbd">prod</span> → 再按 <span class="vmd-kbd">Tab</span></td><td>先自動轉 <code>\\prod</code>，按 <code>Tab</code> 展開 <code>\\prod_{i=1}^{N} $3</code></td></tr>' +
          '<tr data-keywords="微積分 積分 不定積分 原函數 integral"><td><span class="vmd-kbd">int</span> → 再按 <span class="vmd-kbd">Tab</span></td><td>先自動轉 <code>\\int</code>，按 <code>Tab</code> 展開不定積分 <code>\\int $0 \\, dx $2</code></td></tr>' +
          '<tr data-keywords="微積分 微分 偏微分 偏導數"><td><span class="vmd-kbd">par</span> + <span class="vmd-kbd">Tab</span></td><td>展開偏導數模板 <code>\\frac{ \\partial y }{ \\partial x } $2</code></td></tr>' +
          '<tr data-keywords="微積分 微分 偏微分 偏導數"><td><span class="vmd-kbd">pa</span> + 兩字母 + <span class="vmd-kbd">Tab</span></td><td>指定變數偏導數（如輸入 <code>payx</code> 後按 <code>Tab</code> → <code>\\frac{ \\partial y }{ \\partial x } </code>）</td></tr>' +
          '<tr data-keywords="微積分 微分 導數 全導數 dd"><td><span class="vmd-kbd">ddt</span>（自動）</td><td>全導數運算子 <code>\\frac{d}{dt} </code></td></tr>' +
          '<tr data-keywords="微積分 積分 定積分 反常積分"><td><span class="vmd-kbd">dint</span> / <span class="vmd-kbd">oinf</span> / <span class="vmd-kbd">infi</span>（自動）</td><td>定積分 <code>\\int_{0}^{1}</code> / <code>\\int_{0}^{\\infty}</code> / <code>\\int_{-\\infty}^{\\infty}</code></td></tr>' +
          '<tr data-keywords="微積分 積分 環路積分 二重積分 三重積分"><td><span class="vmd-kbd">oint</span> / <span class="vmd-kbd">iint</span> / <span class="vmd-kbd">iiint</span>（自動）</td><td>環路積分 <code>\\oint</code> / 二重積分 <code>\\iint</code> / 三重積分 <code>\\iiint</code></td></tr>' +
          '<tr data-keywords="微積分 極限 收斂 泰勒級數 展開 limit"><td><span class="vmd-kbd">lim</span> / <span class="vmd-kbd">tayl</span>（自動）</td><td>極限 <code>\\lim_{ n \\to \\infty }</code> / 泰勒展開式（<code>f</code>、<code>x</code>、<code>h</code> 全式即時連動）</td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-section">' +
        '<h4>7. 三角函數與初等函數（Trigonometry & Functions） <span class="vmd-help-badge">自動</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td><span class="vmd-kbd">sin</span> <span class="vmd-kbd">cos</span> <span class="vmd-kbd">tan</span> <span class="vmd-kbd">csc</span> <span class="vmd-kbd">sec</span> <span class="vmd-kbd">cot</span></td><td>自動補反斜線 <code>\\sin</code> 等；後接非 <code>h</code> 字母（如 <code>sinx</code>）自動補空格成 <code>\\sin x</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">arcsin</span> / <span class="vmd-kbd">arccos</span> / <span class="vmd-kbd">arctan</span></td><td>自動補反斜線變 <code>\\arcsin</code>、<code>\\arccos</code>、<code>\\arctan</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">sinh</span> <span class="vmd-kbd">cosh</span> <span class="vmd-kbd">tanh</span> <span class="vmd-kbd">coth</span></td><td>雙曲函數後接字母（如 <code>sinhx</code>）自動補空格成 <code>\\sinh x</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">exp</span> / <span class="vmd-kbd">log</span> / <span class="vmd-kbd">ln</span> / <span class="vmd-kbd">det</span></td><td>自動補反斜線變 <code>\\exp</code>、<code>\\log</code>、<code>\\ln</code>、<code>\\det</code></td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-section">' +
        '<h4>8. 關係、邏輯、集合與箭頭符號（Symbols & Arrows） <span class="vmd-help-badge">自動</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td><span class="vmd-kbd">ooo</span> / <span class="vmd-kbd">nabl</span> / <span class="vmd-kbd">...</span></td><td>無窮大 <code>\\infty</code> (∞) / 梯度 <code>\\nabla</code> (∇) / 省略號 <code>\\dots</code> (…)</td></tr>' +
          '<tr><td><span class="vmd-kbd">+-</span> / <span class="vmd-kbd">-+</span> / <span class="vmd-kbd">xx</span> / <span class="vmd-kbd">**</span></td><td>加減 <code>\\pm</code> (±) / 減加 <code>\\mp</code> (∓) / 叉乘 <code>\\times</code> (×) / 點乘 <code>\\cdot</code> (·)</td></tr>' +
          '<tr><td><span class="vmd-kbd">===</span> / <span class="vmd-kbd">!=</span> / <span class="vmd-kbd">>=</span> / <span class="vmd-kbd"><=</span></td><td>恆等 <code>\\equiv</code> (≡) / 不等 <code>\\neq</code> (≠) / 大於等於 <code>\\geq</code> (≥) / 小於等於 <code>\\leq</code> (≤)</td></tr>' +
          '<tr><td><span class="vmd-kbd">>></span> / <span class="vmd-kbd"><<</span> / <span class="vmd-kbd">simm</span> / <span class="vmd-kbd">sim=</span> / <span class="vmd-kbd">prop</span> / <span class="vmd-kbd">para</span></td><td>遠大於 <code>\\gg</code> / 遠小於 <code>\\ll</code> / 相似 <code>\\sim</code> / 漸近等於 <code>\\simeq</code> / 正比 <code>\\propto</code> / 平行 <code>\\parallel</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">-></span> / <span class="vmd-kbd"><-></span> / <span class="vmd-kbd">!></span> / <span class="vmd-kbd">=></span> / <span class="vmd-kbd">=<</span></td><td>趨近 <code>\\to</code> (→) / 雙向 <code>\\leftrightarrow</code> (↔) / 映射 <code>\\mapsto</code> (↦) / 蘊含 <code>\\implies</code> (⇒) / <code>\\impliedby</code> (⇐)</td></tr>' +
          '<tr><td><span class="vmd-kbd">and</span> / <span class="vmd-kbd">orr</span> / <span class="vmd-kbd">inn</span> / <span class="vmd-kbd">notin</span> / <span class="vmd-kbd">\\\\\\</span></td><td>交集 <code>\\cap</code> (∩) / 聯集 <code>\\cup</code> (∪) / 屬於 <code>\\in</code> (∈) / 不屬於 <code>\\not\\in</code> (∉) / 差集 <code>\\setminus</code> (∖)</td></tr>' +
          '<tr><td><span class="vmd-kbd">sub=</span> / <span class="vmd-kbd">sup=</span> / <span class="vmd-kbd">eset</span> / <span class="vmd-kbd">set</span> / <span class="vmd-kbd">exists</span></td><td>子集 <code>\\subseteq</code> (⊆) / 超集 <code>\\supseteq</code> (⊇) / 空集 <code>\\emptyset</code> (∅) / 集合括號 <code>\\{ $0 \\}</code> / 存在 <code>\\exists</code> (∃)</td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-section">' +
        '<h4>9. 物理、量子力學與化學（Physics, Quantum & Chem） <span class="vmd-help-badge">自動</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td><span class="vmd-kbd">kbt</span> / <span class="vmd-kbd">msun</span></td><td>波茲曼熱能 <code>k_{B}T</code> / 太陽質量 <code>M_{\\odot}</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">dag</span> / <span class="vmd-kbd">o+</span> / <span class="vmd-kbd">ox</span></td><td>厄米共軛 <code>^{\\dagger}</code> / 直和 <code>\\oplus</code> (⊕) / 張量積 <code>\\otimes</code> (⊗)</td></tr>' +
          '<tr><td><span class="vmd-kbd">bra</span> / <span class="vmd-kbd">ket</span> / <span class="vmd-kbd">brk</span> / <span class="vmd-kbd">outer</span></td><td>左矢 <code>\\bra{$0}</code> / 右矢 <code>\\ket{$0}</code> / 內積 <code>\\braket{ $0 | $1 }</code> / 外積 <code>\\ket{\\psi} \\bra{\\psi}</code>（態矢連動）</td></tr>' +
          '<tr><td><span class="vmd-kbd">pu</span> / <span class="vmd-kbd">cee</span> / <span class="vmd-kbd">he4</span> / <span class="vmd-kbd">he3</span> / <span class="vmd-kbd">iso</span></td><td>物理單位 <code>\\pu{}</code> / 化學式 <code>\\ce{}</code> / <code>{}^{4}_{2}He</code> / <code>{}^{3}_{2}He</code> / 同位素 <code>{}^{4}_{2}He</code></td></tr>' +
        '</table>' +
      '</div>' +

      '<div class="vmd-help-section">' +
        '<h4>10. 視覺選取包裹與自適應括號（Visual & Brackets） <span class="vmd-help-badge">選取 / 自動</span></h4>' +
        '<table class="vmd-help-table">' +
          '<tr><td>選取算式後按 <span class="vmd-kbd">U</span> / <span class="vmd-kbd">O</span> / <span class="vmd-kbd">B</span></td><td>下括號 <code>\\underbrace{選取}_{$0}</code> / 上括號 <code>\\overbrace{選取}^{$0}</code> / 下標註 <code>\\underset{$0}{選取}</code></td></tr>' +
          '<tr><td>選取算式後按 <span class="vmd-kbd">C</span> / <span class="vmd-kbd">K</span> / <span class="vmd-kbd">S</span></td><td>刪除線約分 <code>\\cancel{選取}</code> / 趨近約分 <code>\\cancelto{$0}{選取}</code> / 開根號 <code>\\sqrt{選取}</code></td></tr>' +
          '<tr><td>選取算式後按 <span class="vmd-kbd">(</span> / <span class="vmd-kbd">[</span> / <span class="vmd-kbd">{</span></td><td>直接將選取算式包裹為 <code>(選取)</code>、<code>[選取]</code>、<code>{選取}</code>；無選取時自動配對成對括號</td></tr>' +
          '<tr><td><span class="vmd-kbd">lr(</span> / <span class="vmd-kbd">lr{</span> / <span class="vmd-kbd">lr[</span> / <span class="vmd-kbd">lr|</span> / <span class="vmd-kbd">lra</span></td><td>自適應高度括號 <code>\\left( $0 \\right)</code>、<code>\\left\\{ \\right\\}</code>、<code>\\left[ \\right]</code>、<code>\\left| \\right|</code>、<code>\\left&lt; \\right&gt;</code></td></tr>' +
          '<tr><td><span class="vmd-kbd">avg</span> / <span class="vmd-kbd">norm</span> / <span class="vmd-kbd">Norm</span> / <span class="vmd-kbd">ceil</span> / <span class="vmd-kbd">floor</span> / <span class="vmd-kbd">mod</span></td><td>期望值 <code>\\langle $0 \\rangle</code> / 單豎線範數 <code>\\lvert $0 \\rvert</code> / 雙豎線 <code>\\lVert $0 \\rVert</code> / 上取整 <code>\\lceil \\rceil</code> / 下取整 <code>\\lfloor \\rfloor</code> / 絕對值 <code>|$0|</code></td></tr>' +
        '</table>' +
      '</div>' +
    '</div>' +
    '<div class="vmd-resize-handle vmd-resize-n" data-resize="n"></div>' +
    '<div class="vmd-resize-handle vmd-resize-s" data-resize="s"></div>' +
    '<div class="vmd-resize-handle vmd-resize-w" data-resize="w"></div>' +
    '<div class="vmd-resize-handle vmd-resize-e" data-resize="e"></div>' +
    '<div class="vmd-resize-handle vmd-resize-nw" data-resize="nw"></div>' +
    '<div class="vmd-resize-handle vmd-resize-ne" data-resize="ne"></div>' +
    '<div class="vmd-resize-handle vmd-resize-sw" data-resize="sw"></div>' +
    '<div class="vmd-resize-handle vmd-resize-se" data-resize="se" title="拖曳調整視窗大小"></div>';

  // Obsidian 註腳外掛同款懸浮編輯小框
  const fnPopover = document.createElement('div');
  fnPopover.id = 'vmd-footnote-popover';
  fnPopover.className = 'vmd-hidden';
  fnPopover.innerHTML =
    '<div id="vmd-fn-gutter">1</div>' +
    '<textarea id="vmd-fn-textarea" rows="1" spellcheck="false" placeholder="輸入註腳內容 (Enter 完成 · Shift+Enter 換行)..."></textarea>' +
    '<button id="vmd-fn-jump-btn" title="跳轉至底部註腳定義">' +
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        '<polyline points="15 3 21 3 21 9"></polyline>' +
        '<polyline points="9 21 3 21 3 15"></polyline>' +
        '<line x1="21" y1="3" x2="14" y2="10"></line>' +
        '<line x1="3" y1="21" x2="10" y2="14"></line>' +
      '</svg>' +
    '</button>';

  document.body.appendChild(panel);
  document.body.appendChild(fnPopover);
  const wikilinkPreview = document.createElement('section');
  wikilinkPreview.id = 'vmd-wikilink-preview';
  wikilinkPreview.className = 'vmd-hidden';
  wikilinkPreview.innerHTML =
    '<div class="vmd-wikilink-preview-header"><span id="vmd-wikilink-preview-path"></span></div>' +
    '<div id="vmd-wikilink-preview-content"></div>' +
    '<div class="vmd-wikilink-preview-footer"><button id="vmd-wikilink-preview-open" class="vmd-btn" type="button">開啟筆記</button></div>';
  document.body.appendChild(wikilinkPreview);
  document.getElementById('vmd-panel-title').innerHTML = renderMarkdownWithMath('Markdown');

  const dragHeader = document.getElementById('vmd-drag-header');
  const editor = document.getElementById('vmd-editor');
  const tableMenu = document.createElement('div');
  tableMenu.id = 'vmd-table-menu';
  tableMenu.className = 'vmd-hidden';
  panel.appendChild(tableMenu);
  const workspace = document.getElementById('vmd-workspace');
  const leftSidebar = document.getElementById('vmd-left-sidebar');
  const rightSidebar = document.getElementById('vmd-right-sidebar');
  const sidebarFolderName = document.getElementById('vmd-sb-folder-name');
  const sidebarFolderIcon = document.getElementById('vmd-sb-folder-icon');
  const sidebarFileSearch = document.getElementById('vmd-sb-file-search');
  const sidebarFileList = document.getElementById('vmd-sb-file-list');
  const sidebarOutlineList = document.getElementById('vmd-sb-outline-list');
  const folderCollapseAllButton = document.getElementById('vmd-folder-collapse-all');
  const outlineCollapseAllButton = document.getElementById('vmd-outline-collapse-all');
  const wikilinkPreviewPath = document.getElementById('vmd-wikilink-preview-path');
  const wikilinkPreviewContent = document.getElementById('vmd-wikilink-preview-content');
  const wikilinkPreviewOpenButton = document.getElementById('vmd-wikilink-preview-open');
  const replaceBar = document.getElementById('vmd-replace-bar');
  const findInput = document.getElementById('vmd-find-input');
  const replaceInput = document.getElementById('vmd-replace-input');
  const findCaseButton = document.getElementById('vmd-find-case');
  const findRegexButton = document.getElementById('vmd-find-regex');
  const replaceCount = document.getElementById('vmd-replace-count');
  const findPrevButton = document.getElementById('vmd-find-prev');
  const findNextButton = document.getElementById('vmd-find-next');
  const replaceOneButton = document.getElementById('vmd-replace-one');
  const replaceAllButton = document.getElementById('vmd-replace-all');
  const replaceCloseButton = document.getElementById('vmd-replace-close');
  const settingsView = document.getElementById('vmd-settings-view');
  const settingsBtn = document.getElementById('vmd-settings-btn');
  const settingsCloseBtn = document.getElementById('vmd-settings-close-btn');
  const settingsResetBtn = document.getElementById('vmd-settings-reset-btn');
  const opacitySlider = document.getElementById('vmd-opacity-slider');
  const opacityValBadge = document.getElementById('vmd-opacity-val');
  const prefSpeedInput = document.getElementById('vmd-pref-speed-input');
  const speedStepInput = document.getElementById('vmd-speed-step-input');
  const seekShortInput = document.getElementById('vmd-seek-short-input');
  const seekLongInput = document.getElementById('vmd-seek-long-input');

  const helpView = document.getElementById('vmd-help-view');
  const helpSearchInput = document.getElementById('vmd-help-search');
  const helpBtn = document.getElementById('vmd-help-btn');
  const helpCloseBtn = document.getElementById('vmd-help-close-btn');
  const copyBtn = document.getElementById('vmd-copy-btn');
  const clearBtn = document.getElementById('vmd-clear-btn');

  const fnGutter = document.getElementById('vmd-fn-gutter');
  const fnTextarea = document.getElementById('vmd-fn-textarea');
  const fnJumpBtn = document.getElementById('vmd-fn-jump-btn');

  let isComposing = false;
  let isRemoteUpdating = false;
  let lastKnownCaret = 0;
  let lastKnownMd = '';
  let lastRenderedCaret = -1;
  let activeFootnoteState = null;
  let activeTableEdit = null;
  let localMarkdownFiles = [];
  let collapsedFolders = new Set();
  let collapsedHeadings = new Set();
  const wikilinkPreviewCache = new Map();
  let wikilinkHoverTarget = null;
  let wikilinkPreviewTarget = null;
  let wikilinkPreviewTimer = null;
  let wikilinkPreviewCloseTimer = null;
  let wikilinkPreviewRequest = 0;
  let wikilinkPreviewCacheVersion = 0;
  let isWikilinkPreviewHovered = false;
  let renamingFileName = '';
  let originalPanelWidth = null;
  let findCaseSensitive = false;
  let findUseRegex = false;
  let activeFindMatch = -1;

  let activeTabstops = null;
  let tabstopStack = [];

  const undoStack = [];
  const redoStack = [];
  function pushUndo(md, caret) {
    if (undoStack.length > 0 && undoStack[undoStack.length - 1].md === md) return;
    undoStack.push({ md, caret });
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
  }

  // ==========================================
  // 2.2 設定管理、套用與即時預覽
  // ==========================================
  function applySettingsToUI(cfg) {
    currentSettings = normalizeSettings(cfg);
    panel.style.opacity = String(currentSettings.panelOpacity);

    const pct = Math.round(currentSettings.panelOpacity * 100);
    opacitySlider.value = String(pct);
    const progress = ((pct - 20) / 80) * 100;
    opacitySlider.style.background = `linear-gradient(to right, #a78bfa 0%, #a78bfa ${progress}%, rgba(167, 139, 250, 0.16) ${progress}%, rgba(167, 139, 250, 0.16) 100%)`;
    opacityValBadge.textContent = pct + '%';

    panel.querySelectorAll('.vmd-preset-btn').forEach((btn) => {
      const btnVal = parseInt(btn.dataset.value, 10);
      btn.classList.toggle('vmd-preset-active', btnVal === pct);
    });

    prefSpeedInput.value = currentSettings.preferredSpeed.toFixed(2);
    speedStepInput.value = currentSettings.speedStep.toFixed(2);
    seekShortInput.value = String(currentSettings.seekStepShort);
    seekLongInput.value = String(currentSettings.seekStepLong);
  }

  function updateSettingField(partial) {
    const merged = normalizeSettings({ ...currentSettings, ...partial });
    applySettingsToUI(merged);
    safeStorageSet({ vmd_settings: merged });
  }

  safeStorageGet(['vmd_settings'], (res) => {
    applySettingsToUI(res.vmd_settings || DEFAULT_SETTINGS);
  });

  function setSettingsVisible(visible) {
    if (visible) {
      closeFootnotePopover(false);
      helpView.classList.add('vmd-hidden');
      helpBtn.classList.remove('vmd-active');
      settingsView.classList.remove('vmd-hidden');
      workspace.classList.add('vmd-hidden');
      newFileBar.classList.add('vmd-hidden');
      settingsBtn.classList.add('vmd-active');
      applySettingsToUI(currentSettings);
    } else {
      settingsView.classList.add('vmd-hidden');
      settingsBtn.classList.remove('vmd-active');
      if (helpView.classList.contains('vmd-hidden')) {
        workspace.classList.remove('vmd-hidden');
        editor.focus();
      }
    }
  }

  settingsBtn.addEventListener('click', () => {
    const isCurrentlyOpen = !settingsView.classList.contains('vmd-hidden');
    setSettingsVisible(!isCurrentlyOpen);
  });

  settingsCloseBtn.addEventListener('click', () => {
    setSettingsVisible(false);
  });

  settingsResetBtn.addEventListener('click', () => {
    updateSettingField({ ...DEFAULT_SETTINGS });
  });

  opacitySlider.addEventListener('input', (e) => {
    const val = Math.max(0.2, Math.min(1.0, parseInt(e.target.value, 10) / 100));
    updateSettingField({ panelOpacity: val });
  });

  panel.querySelectorAll('.vmd-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = parseInt(btn.dataset.value, 10);
      if (!isNaN(val)) updateSettingField({ panelOpacity: val / 100 });
    });
  });

  prefSpeedInput.addEventListener('change', (e) => {
    updateSettingField({ preferredSpeed: parseFloat(e.target.value) });
  });

  speedStepInput.addEventListener('change', (e) => {
    updateSettingField({ speedStep: parseFloat(e.target.value) });
  });

  seekShortInput.addEventListener('change', (e) => {
    updateSettingField({ seekStepShort: parseInt(e.target.value, 10) });
  });

  seekLongInput.addEventListener('change', (e) => {
    updateSettingField({ seekStepLong: parseInt(e.target.value, 10) });
  });

  [prefSpeedInput, speedStepInput, seekShortInput, seekLongInput].forEach((inp) => {
    inp.addEventListener('keydown', (e) => {
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        setSettingsVisible(false);
      }
    });
  });

  // ==========================================
  // 2.5 幫助視圖切換與即時搜尋過濾
  // ==========================================
  function filterHelpEntries(queryStr) {
    const q = (queryStr || '').trim().toLowerCase();
    const sections = helpView.querySelectorAll('.vmd-help-section');
    sections.forEach((sec) => {
      const rows = sec.querySelectorAll('tr');
      let visibleCount = 0;
      const sectionTitle = sec.querySelector('h4')?.textContent || '';
      let groupTitle = '';
      let previousElement = sec.previousElementSibling;
      while (previousElement && !previousElement.classList.contains('vmd-help-group-title')) {
        previousElement = previousElement.previousElementSibling;
      }
      if (previousElement) groupTitle = previousElement.textContent || '';

      rows.forEach((row) => {
        const keywordText = [row, ...row.querySelectorAll('[data-keywords]')]
          .map((el) => el.getAttribute('data-keywords') || '')
          .join(' ');
        const searchableText = `${groupTitle} ${sectionTitle} ${row.textContent} ${keywordText}`.toLowerCase();
        const match = !q || searchableText.includes(q);
        row.style.display = match ? '' : 'none';
        if (match) visibleCount++;
      });
      sec.style.display = visibleCount > 0 ? '' : 'none';
    });

    const groupTitles = helpView.querySelectorAll('.vmd-help-group-title');
    groupTitles.forEach((title) => {
      let hasVisibleSection = false;
      let nextElement = title.nextElementSibling;
      const groupNotes = [];
      while (nextElement && !nextElement.classList.contains('vmd-help-group-title')) {
        if (nextElement.classList.contains('vmd-help-section') && nextElement.style.display !== 'none') {
          hasVisibleSection = true;
        }
        if (nextElement.classList.contains('vmd-help-note')) {
          groupNotes.push(nextElement);
        }
        nextElement = nextElement.nextElementSibling;
      }
      title.style.display = hasVisibleSection ? '' : 'none';
      groupNotes.forEach((note) => {
        note.style.display = hasVisibleSection ? '' : 'none';
      });
    });
  }

  function setHelpVisible(visible) {
    if (visible) {
      closeFootnotePopover(false);
      settingsView.classList.add('vmd-hidden');
      settingsBtn.classList.remove('vmd-active');
      helpView.classList.remove('vmd-hidden');
      workspace.classList.add('vmd-hidden');
      newFileBar.classList.add('vmd-hidden');
      helpBtn.classList.add('vmd-active');
      helpSearchInput.value = '';
      filterHelpEntries('');
      setTimeout(() => helpSearchInput.focus(), 10);
    } else {
      helpView.classList.add('vmd-hidden');
      helpBtn.classList.remove('vmd-active');
      if (settingsView.classList.contains('vmd-hidden')) {
        workspace.classList.remove('vmd-hidden');
        editor.focus();
      }
    }
  }

  helpView.addEventListener('input', (e) => {
    if (e.target.matches('#vmd-help-search')) {
      filterHelpEntries(e.target.value);
    }
  });

  helpSearchInput.addEventListener('keydown', (e) => {
    e.stopImmediatePropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      if (helpSearchInput.value) {
        helpSearchInput.value = '';
        filterHelpEntries('');
      } else {
        setHelpVisible(false);
      }
    }
  });

  helpBtn.addEventListener('click', () => {
    const isCurrentlyOpen = !helpView.classList.contains('vmd-hidden');
    setHelpVisible(!isCurrentlyOpen);
  });

  helpCloseBtn.addEventListener('click', () => {
    setHelpVisible(false);
  });

  // ==========================================
  // 3. 面板視窗自由拖曳移動與八方向縮放
  // ==========================================
  function savePanelBounds() {
    const rect = panel.getBoundingClientRect();
    safeStorageSet({
      vmd_panel_bounds: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      }
    });
  }

  safeStorageGet(['vmd_panel_bounds'], (res) => {
    if (res.vmd_panel_bounds) {
      const b = res.vmd_panel_bounds;
      const safeLeft = Math.max(0, Math.min(b.left, window.innerWidth - 150));
      const safeTop = Math.max(0, Math.min(b.top, window.innerHeight - 100));
      panel.style.right = 'auto';
      panel.style.left = safeLeft + 'px';
      panel.style.top = safeTop + 'px';
      if (b.width >= 280) panel.style.width = b.width + 'px';
      if (b.height >= 220) panel.style.height = b.height + 'px';
    }
  });

  let isDraggingPanel = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;

  dragHeader.addEventListener('mousedown', (e) => {
    if (e.target.closest('button') || e.target.closest('.vmd-resize-handle')) return;
    isDraggingPanel = true;
    const rect = panel.getBoundingClientRect();
    dragOffsetX = e.clientX - rect.left;
    dragOffsetY = e.clientY - rect.top;
    panel.style.right = 'auto';
    e.preventDefault();
  });

  let activeResizeDir = null;
  let resizeStartMouseX = 0;
  let resizeStartMouseY = 0;
  let resizeStartRect = null;

  panel.querySelectorAll('.vmd-resize-handle').forEach((handle) => {
    handle.addEventListener('mousedown', (e) => {
      activeResizeDir = handle.dataset.resize;
      resizeStartMouseX = e.clientX;
      resizeStartMouseY = e.clientY;
      resizeStartRect = panel.getBoundingClientRect();
      panel.style.right = 'auto';
      panel.style.left = resizeStartRect.left + 'px';
      panel.style.top = resizeStartRect.top + 'px';
      e.preventDefault();
      e.stopPropagation();
    });
  });

  window.addEventListener('mousemove', (e) => {
    if (isDraggingPanel) {
      const newLeft = Math.max(0, Math.min(e.clientX - dragOffsetX, window.innerWidth - panel.offsetWidth));
      const newTop = Math.max(0, Math.min(e.clientY - dragOffsetY, window.innerHeight - panel.offsetHeight));
      panel.style.left = newLeft + 'px';
      panel.style.top = newTop + 'px';
    } else if (activeResizeDir && resizeStartRect) {
      const minW = 280;
      const minH = 220;
      const dx = e.clientX - resizeStartMouseX;
      const dy = e.clientY - resizeStartMouseY;

      let newLeft = resizeStartRect.left;
      let newTop = resizeStartRect.top;
      let newW = resizeStartRect.width;
      let newH = resizeStartRect.height;

      if (activeResizeDir.includes('e')) {
        newW = Math.max(minW, Math.min(resizeStartRect.width + dx, window.innerWidth - resizeStartRect.left));
      }
      if (activeResizeDir.includes('s')) {
        newH = Math.max(minH, Math.min(resizeStartRect.height + dy, window.innerHeight - resizeStartRect.top));
      }
      if (activeResizeDir.includes('w')) {
        const maxLeft = resizeStartRect.right - minW;
        newLeft = Math.max(0, Math.min(resizeStartRect.left + dx, maxLeft));
        newW = resizeStartRect.right - newLeft;
      }
      if (activeResizeDir.includes('n')) {
        const maxTop = resizeStartRect.bottom - minH;
        newTop = Math.max(0, Math.min(resizeStartRect.top + dy, maxTop));
        newH = resizeStartRect.bottom - newTop;
      }

      panel.style.left = newLeft + 'px';
      panel.style.top = newTop + 'px';
      panel.style.width = newW + 'px';
      panel.style.height = newH + 'px';
    }
  });

  window.addEventListener('mouseup', () => {
    if (isDraggingPanel || activeResizeDir) {
      isDraggingPanel = false;
      activeResizeDir = null;
      resizeStartRect = null;
      savePanelBounds();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') document.body.classList.add('vmd-ctrl-down');
  }, true);
  window.addEventListener('keyup', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') document.body.classList.remove('vmd-ctrl-down');
  }, true);
  window.addEventListener('blur', () => document.body.classList.remove('vmd-ctrl-down'));

  // ==========================================
  // 4. 跨 Frame 影片控制、時間戳擷取與跳轉
  // ==========================================
  function dispatchVideoCommand(cmd) {
    executeVideoCommand(cmd, currentSettings);
    document.querySelectorAll('iframe').forEach(f => {
      try { f.contentWindow.postMessage({ type: 'VMD_VIDEO_CMD', cmd, settings: currentSettings }, '*'); } catch (err) {}
    });
  }

  function buildUrlWithSeconds(seconds) {
    const urlObj = new URL(window.location.href);

    if (urlObj.hostname.includes('youtube.com')) {
      if (urlObj.searchParams.has('v')) {
        const videoId = urlObj.searchParams.get('v');
        return 'https://youtu.be/' + videoId + '?t=' + seconds;
      }
      const shortsMatch = urlObj.pathname.match(/\/shorts\/([a-zA-Z0-9_-]+)/);
      if (shortsMatch) {
        return 'https://youtu.be/' + shortsMatch[1] + '?t=' + seconds;
      }
    }

    if (urlObj.hostname.includes('bilibili.com') && urlObj.pathname.includes('/video/')) {
      const match = urlObj.pathname.match(/\/video\/(BV[a-zA-Z0-9]+|av\d+)/);
      if (match) {
        const bvid = match[1];
        const p = urlObj.searchParams.get('p');
        const pParam = (p && p !== '1') ? ('p=' + p + '&') : '';
        return 'https://www.bilibili.com/video/' + bvid + '/?' + pParam + 't=' + seconds;
      }
    }

    urlObj.hash = 't=' + seconds;
    return urlObj.toString();
  }

  const SAFE_LINK_PROTOCOLS = new Set([
    'http:', 'https:', 'obsidian:', 'mailto:', 'tel:', 'vscode:', 'vscode-insiders:'
  ]);

  function parseSafeLinkUrl(rawUrl) {
    try {
      const targetUrl = new URL(rawUrl, window.location.href);
      return SAFE_LINK_PROTOCOLS.has(targetUrl.protocol) ? targetUrl : null;
    } catch (err) {
      return null;
    }
  }

  function getYouTubeVideoId(url) {
    if (url.hostname === 'youtu.be') {
      return url.pathname.split('/').filter(Boolean)[0] || '';
    }
    const hostname = url.hostname.toLowerCase();
    if (hostname !== 'youtube.com' && !hostname.endsWith('.youtube.com')) return '';
    if (url.searchParams.has('v')) return url.searchParams.get('v') || '';
    const pathMatch = url.pathname.match(/^\/(?:shorts|embed|live)\/([^/?]+)/);
    return pathMatch ? pathMatch[1] : '';
  }

  function openExternalUrl(rawUrl) {
    const targetUrl = parseSafeLinkUrl(rawUrl);
    if (!targetUrl) {
      console.warn('Blocked unsafe or invalid link:', rawUrl);
      return;
    }
    if (!isExtensionContextValid()) {
      console.error('Cannot open link because the extension context is unavailable.');
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: 'VMD_OPEN_URL', url: targetUrl.href }, (response) => {
        if (chrome.runtime.lastError || !response || !response.ok) {
          console.error('Failed to open link:', chrome.runtime.lastError?.message || response?.error || 'No response');
        }
      });
    } catch (error) {
      console.error('Failed to open link:', error);
    }
  }

  function resolveTimestampUrlAsync(callback) {
    const localVideo = findBestVideo();
    if (localVideo && localVideo.readyState > 0) {
      callback(buildUrlWithSeconds(Math.floor(localVideo.currentTime)));
      return;
    }

    const frames = Array.from(document.querySelectorAll('iframe'));
    if (frames.length === 0) {
      callback(buildUrlWithSeconds(localVideo ? Math.floor(localVideo.currentTime) : 0));
      return;
    }

    const reqId = Date.now() + '_' + Math.random();
    let settled = false;

    function onMsg(e) {
      if (e.data && e.data.type === 'VMD_REPORT_TIME' && e.data.requestId === reqId && !settled) {
        settled = true;
        window.removeEventListener('message', onMsg);
        callback(buildUrlWithSeconds(e.data.seconds));
      }
    }

    window.addEventListener('message', onMsg);
    frames.forEach(f => {
      try { f.contentWindow.postMessage({ type: 'VMD_QUERY_TIME', requestId: reqId }, '*'); } catch (err) {}
    });

    setTimeout(() => {
      if (!settled) {
        settled = true;
        window.removeEventListener('message', onMsg);
        callback(buildUrlWithSeconds(0));
      }
    }, 120);
  }

  function jumpToTimestamp(urlStr) {
    try {
      const targetUrl = parseSafeLinkUrl(urlStr);
      if (!targetUrl) {
        console.warn('Blocked unsafe or invalid link:', urlStr);
        return;
      }
      const currentUrl = new URL(window.location.href);
      let seconds = null;

      if (targetUrl.searchParams.has('t')) {
        seconds = parseInt(targetUrl.searchParams.get('t'), 10);
      } else if (targetUrl.hash && targetUrl.hash.includes('t=')) {
        const match = targetUrl.hash.match(/t=(\d+)/);
        if (match) seconds = parseInt(match[1], 10);
      }

      if (seconds === null || isNaN(seconds)) {
        openExternalUrl(targetUrl.href);
        return;
      }

      const targetYouTubeId = getYouTubeVideoId(targetUrl);
      const currentYouTubeId = getYouTubeVideoId(currentUrl);
      const isSameYouTube = Boolean(targetYouTubeId && currentYouTubeId &&
        targetYouTubeId === currentYouTubeId);
      const isSameBilibili = targetUrl.hostname.includes('bilibili.com') &&
        currentUrl.pathname.includes(targetUrl.pathname.replace(/\/$/, '')) &&
        (targetUrl.searchParams.get('p') || '1') === (currentUrl.searchParams.get('p') || '1');
      const isSameGeneric = targetUrl.origin === currentUrl.origin && targetUrl.pathname === currentUrl.pathname;

      if (isSameYouTube || isSameBilibili || isSameGeneric) {
        const video = findBestVideo();
        if (video) {
          video.currentTime = seconds;
          if (video.paused) video.play().catch(() => {});
          return;
        }
        document.querySelectorAll('iframe').forEach(f => {
          try { f.contentWindow.postMessage({ type: 'VMD_SEEK_TIME', seconds }, '*'); } catch (err) {}
        });
        return;
      }

      openExternalUrl(targetUrl.href);
    } catch (e) {}
  }

  // ==========================================
  // 5. 離線 LaTeX 渲染器（支援完整 LaTeX Suite 符號與環境）
  // ==========================================
  function extractBraceGroup(str, startIdx) {
    if (str[startIdx] !== '{') return null;
    let depth = 0;
    for (let i = startIdx; i < str.length; i++) {
      if (str[i] === '{') depth++;
      else if (str[i] === '}') {
        depth--;
        if (depth === 0) {
          return { content: str.slice(startIdx + 1, i), endIdx: i + 1 };
        }
      }
    }
    return null;
  }

  function renderMatrixEnvironments(html) {
    const envBrackets = {
      pmatrix: ['(', ')'],
      bmatrix: ['[', ']'],
      Bmatrix: ['{', '}'],
      vmatrix: ['|', '|'],
      Vmatrix: ['‖', '‖'],
      matrix: ['', ''],
      cases: ['{', ''],
      aligned: ['', ''],
      align: ['', ''],
      array: ['', '']
    };

    return html.replace(/\\begin\{(pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|matrix|cases|aligned|align|array)\}([\s\S]*?)\\end\{\1\}/g, (_, env, body) => {
      const [leftB, rightB] = envBrackets[env];
      const rows = body.trim().split(/\\\\/).map(row => {
        const cols = row.split('&').map(cell => '<td>' + cell.trim() + '</td>').join('');
        return '<tr>' + cols + '</tr>';
      }).join('');
      return '<span class="ob-math-matrix-wrap">' +
        (leftB ? '<span class="ob-math-bracket">' + leftB + '</span>' : '') +
        '<table class="ob-math-matrix">' + rows + '</table>' +
        (rightB ? '<span class="ob-math-bracket">' + rightB + '</span>' : '') +
      '</span>';
    });
  }

  function replaceLaTeXCommandsWithBraces(html) {
    let idx;
    while ((idx = html.indexOf('\\frac{')) !== -1) {
      const numGroup = extractBraceGroup(html, idx + 5);
      if (!numGroup) break;
      const denGroup = extractBraceGroup(html, numGroup.endIdx);
      if (!denGroup) break;
      const replacement =
        '<span class="ob-math-frac"><span class="ob-math-frac-num">' + numGroup.content +
        '</span><span class="ob-math-frac-den">' + denGroup.content + '</span></span>';
      html = html.slice(0, idx) + replacement + html.slice(denGroup.endIdx);
    }

    while ((idx = html.indexOf('\\cancelto{')) !== -1) {
      const toGroup = extractBraceGroup(html, idx + 9);
      if (!toGroup) break;
      const bodyGroup = extractBraceGroup(html, toGroup.endIdx);
      if (!bodyGroup) break;
      const replacement =
        '<span style="position:relative;display:inline-block;">' +
        '<span style="text-decoration:line-through;opacity:0.75;">' + bodyGroup.content + '</span>' +
        '<sup style="font-size:0.75em;color:#a78bfa;">→' + toGroup.content + '</sup></span>';
      html = html.slice(0, idx) + replacement + html.slice(bodyGroup.endIdx);
    }

    while ((idx = html.indexOf('\\underset{')) !== -1) {
      const subGroup = extractBraceGroup(html, idx + 9);
      if (!subGroup) break;
      const bodyGroup = extractBraceGroup(html, subGroup.endIdx);
      if (!bodyGroup) break;
      const replacement =
        '<span style="display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;line-height:1.05;">' +
        '<span>' + bodyGroup.content + '</span>' +
        '<span style="font-size:0.72em;">' + subGroup.content + '</span></span>';
      html = html.slice(0, idx) + replacement + html.slice(bodyGroup.endIdx);
    }

    while ((idx = html.indexOf('\\sqrt{')) !== -1) {
      const bodyGroup = extractBraceGroup(html, idx + 5);
      if (!bodyGroup) break;
      const replacement = '√<span style="text-decoration:overline;">' + bodyGroup.content + '</span>';
      html = html.slice(0, idx) + replacement + html.slice(bodyGroup.endIdx);
    }

    const accentMap = {
      '\\vec{': ['<span style="position:relative;display:inline-block;"><span style="position:absolute;top:-0.55em;left:0;right:0;text-align:center;font-size:0.75em;">→</span>', '</span>'],
      '\\hat{': ['<span style="position:relative;display:inline-block;"><span style="position:absolute;top:-0.55em;left:0;right:0;text-align:center;font-size:0.75em;">^</span>', '</span>'],
      '\\bar{': ['<span style="text-decoration:overline;">', '</span>'],
      '\\overline{': ['<span style="text-decoration:overline;">', '</span>'],
      '\\underline{': ['<span style="text-decoration:underline;">', '</span>'],
      '\\underbrace{': ['<span style="border-bottom:1.5px solid #a1a1aa;padding-bottom:1px;">', '</span>'],
      '\\overbrace{': ['<span style="border-top:1.5px solid #a1a1aa;padding-top:1px;">', '</span>'],
      '\\cancel{': ['<span style="text-decoration:line-through;opacity:0.75;">', '</span>'],
      '\\dot{': ['<span style="position:relative;display:inline-block;"><span style="position:absolute;top:-0.55em;left:0;right:0;text-align:center;font-size:0.75em;">·</span>', '</span>'],
      '\\ddot{': ['<span style="position:relative;display:inline-block;"><span style="position:absolute;top:-0.55em;left:0;right:0;text-align:center;font-size:0.75em;">··</span>', '</span>'],
      '\\tilde{': ['<span style="position:relative;display:inline-block;"><span style="position:absolute;top:-0.55em;left:0;right:0;text-align:center;font-size:0.75em;">~</span>', '</span>'],
      '\\text{': ['<span style="font-family:sans-serif;font-size:0.9em;">', '</span>'],
      '\\mathrm{': ['<span style="font-style:normal;">', '</span>'],
      '\\mathbf{': ['<span style="font-weight:bold;font-style:normal;">', '</span>'],
      '\\boldsymbol{': ['<span style="font-weight:bold;font-style:italic;">', '</span>'],
      '\\mathbb{': ['<span style="font-weight:bold;">', '</span>'],
      '\\mathcal{': ['<span style="font-style:italic;">', '</span>'],
      '\\bra{': ['⟨', '|'],
      '\\ket{': ['|', '⟩'],
      '\\braket{': ['⟨', '⟩'],
      '\\pu{': ['<span style="font-family:sans-serif;font-size:0.9em;">', '</span>'],
      '\\ce{': ['<span style="font-family:sans-serif;font-size:0.92em;">', '</span>']
    };

    for (const [cmd, [pre, post]] of Object.entries(accentMap)) {
      while ((idx = html.indexOf(cmd)) !== -1) {
        const grp = extractBraceGroup(html, idx + cmd.length - 1);
        if (!grp) break;
        html = html.slice(0, idx) + pre + grp.content + post + html.slice(grp.endIdx);
      }
    }

    while ((idx = html.indexOf('^{')) !== -1) {
      const supGroup = extractBraceGroup(html, idx + 1);
      if (!supGroup) break;
      html = html.slice(0, idx) + '<sup>' + supGroup.content + '</sup>' + html.slice(supGroup.endIdx);
    }
    while ((idx = html.indexOf('_{')) !== -1) {
      const subGroup = extractBraceGroup(html, idx + 1);
      if (!subGroup) break;
      html = html.slice(0, idx) + '<sub>' + subGroup.content + '</sub>' + html.slice(subGroup.endIdx);
    }

    return html;
  }

  function renderLatexToHtml(tex, displayMode = false) {
    if (typeof katex !== 'undefined') {
      try {
        return katex.renderToString(tex, { displayMode, throwOnError: false });
      } catch (_) {}
    }

    let html = tex
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    html = html
      .replace(/\\\$/g, '$')
      .replace(/\\(?:l|r)?vert\b/g, '|')
      .replace(/\\(?:l|r)?Vert\b/g, '‖')
      .replace(/\\[,;:!]/g, ' ')
      .replace(/\\q?quad\b/g, '  ')
      .replace(/\{\}/g, '')
      .replace(/\\(ln|log|exp|sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan)\b/g, '<span style="font-style:normal">$1</span>');

    html = renderMatrixEnvironments(html);

    const symbolMap = {
      '\\\\alpha': 'α', '\\\\beta': 'β', '\\\\gamma': 'γ', '\\\\delta': 'δ',
      '\\\\epsilon': 'ε', '\\\\varepsilon': 'ε', '\\\\zeta': 'ζ', '\\\\eta': 'η',
      '\\\\theta': 'θ', '\\\\vartheta': 'ϑ', '\\\\iota': 'ι', '\\\\kappa': 'κ',
      '\\\\lambda': 'λ', '\\\\mu': 'μ', '\\\\nu': 'ν', '\\\\xi': 'ξ',
      '\\\\pi': 'π', '\\\\rho': 'ρ', '\\\\varrho': 'ϱ', '\\\\sigma': 'σ',
      '\\\\tau': 'τ', '\\\\upsilon': 'υ', '\\\\phi': 'φ', '\\\\varphi': 'φ',
      '\\\\chi': 'χ', '\\\\psi': 'ψ', '\\\\omega': 'ω',
      '\\\\Gamma': 'Γ', '\\\\Delta': 'Δ', '\\\\Theta': 'Θ', '\\\\Lambda': 'Λ',
      '\\\\Xi': 'Ξ', '\\\\Pi': 'Π', '\\\\Sigma': 'Σ', '\\\\Upsilon': 'Υ',
      '\\\\Phi': 'Φ', '\\\\Psi': 'Ψ', '\\\\Omega': 'Ω',
      '\\\\hbar': 'ℏ', '\\\\ell': 'ℓ', '\\\\aleph': 'ℵ',
      '\\\\infty': '∞', '\\\\sum': '∑', '\\\\prod': '∏', '\\\\int': '∫',
      '\\\\iint': '∬', '\\\\iiint': '∭', '\\\\oint': '∮',
      '\\\\partial': '∂', '\\\\nabla': '∇', '\\\\pm': '±', '\\\\mp': '∓',
      '\\\\times': '×', '\\\\div': '÷', '\\\\cdot': '·',
      '\\\\oplus': '⊕', '\\\\ominus': '⊖', '\\\\otimes': '⊗', '\\\\oslash': '⊘', '\\\\odot': '⊙',
      '\\\\neq': '≠', '\\\\approx': '≈', '\\\\simeq': '≃', '\\\\sim': '∼', '\\\\cong': '≅', '\\\\asymp': '≍',
      '\\\\propto': '∝', '\\\\parallel': '∥', '\\\\perp': '⊥', '\\\\equiv': '≡',
      '\\\\le': '≤', '\\\\leq': '≤', '\\\\ge': '≥', '\\\\geq': '≥', '\\\\ll': '≪', '\\\\gg': '≫',
      '\\\\mapsto': '↦', '\\\\to': '→', '\\\\rightarrow': '→', '\\\\leftarrow': '←',
      '\\\\leftrightarrow': '↔', '\\\\Rightarrow': '⇒', '\\\\implies': '⇒',
      '\\\\Leftarrow': '⇐', '\\\\impliedby': '⇐', '\\\\Leftrightarrow': '⇔', '\\\\iff': '⇔',
      '\\\\not\\\\in': '∉', '\\\\notin': '∉', '\\\\in': '∈',
      '\\\\subset': '⊂', '\\\\subseteq': '⊆', '\\\\supset': '⊃', '\\\\supseteq': '⊇',
      '\\\\cup': '∪', '\\\\cap': '∩', '\\\\vee': '∨', '\\\\wedge': '∧',
      '\\\\setminus': '∖', '\\\\emptyset': '∅', '\\\\varnothing': '∅',
      '\\\\forall': '∀', '\\\\exists': '∃', '\\\\nexists': '∄', '\\\\neg': '¬', '\\\\lnot': '¬',
      '\\\\top': '⊤', '\\\\bot': '⊥', '\\\\angle': '∠',
      '\\\\dots': '…', '\\\\ldots': '…', '\\\\cdots': '⋯', '\\\\vdots': '⋮', '\\\\ddots': '⋱',
      '\\\\dagger': '†',
      '\\\\langle': '⟨', '\\\\rangle': '⟩',
      '\\\\lvert': '|', '\\\\rvert': '|', '\\\\lVert': '‖', '\\\\rVert': '‖',
      '\\\\lceil': '⌈', '\\\\rceil': '⌉', '\\\\lfloor': '⌊', '\\\\rfloor': '⌋',
      '\\\\left\\(': '(', '\\\\right\\)': ')',
      '\\\\left\\[': '[', '\\\\right\\]': ']',
      '\\\\left\\\\\\{': '{', '\\\\right\\\\\\}': '}',
      '\\\\left\\|': '|', '\\\\right\\|': '|',
      '\\\\left&lt;': '⟨', '\\\\right&gt;': '⟩',
      '\\\\\\{': '{', '\\\\\\}': '}',
      '\\\\lim': 'lim', '\\\\sin': 'sin', '\\\\cos': 'cos', '\\\\tan': 'tan',
      '\\\\csc': 'csc', '\\\\sec': 'sec', '\\\\cot': 'cot',
      '\\\\sinh': 'sinh', '\\\\cosh': 'cosh', '\\\\tanh': 'tanh', '\\\\coth': 'coth',
      '\\\\arcsin': 'arcsin', '\\\\arccos': 'arccos', '\\\\arctan': 'arctan',
      '\\\\ln': 'ln', '\\\\log': 'log', '\\\\exp': 'exp', '\\\\det': 'det',
      '\\\\,': ' '
    };

    for (const [pattern, rep] of Object.entries(symbolMap)) {
      html = html.replace(new RegExp(pattern + '(?![a-zA-Z])', 'g'), rep);
    }

    html = replaceLaTeXCommandsWithBraces(html);
    html = html.replace(/\^([a-zA-Z0-9*])/g, '<sup>$1</sup>');
    html = html.replace(/_([a-zA-Z0-9])/g, '<sub>$1</sub>');

    return html;
  }

  function splitMarkdownTableRow(rawRow) {
    const cells = [];
    let cell = '';
    let mathDelimiter = 0;
    let codeDelimiter = 0;

    for (let i = 0; i < rawRow.length;) {
      const char = rawRow[i];

      if (char === '\\' && i + 1 < rawRow.length) {
        if (!mathDelimiter && !codeDelimiter) {
          const vertToken = rawRow.slice(i).match(/^\\(?:vert|Vert)\{\}/);
          if (vertToken) {
            cells.push(cell.trim());
            cell = '';
            i += vertToken[0].length;
            continue;
          }
          if (rawRow[i + 1] === '|') {
            cell += '|';
            i += 2;
            continue;
          }
        }
        cell += rawRow.slice(i, i + 2);
        i += 2;
        continue;
      }

      if (char === '`' && !mathDelimiter) {
        let runLength = 1;
        while (rawRow[i + runLength] === '`') runLength++;
        if (!codeDelimiter) codeDelimiter = runLength;
        else if (codeDelimiter === runLength) codeDelimiter = 0;
        cell += rawRow.slice(i, i + runLength);
        i += runLength;
        continue;
      }

      if (char === '$' && !codeDelimiter) {
        const runLength = rawRow[i + 1] === '$' ? 2 : 1;
        if (!mathDelimiter) mathDelimiter = runLength;
        else if (mathDelimiter === runLength) mathDelimiter = 0;
        cell += '$'.repeat(runLength);
        i += runLength;
        continue;
      }

      if (char === '|' && !mathDelimiter && !codeDelimiter) {
        cells.push(cell.trim());
        cell = '';
        i++;
        continue;
      }

      cell += char;
      i++;
    }
    cells.push(cell.trim());

    const trimmed = rawRow.trim();
    const hasLeadingDelimiter = /^(?:\||\\(?:vert|Vert)\{\})/.test(trimmed);
    const hasTrailingDelimiter = /(?:\||\\(?:vert|Vert)\{\})$/.test(trimmed);
    if (hasLeadingDelimiter && cells[0] === '') cells.shift();
    if (hasTrailingDelimiter && cells[cells.length - 1] === '') cells.pop();
    return cells;
  }

  function parseMarkdownTableBlock(rawBlock) {
    const lines = String(rawBlock || '').split('\n');
    const header = splitMarkdownTableRow(lines[0] || '');
    const separators = splitMarkdownTableRow(lines[1] || '');
    const width = Math.max(1, header.length, separators.length);
    const alignments = Array.from({ length: width }, (_, index) => {
      const cell = (separators[index] || '---').trim();
      const left = cell.startsWith(':');
      const right = cell.endsWith(':');
      return left && right ? 'center' : right ? 'right' : 'left';
    });
    const rows = lines.slice(2).map(splitMarkdownTableRow);
    const normalizeRow = (cells) => Array.from(
      { length: width },
      (_, index) => cells[index] || ''
    );
    return {
      header: normalizeRow(header),
      alignments,
      rows: rows.map(normalizeRow),
      width
    };
  }

  function escapeUnprotectedTablePipes(value) {
    let output = '';
    let mathDelimiter = 0;
    let codeDelimiter = 0;
    for (let index = 0; index < value.length;) {
      const char = value[index];
      if (char === '\\' && value[index + 1] === '|') {
        output += '\\|';
        index += 2;
        continue;
      }
      if (char === '`' && !mathDelimiter) {
        let run = 1;
        while (value[index + run] === '`') run++;
        if (!codeDelimiter) codeDelimiter = run;
        else if (codeDelimiter === run) codeDelimiter = 0;
        output += value.slice(index, index + run);
        index += run;
        continue;
      }
      if (char === '$' && !codeDelimiter) {
        const run = value[index + 1] === '$' ? 2 : 1;
        if (!mathDelimiter) mathDelimiter = run;
        else if (mathDelimiter === run) mathDelimiter = 0;
        output += '$'.repeat(run);
        index += run;
        continue;
      }
      output += char === '|' && !mathDelimiter && !codeDelimiter ? '\\|' : char;
      index++;
    }
    return output.replace(/\\\|/g, '\\|');
  }

  function buildMarkdownTableBlock(tableData) {
    const separator = tableData.alignments.map((alignment) => {
      if (alignment === 'center') return ':---:';
      if (alignment === 'right') return '---:';
      return ':---';
    });
    const formatRow = (cells) => '| ' +
      Array.from({ length: tableData.width }, (_, index) =>
        escapeUnprotectedTablePipes(String(cells[index] || '').replace(/\r?\n/g, '<br>'))
      ).join(' | ') +
      ' |';
    return [
      formatRow(tableData.header),
      formatRow(separator),
      ...tableData.rows.map(formatRow)
    ].join('\n');
  }

  function renderInlineMarkdownCell(rawCell) {
    const mathBlocks = [];
    const raw = String(rawCell || '');
    let markerPrefix = '\uE000VMD_TABLE_MATH_';
    while (raw.includes(markerPrefix)) markerPrefix += '\uE000';
    const escapeHtml = (value) => String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    const text = raw
      .replace(/<br\s*\/?>/gi, '\uE002VMD_TABLE_BREAK\uE003')
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => {
        const idx = mathBlocks.push({ tex: tex.trim(), displayMode: true }) - 1;
        return `${markerPrefix}${idx}\uE001`;
      })
      .replace(/(?<!\\)\$([^\n$]+?)(?<!\\)\$/g, (_, tex) => {
        const idx = mathBlocks.push({ tex: tex.trim(), displayMode: false }) - 1;
        return `${markerPrefix}${idx}\uE001`;
      });

    let html = escapeHtml(text)
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]*)\]\(([^)]+)\)/g, (_, title, url) =>
        '<span class="ob-table-link-rendered" data-url="' + url + '">' +
        (title || '未命名時間戳') + '</span>');
    html = html.replace(/\uE002VMD_TABLE_BREAK\uE003/g, '<br>');
    const markerRegex = new RegExp(`${markerPrefix}(\\d+)\\uE001`, 'g');
    html = html.replace(markerRegex, (_, idxStr) => {
      const item = mathBlocks[Number(idxStr)];
      return item === undefined ? '' : renderLatexToHtml(item.tex, item.displayMode);
    });
    return html;
  }

  // ==========================================
  // 6. 數學區間掃描器（區分行內 n 與區塊 M）
  // ==========================================
  function findAllMathZones(md) {
    const zones = [];
    let i = 0;
    while (i < md.length) {
      if (md[i] === '\\') {
        i += 2;
        continue;
      }
      if (md[i] === '$') {
        const isBlock = md[i + 1] === '$';
        const delim = isBlock ? '$$' : '$';
        const openStart = i;
        const openEnd = i + delim.length;
        let closeStart = -1;
        let j = openEnd;

        while (j < md.length) {
          if (md[j] === '\\') {
            j += 2;
            continue;
          }
          if (!isBlock && md[j] === '\n') {
            break;
          }
          if (isBlock ? (md[j] === '$' && md[j + 1] === '$') : (md[j] === '$')) {
            closeStart = j;
            break;
          }
          j++;
        }

        if (closeStart !== -1) {
          const closeEnd = closeStart + delim.length;
          zones.push({
            isBlock,
            openStart,
            openEnd,
            closeStart,
            closeEnd,
            tex: md.slice(openEnd, closeStart),
            raw: md.slice(openStart, closeEnd)
          });
          i = closeEnd;
          continue;
        }
      }
      i++;
    }
    return zones;
  }

  function getMathZoneAt(md, caret) {
    const zones = findAllMathZones(md);
    for (const z of zones) {
      if (caret >= z.openEnd && caret <= z.closeStart) {
        return z;
      }
    }
    return null;
  }

  // ==========================================
  // 7. 逐行對齊序列化與游標/選取範圍計算
  // ==========================================
  function extractRawFromNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.dataset && node.dataset.raw !== undefined) {
        return node.dataset.raw;
      }
      if (node.tagName === 'BR') return '';
      let res = '';
      node.childNodes.forEach(c => { res += extractRawFromNode(c); });
      return res;
    }
    return '';
  }

  function serializeToMarkdown() {
    const children = Array.from(editor.childNodes);
    if (children.length === 0) return '';

    const lines = [];
    let looseText = '';

    children.forEach((node) => {
      if (node.nodeType === Node.ELEMENT_NODE && (node.tagName === 'DIV' || node.tagName === 'P')) {
        if (looseText !== '') {
          lines.push(looseText);
          looseText = '';
        }
        lines.push(extractRawFromNode(node));
      } else {
        looseText += extractRawFromNode(node);
      }
    });

    if (looseText !== '' || lines.length === 0) {
      lines.push(looseText);
    }

    return lines.join('\n').replace(/\u200B/g, '');
  }

  function getTableCellText(cellContent) {
    return (cellContent.textContent || '').replace(/\u200B/g, '').replace(/\r\n/g, '\n');
  }

  function getTableCellSelection(cellContent) {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || !cellContent.contains(selection.anchorNode)) return null;
    const range = selection.getRangeAt(0);
    const offsetAt = (container, offset) => {
      const prefix = document.createRange();
      prefix.selectNodeContents(cellContent);
      prefix.setEnd(container, offset);
      return prefix.toString().replace(/\u200B/g, '').length;
    };
    const start = offsetAt(range.startContainer, range.startOffset);
    const end = range.collapsed ? start : offsetAt(range.endContainer, range.endOffset);
    return { start: Math.min(start, end), end: Math.max(start, end), isCollapsed: range.collapsed };
  }

  function placeCaretInTableCell(cellContent, offset, endOffset = offset) {
    if (!cellContent || !cellContent.isConnected) return;
    cellContent.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    const textNode = cellContent.firstChild;
    if (textNode && textNode.nodeType === Node.TEXT_NODE) {
      const textLength = textNode.textContent.replace(/\u200B/g, '').length;
      const start = Math.max(0, Math.min(Number(offset) || 0, textLength));
      const end = Math.max(start, Math.min(Number(endOffset) || 0, textLength));
      range.setStart(textNode, Math.min(start, textNode.length));
      range.setEnd(textNode, Math.min(end, textNode.length));
    } else {
      range.selectNodeContents(cellContent);
      range.collapse(false);
    }
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function syncActiveTableCellToMarkdown() {
    if (!activeTableEdit) return serializeToMarkdown();
    const root = editor.querySelector(
      '.ob-table-block-rendered[data-start="' + activeTableEdit.startOffset + '"]'
    );
    if (!root) return serializeToMarkdown();
    const content = root.querySelector(
      '[data-table-row="' + activeTableEdit.rowIndex + '"][data-table-column="' +
      activeTableEdit.columnIndex + '"] .ob-table-cell-content'
    );
    if (!content) return serializeToMarkdown();

    const tableData = parseMarkdownTableBlock(root.dataset.raw);
    const cellText = getTableCellText(content);
    if (activeTableEdit.rowIndex === 0) {
      tableData.header[activeTableEdit.columnIndex] = cellText;
    } else {
      const rowIndex = activeTableEdit.rowIndex - 1;
      while (tableData.rows.length <= rowIndex) {
        tableData.rows.push(Array(tableData.width).fill(''));
      }
      tableData.rows[rowIndex][activeTableEdit.columnIndex] = cellText;
    }

    const rawBlock = buildMarkdownTableBlock(tableData);
    root.dataset.raw = rawBlock;
    activeTableEdit.rawBlock = rawBlock;
    activeTableEdit.lastText = cellText;
    activeTableEdit.caret = getTableCellSelection(content)?.end ?? activeTableEdit.caret;
    const md = serializeToMarkdown();
    const absoluteCaret = activeTableEdit.startOffset + rawBlock.length;
    if (md !== lastKnownMd) activeFindMatch = -1;
    lastKnownMd = md;
    saveState(md, absoluteCaret, false);
    return md;
  }

  function commitActiveTableEdit(render = true, recordHistory = true) {
    if (!activeTableEdit) return serializeToMarkdown();
    const md = syncActiveTableCellToMarkdown();
    const caret = lastKnownCaret;
    activeTableEdit = null;
    clearAllTabstops();
    if (recordHistory) saveState(md, caret, true);
    if (render) renderFromMarkdown(md, caret, -1, false);
    return md;
  }

  function getTableCellOffsetAtPoint(cell, x, y) {
    if (!document.caretRangeFromPoint) return 0;
    const point = document.caretRangeFromPoint(x, y);
    if (!point || !cell.contains(point.startContainer)) return 0;
    const prefix = document.createRange();
    prefix.selectNodeContents(cell);
    prefix.setEnd(point.startContainer, point.startOffset);
    return prefix.toString().length;
  }

  function activateTableCell(root, rowIndex, columnIndex, caret = 0) {
    if (activeTableEdit) commitActiveTableEdit(false, true);
    const startOffset = Number(root.dataset.start);
    const rawBlock = root.dataset.raw;
    activeTableEdit = { startOffset, rawBlock, rowIndex, columnIndex, caret };
    clearAllTabstops();
    const md = serializeToMarkdown();
    renderFromMarkdown(md, startOffset, -1, true);
  }

  function applyTableMutation(root, tableData, focusRow = -1, focusColumn = -1) {
    const start = Number(root.dataset.start);
    const oldRaw = root.dataset.raw;
    const replacement = buildMarkdownTableBlock(tableData);
    const md = serializeToMarkdown();
    const nextMd = md.slice(0, start) + replacement + md.slice(start + oldRaw.length);
    const caret = start;
    activeTableEdit = focusRow >= 0
      ? { startOffset: start, rawBlock: replacement, rowIndex: focusRow, columnIndex: focusColumn, caret: 0 }
      : null;
    renderFromMarkdown(nextMd, caret, -1, true);
    saveState(nextMd, caret, true);
  }

  function mutateTable(root, action, rowIndex, columnIndex, alignment = '') {
    if (!root || !root.isConnected) return;
    if (activeTableEdit) commitActiveTableEdit(false, true);
    const data = parseMarkdownTableBlock(root.dataset.raw);
    let focusRow = Math.max(0, rowIndex);
    let focusColumn = Math.max(0, columnIndex);
    const blankRow = () => Array(data.width).fill('');

    switch (action) {
      case 'align-left':
      case 'align-center':
      case 'align-right':
        data.alignments[focusColumn] = action.slice(6);
        break;
      case 'add-row':
        data.rows.push(blankRow());
        focusRow = data.rows.length;
        break;
      case 'insert-row':
        data.rows.splice(Math.max(0, rowIndex), 0, blankRow());
        focusRow = Math.max(1, rowIndex + 1);
        break;
      case 'row-up':
      case 'row-down': {
        const index = rowIndex - 1;
        const target = action === 'row-up' ? index - 1 : index + 1;
        if (index >= 0 && target >= 0 && target < data.rows.length) {
          [data.rows[index], data.rows[target]] = [data.rows[target], data.rows[index]];
          focusRow = target + 1;
        }
        break;
      }
      case 'duplicate-row': {
        if (rowIndex > 0) {
          data.rows.splice(rowIndex, 0, data.rows[rowIndex - 1].slice());
          focusRow = rowIndex + 1;
        } else {
          data.rows.unshift(data.header.slice());
          focusRow = 1;
        }
        break;
      }
      case 'clear-row':
        if (rowIndex === 0) data.header = blankRow();
        else if (data.rows[rowIndex - 1]) data.rows[rowIndex - 1] = blankRow();
        break;
      case 'delete-row':
        if (rowIndex > 0 && data.rows.length > 0) {
          data.rows.splice(rowIndex - 1, 1);
          focusRow = Math.min(rowIndex, data.rows.length);
        }
        break;
      case 'add-column':
        data.width++;
        data.header.splice(columnIndex + 1, 0, '');
        data.alignments.splice(columnIndex + 1, 0, 'left');
        data.rows.forEach((row) => row.splice(columnIndex + 1, 0, ''));
        focusColumn = columnIndex + 1;
        break;
      case 'column-left':
      case 'column-right': {
        const target = columnIndex + (action === 'column-left' ? -1 : 1);
        if (target >= 0 && target < data.width) {
          const move = (row) => {
            const [value] = row.splice(columnIndex, 1);
            row.splice(target, 0, value);
          };
          move(data.header);
          move(data.alignments);
          data.rows.forEach(move);
          focusColumn = target;
        }
        break;
      }
      case 'duplicate-column': {
        const insertAt = columnIndex + 1;
        data.width++;
        data.header.splice(insertAt, 0, data.header[columnIndex]);
        data.alignments.splice(insertAt, 0, data.alignments[columnIndex]);
        data.rows.forEach((row) => row.splice(insertAt, 0, row[columnIndex]));
        focusColumn = insertAt;
        break;
      }
      case 'clear-column':
        data.header[columnIndex] = '';
        data.rows.forEach((row) => { row[columnIndex] = ''; });
        break;
      case 'delete-column':
        if (data.width > 1) {
          data.width--;
          data.header.splice(columnIndex, 1);
          data.alignments.splice(columnIndex, 1);
          data.rows.forEach((row) => row.splice(columnIndex, 1));
          focusColumn = Math.min(columnIndex, data.width - 1);
        }
        break;
    }

    tableMenu.classList.add('vmd-hidden');
    applyTableMutation(root, data, focusRow, focusColumn);
  }

  function showTableMenu(root, rowIndex, columnIndex, x, y) {
    const items = [
      ['align-left', '靠左對齊'],
      ['align-center', '置中對齊'],
      ['align-right', '靠右對齊'],
      ['insert-row', '插入列'],
      ['row-up', '列上移'],
      ['row-down', '列下移'],
      ['duplicate-row', '複製列'],
      ['clear-row', '清空列'],
      ['delete-row', '刪除列'],
      ['add-column', '插入欄'],
      ['column-left', '欄左移'],
      ['column-right', '欄右移'],
      ['duplicate-column', '複製欄'],
      ['clear-column', '清空欄'],
      ['delete-column', '刪除欄']
    ];
    tableMenu.replaceChildren();
    items.forEach(([action, label]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.action = action;
      button.textContent = label;
      tableMenu.appendChild(button);
    });
    tableMenu.dataset.start = root.dataset.start;
    tableMenu.dataset.row = String(rowIndex);
    tableMenu.dataset.column = String(columnIndex);
    tableMenu.style.left = Math.max(8, Math.min(x, window.innerWidth - 180)) + 'px';
    tableMenu.style.top = Math.max(8, Math.min(y, window.innerHeight - 360)) + 'px';
    tableMenu.classList.remove('vmd-hidden');
  }

  tableMenu.addEventListener('mousedown', (event) => event.preventDefault());
  tableMenu.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const root = Array.from(editor.querySelectorAll('.ob-table-block-rendered'))
      .find((item) => item.dataset.start === tableMenu.dataset.start);
    if (root) {
      mutateTable(
        root,
        button.dataset.action,
        Number(tableMenu.dataset.row),
        Number(tableMenu.dataset.column)
      );
    }
  });
  document.addEventListener('mousedown', (event) => {
    if (!tableMenu.classList.contains('vmd-hidden') && !tableMenu.contains(event.target)) {
      tableMenu.classList.add('vmd-hidden');
    }
  });

  function getSelectionMarkdownRange() {
    const sel = window.getSelection();
    if (!sel.rangeCount || !editor.contains(sel.anchorNode)) return null;
    const range = sel.getRangeAt(0);

    const lineDivs = Array.from(editor.children);
    if (lineDivs.length === 0) {
      const text = editor.textContent.replace(/\u200B/g, '');
      const s = Math.min(range.startOffset, text.length);
      const e = Math.min(range.endOffset, text.length);
      return { start: Math.min(s, e), end: Math.max(s, e), isCollapsed: range.collapsed };
    }

    const lineStarts = [];
    let acc = 0;
    lineDivs.forEach((div) => {
      lineStarts.push(acc);
      const rawLine = extractRawFromNode(div).replace(/\u200B/g, '');
      acc += rawLine.length + 1;
    });

    function getNodeRawLen(node) {
      if (!node) return 0;
      if (node.nodeType === Node.TEXT_NODE) return node.textContent.replace(/\u200B/g, '').length;
      if (node.dataset && node.dataset.raw !== undefined) return node.dataset.raw.length;
      let len = 0;
      node.childNodes.forEach(c => { len += getNodeRawLen(c); });
      return len;
    }

    function pointToOffset(targetContainer, targetOffset) {
      if (targetContainer === editor) {
        if (targetOffset >= lineStarts.length) {
          return Math.max(0, acc - 1);
        }
        return lineStarts[targetOffset];
      }

      let lineIdx = -1;
      for (let i = 0; i < lineDivs.length; i++) {
        if (lineDivs[i] === targetContainer || lineDivs[i].contains(targetContainer)) {
          lineIdx = i;
          break;
        }
      }
      if (lineIdx === -1) return 0;

      const lineDiv = lineDivs[lineIdx];
      let offsetInLine = 0;
      let found = false;

      function traverseLine(node) {
        if (found) return;
        if (node === targetContainer) {
          if (node.nodeType === Node.TEXT_NODE) {
            offsetInLine += node.textContent.slice(0, targetOffset).replace(/\u200B/g, '').length;
          } else {
            for (let i = 0; i < targetOffset; i++) {
              offsetInLine += getNodeRawLen(node.childNodes[i]);
            }
          }
          found = true;
          return;
        }

        if (node.nodeType === Node.TEXT_NODE) {
          offsetInLine += node.textContent.replace(/\u200B/g, '').length;
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.dataset && node.dataset.raw !== undefined && !node.contains(targetContainer)) {
            offsetInLine += node.dataset.raw.length;
            return;
          }
          for (const child of node.childNodes) {
            traverseLine(child);
            if (found) break;
          }
        }
      }

      traverseLine(lineDiv);
      return lineStarts[lineIdx] + offsetInLine;
    }

    const start = pointToOffset(range.startContainer, range.startOffset);
    const end = range.collapsed ? start : pointToOffset(range.endContainer, range.endOffset);
    return { start: Math.min(start, end), end: Math.max(start, end), isCollapsed: range.collapsed };
  }

  function getCaretMarkdownOffset() {
    const r = getSelectionMarkdownRange();
    return r ? r.start : null;
  }

  // ==========================================
  // 8. Obsidian Live Preview 渲染引擎
  // ==========================================
  function collectFootnoteDefinitions(lines) {
    const map = new Map();
    lines.forEach((line) => {
      const m = line.match(/^\[\^([^\]]+)\]:\s*(.*)$/);
      if (m) {
        map.set(m[1], m[2]);
      }
    });
    return map;
  }

  const INLINE_MATH_RE = /(?<!\\)\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/g;

  function tokenizeInline(lineText, lineStartOffset, targetCaretOffset, forceEditLinkIdx, linkCounterObj, footnoteMap) {
    const tokenRegex = new RegExp(
      String.raw`(?<wikilink>!?\[\[(?<wikiTarget>[^\]|]+)(?:\|(?<wikiAlias>[^\]]*))?\]\])|(?<link>\[(?<linkTitle>(?:\\.|[^\]])*)\]\((?<linkUrl>(?:\\.|[^)])+)\))|(?<footnote>\[\^(?<footnoteId>[^\]]+)\](?!:))|(?<mathBlock>\$\$(?<blockTex>[^$\n]+)\$\$)|(?<mathInline>${INLINE_MATH_RE.source})|(?<bold>\*\*(?<boldText>[^*]+)\*\*)|(?<italic>\*(?<italicText>[^*]+)\*)|(?<strike>~~(?<strikeText>[^~]+)~~)|(?<highlight>==(?<highlightText>[^=]+)==)|(?<code>\x60(?<codeText>[^\x60]+)\x60)|(?<comment>%%(?<commentText>[^%]*)%%)|(?<bareUrl>(?:https?:\/\/|www\.)[^\s<>"'\x60]+)`,
      'g'
    );
    let lastIdx = 0;
    let match;
    const tokens = [];

    while ((match = tokenRegex.exec(lineText)) !== null) {
      if (match.index > lastIdx) {
        tokens.push({
          type: 'text',
          raw: lineText.slice(lastIdx, match.index),
          start: lineStartOffset + lastIdx,
          end: lineStartOffset + match.index
        });
      }

      const raw = match[0];
      const groups = match.groups;
      const start = lineStartOffset + match.index;
      const tokenRaw = groups.bareUrl ? raw.replace(/[.,!?;:]+$/, '') : raw;
      const end = start + tokenRaw.length;
      const isCursorInside = targetCaretOffset !== null && targetCaretOffset >= start && targetCaretOffset <= end;

      if (groups.wikilink !== undefined) {
        const headingIndex = groups.wikiTarget.indexOf('#');
        const linkIdx = linkCounterObj.count++;
        tokens.push({
          type: 'wikilink',
          raw,
          target: (headingIndex < 0 ? groups.wikiTarget : groups.wikiTarget.slice(0, headingIndex)).trim(),
          heading: headingIndex < 0 ? '' : groups.wikiTarget.slice(headingIndex + 1).trim(),
          alias: groups.wikiAlias || '',
          embed: raw.startsWith('!'),
          linkIdx,
          editing: isCursorInside,
          start,
          end
        });
      } else if (groups.link !== undefined) {
        const linkIdx = linkCounterObj.count++;
        tokens.push({
          type: 'link',
          raw: tokenRaw,
          title: groups.linkTitle,
          url: groups.linkUrl,
          linkIdx,
          editing: isCursorInside || linkIdx === forceEditLinkIdx,
          start,
          end
        });
      } else if (groups.footnote !== undefined) {
        const fnId = groups.footnoteId;
        tokens.push({
          type: 'footnote-ref',
          raw: tokenRaw,
          fnId,
          preview: footnoteMap.get(fnId) || '(未定義註腳)',
          editing: isCursorInside,
          start,
          end
        });
      } else if (groups.mathBlock !== undefined) {
        tokens.push({ type: 'math-block', raw: tokenRaw, tex: groups.blockTex, editing: isCursorInside, start, end });
      } else if (groups.mathInline !== undefined) {
        tokens.push({ type: 'math-inline', raw: tokenRaw, tex: groups.mathInline.slice(1, -1), editing: isCursorInside, start, end });
      } else if (groups.bold !== undefined) {
        tokens.push({ type: 'bold', raw: tokenRaw, content: groups.boldText, editing: isCursorInside, start, end });
      } else if (groups.italic !== undefined) {
        tokens.push({ type: 'italic', raw: tokenRaw, content: groups.italicText, editing: isCursorInside, start, end });
      } else if (groups.strike !== undefined) {
        tokens.push({ type: 'strike', raw: tokenRaw, content: groups.strikeText, editing: isCursorInside, start, end });
      } else if (groups.highlight !== undefined) {
        tokens.push({ type: 'highlight', raw: tokenRaw, content: groups.highlightText, editing: isCursorInside, start, end });
      } else if (groups.code !== undefined) {
        tokens.push({ type: 'code', raw: tokenRaw, content: groups.codeText, editing: isCursorInside, start, end });
      } else if (groups.comment !== undefined) {
        tokens.push({ type: 'comment', raw: tokenRaw, content: groups.commentText, editing: isCursorInside, start, end });
      } else if (groups.bareUrl !== undefined) {
        tokens.push({
          type: 'link',
          raw: tokenRaw,
          title: tokenRaw,
          url: tokenRaw.startsWith('www.') ? 'https://' + tokenRaw : tokenRaw,
          linkIdx: linkCounterObj.count++,
          bare: true,
          editing: isCursorInside,
          start,
          end
        });
      }

      lastIdx = groups.bareUrl ? match.index + tokenRaw.length : tokenRegex.lastIndex;
    }

    if (lastIdx < lineText.length) {
      tokens.push({
        type: 'text',
        raw: lineText.slice(lastIdx),
        start: lineStartOffset + lastIdx,
        end: lineStartOffset + lineText.length
      });
    }

    return tokens;
  }

  function renderFromMarkdown(mdText, targetCaretOrRange = null, forceEditLinkIndex = -1, restoreSelection = true) {
    if (isComposing) return;

    let targetCaretOffset = null;
    let targetEndOffset = null;
    if (typeof targetCaretOrRange === 'number') {
      targetCaretOffset = targetCaretOrRange;
      targetEndOffset = targetCaretOrRange;
    } else if (targetCaretOrRange && typeof targetCaretOrRange === 'object') {
      targetCaretOffset = targetCaretOrRange.start;
      targetEndOffset = targetCaretOrRange.end;
    }

    if (activeTableEdit && restoreSelection && targetCaretOffset !== null) {
      const activeEnd = activeTableEdit.startOffset + activeTableEdit.rawBlock.length;
      if (targetCaretOffset < activeTableEdit.startOffset || targetCaretOffset > activeEnd) {
        mdText = serializeToMarkdown();
        activeTableEdit = null;
        saveState(mdText, lastKnownCaret, true);
      }
    }
    const markdownChanged = mdText !== lastKnownMd;

    const prevScrollTop = editor.scrollTop;
    const lines = mdText.split('\n');
    const footnoteMap = collectFootnoteDefinitions(lines);
    const fragment = document.createDocumentFragment();

    const lineMeta = [];
    let offsetAcc = 0;
    lines.forEach((txt, idx) => {
      lineMeta.push({ idx, text: txt, start: offsetAcc, end: offsetAcc + txt.length });
      offsetAcc += txt.length + 1;
    });

    const multiLineMathBlocks = new Map();
    const skipLineSet = new Set();
    const multiLineTables = new Map();
    const allMathZones = findAllMathZones(mdText);

    allMathZones.forEach((z) => {
      if (!z.isBlock || !z.raw.includes('\n')) return;
      const startLineObj = lineMeta.find(l => z.openStart >= l.start && z.openStart <= l.end);
      const endLineObj = lineMeta.find(l => z.closeEnd >= l.start && z.closeEnd <= l.end);
      if (!startLineObj || !endLineObj || startLineObj.idx === endLineObj.idx) return;

      const fullRawSpan = mdText.slice(startLineObj.start, endLineObj.end);
      multiLineMathBlocks.set(startLineObj.idx, {
        endLineIdx: endLineObj.idx,
        rawBlock: fullRawSpan,
        texBody: z.tex.trim(),
        startOffset: startLineObj.start,
        endOffset: endLineObj.end
      });
      for (let k = startLineObj.idx + 1; k <= endLineObj.idx; k++) {
        skipLineSet.add(k);
      }
    });

    const blockMathLineSet = new Set();
    allMathZones.forEach((zone) => {
      if (!zone.isBlock) return;
      lineMeta.forEach((line) => {
        if (line.end >= zone.openStart && line.start <= zone.closeEnd) {
          blockMathLineSet.add(line.idx);
        }
      });
    });

    const fencedCodeLineSet = new Set();
    let scanningCodeFence = false;
    lineMeta.forEach((line) => {
      const isFence = /^\s*```/.test(line.text);
      if (scanningCodeFence || isFence) fencedCodeLineSet.add(line.idx);
      if (isFence) scanningCodeFence = !scanningCodeFence;
    });

    const tableSeparatorRegex = /^\s*(?:(?:\\(?:vert|Vert)(?:\{\})?|\|)\s*)?:?-{3,}:?\s*(?:(?:\\(?:vert|Vert)(?:\{\})?|\|)\s*:?-{3,}:?\s*)*(?:(?:\\(?:vert|Vert)(?:\{\})?|\|)\s*)?$/;
    const isTableLine = (text) => text.includes('|') || /\\(?:vert|Vert)\{\}/.test(text);
    for (let i = 0; i + 1 < lineMeta.length; i++) {
      const headerLine = lineMeta[i];
      const separatorLine = lineMeta[i + 1];
      if (
        fencedCodeLineSet.has(i) ||
        blockMathLineSet.has(i) ||
        skipLineSet.has(i) ||
        multiLineMathBlocks.has(i) ||
        !isTableLine(headerLine.text) ||
        !tableSeparatorRegex.test(separatorLine.text)
      ) {
        continue;
      }

      let endLineIdx = i + 1;
      for (let rowIdx = i + 2; rowIdx < lineMeta.length; rowIdx++) {
        const row = lineMeta[rowIdx];
        if (
          !row.text.trim() ||
          fencedCodeLineSet.has(rowIdx) ||
          blockMathLineSet.has(rowIdx) ||
          !isTableLine(row.text)
        ) {
          break;
        }
        endLineIdx = rowIdx;
      }

      const tableLines = lineMeta.slice(i, endLineIdx + 1);
      const rawBlock = mdText.slice(headerLine.start, tableLines[tableLines.length - 1].end);
      multiLineTables.set(i, {
        endLineIdx,
        rawBlock,
        startOffset: headerLine.start,
        endOffset: tableLines[tableLines.length - 1].end,
        headerCells: splitMarkdownTableRow(headerLine.text),
        separatorCells: splitMarkdownTableRow(separatorLine.text),
        bodyRows: tableLines.slice(2).map((line) => splitMarkdownTableRow(line.text))
      });
      for (let rowIdx = i + 1; rowIdx <= endLineIdx; rowIdx++) {
        skipLineSet.add(rowIdx);
      }
    }

    let targetNode = null;
    let targetNodeOffset = 0;
    let targetEndNode = null;
    let targetEndNodeOffset = 0;
    let targetLineDiv = null;
    let inCodeBlock = false;
    const linkCounterObj = { count: 0 };

    function checkDomPointMatch(node, rawStartOffset, rawLen, isZeroWidthPlaceholder = false) {
      if (!restoreSelection || targetCaretOffset === null) return;
      if (targetNode === null && targetCaretOffset >= rawStartOffset && targetCaretOffset <= rawStartOffset + rawLen) {
        targetNode = node;
        targetNodeOffset = isZeroWidthPlaceholder ? 0 : (targetCaretOffset - rawStartOffset);
      }
      if (targetEndOffset !== null && targetEndNode === null && targetEndOffset >= rawStartOffset && targetEndOffset <= rawStartOffset + rawLen) {
        targetEndNode = node;
        targetEndNodeOffset = isZeroWidthPlaceholder ? 0 : (targetEndOffset - rawStartOffset);
      }
    }

    for (let i = 0; i < lineMeta.length; i++) {
      if (skipLineSet.has(i)) continue;

      const { text: lineText, start: lineStartOffset, end: lineEndOffset } = lineMeta[i];

      if (multiLineTables.has(i)) {
        const tableData = multiLineTables.get(i);
        const renderedBlockDiv = document.createElement('div');
        renderedBlockDiv.className = 'vmd-line ob-table-block-rendered';
        renderedBlockDiv.style.setProperty('--line-span', String(tableData.endLineIdx - i + 1));
        renderedBlockDiv.dataset.raw = tableData.rawBlock;
        renderedBlockDiv.dataset.start = String(tableData.startOffset);

        const tableWrap = document.createElement('div');
        tableWrap.className = 'ob-table-wrap';
        const table = document.createElement('table');
        table.className = 'ob-md-table';
        table.contentEditable = 'false';
        const thead = document.createElement('thead');
        const headerRow = document.createElement('tr');
        const tbody = document.createElement('tbody');
        const alignments = tableData.separatorCells.map((cell) => {
          const trimmed = cell.trim();
          const alignsLeft = trimmed.startsWith(':');
          const alignsRight = trimmed.endsWith(':');
          if (alignsLeft && alignsRight) return 'center';
          if (alignsRight) return 'right';
          return 'left';
        });
        const columnCount = Math.max(tableData.headerCells.length, tableData.separatorCells.length);
        const isEditingTable = activeTableEdit &&
          activeTableEdit.startOffset === tableData.startOffset;

        const appendTableCell = (rowEl, rawCell, rowIndex, columnIndex, isHeader) => {
          const cell = document.createElement(isHeader ? 'th' : 'td');
          cell.style.textAlign = alignments[columnIndex] || 'left';
          cell.dataset.tableRow = String(rowIndex);
          cell.dataset.tableColumn = String(columnIndex);
          const content = document.createElement('span');
          content.className = 'ob-table-cell-content';
          const isActiveCell = isEditingTable &&
            activeTableEdit.rowIndex === rowIndex &&
            activeTableEdit.columnIndex === columnIndex;
          if (isActiveCell) {
            cell.classList.add('ob-table-cell-active');
            content.contentEditable = 'true';
            content.spellcheck = false;
            content.textContent = String(rawCell || '').replace(/<br\s*\/?>/gi, '\n') || '\u200B';
          } else {
            content.contentEditable = 'false';
            content.innerHTML = renderInlineMarkdownCell(rawCell || '');
          }
          cell.appendChild(content);
          if (isHeader) {
            const handle = document.createElement('button');
            handle.type = 'button';
            handle.className = 'ob-table-control ob-table-column-control';
            handle.dataset.tableAction = 'column-menu';
            handle.title = '欄位操作';
            handle.textContent = '⋮';
            cell.appendChild(handle);
          } else if (columnIndex === 0) {
            const handle = document.createElement('button');
            handle.type = 'button';
            handle.className = 'ob-table-control ob-table-row-control';
            handle.dataset.tableAction = 'row-menu';
            handle.title = '列操作';
            handle.textContent = '⋮';
            cell.appendChild(handle);
          }
          rowEl.appendChild(cell);
        };

        for (let column = 0; column < columnCount; column++) {
          appendTableCell(headerRow, tableData.headerCells[column] || '', 0, column, true);
        }
        thead.appendChild(headerRow);

        tableData.bodyRows.forEach((cells, rowIndex) => {
          const row = document.createElement('tr');
          for (let column = 0; column < columnCount; column++) {
            appendTableCell(row, cells[column] || '', rowIndex + 1, column, false);
          }
          tbody.appendChild(row);
        });

        table.append(thead, tbody);
        const addColumn = document.createElement('button');
        addColumn.type = 'button';
        addColumn.className = 'ob-table-quick-add ob-table-add-column';
        addColumn.dataset.tableAction = 'add-column';
        addColumn.title = '新增欄';
        addColumn.textContent = '+';
        const addRow = document.createElement('button');
        addRow.type = 'button';
        addRow.className = 'ob-table-quick-add ob-table-add-row';
        addRow.dataset.tableAction = 'add-row';
        addRow.title = '新增列';
        addRow.textContent = '+';
        tableWrap.append(table, addColumn, addRow);
        renderedBlockDiv.appendChild(tableWrap);
        fragment.appendChild(renderedBlockDiv);
        continue;
      }

      if (multiLineMathBlocks.has(i)) {
        const block = multiLineMathBlocks.get(i);
        const isCursorInBlock = restoreSelection && targetCaretOffset !== null &&
          targetCaretOffset >= block.startOffset && targetCaretOffset <= block.endOffset;

        if (isCursorInBlock) {
          for (let k = i; k <= block.endLineIdx; k++) {
            const mLine = lineMeta[k];
            const bDiv = document.createElement('div');
            bDiv.className = 'vmd-line ob-math-block-editing-line';
            const isZW = mLine.text.length === 0;
            const node = document.createTextNode(isZW ? '\u200B' : mLine.text);
            bDiv.appendChild(node);

            if (targetCaretOffset >= mLine.start && targetCaretOffset <= mLine.end) {
              bDiv.classList.add('vmd-active-line');
              if (!targetLineDiv) targetLineDiv = bDiv;
            }
            checkDomPointMatch(node, mLine.start, mLine.text.length, isZW);
            fragment.appendChild(bDiv);
          }
        } else {
          const renderedBlockDiv = document.createElement('div');
          renderedBlockDiv.className = 'vmd-line ob-math-block-rendered';
          renderedBlockDiv.style.setProperty('--line-span', String(block.endLineIdx - i + 1));
          renderedBlockDiv.dataset.raw = block.rawBlock;
          renderedBlockDiv.dataset.start = String(block.startOffset);
          renderedBlockDiv.innerHTML = renderLatexToHtml(block.texBody, true);
          fragment.appendChild(renderedBlockDiv);
        }
        continue;
      }

      const lineDiv = document.createElement('div');
      lineDiv.className = 'vmd-line';
      const isCursorOnThisLine = restoreSelection && targetCaretOffset !== null &&
        targetCaretOffset >= lineStartOffset && targetCaretOffset <= lineEndOffset;

      if (isCursorOnThisLine) {
        lineDiv.classList.add('vmd-active-line');
        targetLineDiv = lineDiv;
      }

      function appendCaretTextNode(parentEl, textStr, rawStartOffset, isZeroWidthPlaceholder = false) {
        const node = document.createTextNode(isZeroWidthPlaceholder ? '\u200B' : textStr);
        parentEl.appendChild(node);
        const rawLen = isZeroWidthPlaceholder ? 0 : textStr.length;
        checkDomPointMatch(node, rawStartOffset, rawLen, isZeroWidthPlaceholder);
        return node;
      }

      if (/^\s*```/.test(lineText)) {
        inCodeBlock = !inCodeBlock;
        lineDiv.classList.add('ob-codeblock-line');
        appendCaretTextNode(lineDiv, lineText, lineStartOffset);
      } else if (inCodeBlock) {
        lineDiv.classList.add('ob-codeblock-line');
        appendCaretTextNode(lineDiv, lineText, lineStartOffset);
      } else {
        let contentStartInLine = 0;
        const headingMatch = lineText.match(/^(#{1,6})\s+/);
        const ulMatch = lineText.match(/^(\s*)([-*])\s+/);
        const olMatch = lineText.match(/^(\s*)(\d+\.)\s+/);
        const quoteMatch = lineText.match(/^(>\s+)/);
        const fnDefMatch = lineText.match(/^(\[\^([^\]]+)\]:)(\s*)/);

        if (headingMatch) {
          const level = headingMatch[1].length;
          lineDiv.classList.add('ob-h' + level);
          if (isCursorOnThisLine) {
            const prefixSpan = document.createElement('span');
            prefixSpan.className = 'ob-editing-syntax';
            appendCaretTextNode(prefixSpan, headingMatch[0], lineStartOffset);
            lineDiv.appendChild(prefixSpan);
          } else {
            const hiddenPrefix = document.createElement('span');
            hiddenPrefix.dataset.raw = headingMatch[0];
            lineDiv.appendChild(hiddenPrefix);
          }
          contentStartInLine = headingMatch[0].length;
        } else if (ulMatch) {
          const indent = ulMatch[1];
          const bulletRaw = ulMatch[0].slice(indent.length);
          if (indent) appendCaretTextNode(lineDiv, indent, lineStartOffset);
          if (isCursorOnThisLine) {
            const bulletSpan = document.createElement('span');
            bulletSpan.className = 'ob-bullet';
            appendCaretTextNode(bulletSpan, bulletRaw, lineStartOffset + indent.length);
            lineDiv.appendChild(bulletSpan);
          } else {
            const renderedBullet = document.createElement('span');
            renderedBullet.className = 'ob-bullet';
            renderedBullet.dataset.raw = bulletRaw;
            renderedBullet.textContent = '• ';
            lineDiv.appendChild(renderedBullet);
          }
          contentStartInLine = ulMatch[0].length;
        } else if (olMatch) {
          const numSpan = document.createElement('span');
          numSpan.className = 'ob-bullet';
          appendCaretTextNode(numSpan, olMatch[0], lineStartOffset);
          lineDiv.appendChild(numSpan);
          contentStartInLine = olMatch[0].length;
        } else if (quoteMatch) {
          lineDiv.classList.add('ob-blockquote');
          if (isCursorOnThisLine) {
            const qSpan = document.createElement('span');
            qSpan.className = 'ob-editing-syntax';
            appendCaretTextNode(qSpan, quoteMatch[0], lineStartOffset);
            lineDiv.appendChild(qSpan);
          } else {
            const hiddenQ = document.createElement('span');
            hiddenQ.dataset.raw = quoteMatch[0];
            lineDiv.appendChild(hiddenQ);
          }
          contentStartInLine = quoteMatch[0].length;
        } else if (fnDefMatch) {
          lineDiv.classList.add('ob-footnote-def-line');
          const fnPrefixSpan = document.createElement('span');
          fnPrefixSpan.className = 'ob-footnote-def-prefix';
          fnPrefixSpan.dataset.fnId = fnDefMatch[2];
          fnPrefixSpan.title = '按 Ctrl+Q 或 Ctrl+點擊跳回正文註腳標記';
          appendCaretTextNode(fnPrefixSpan, fnDefMatch[0], lineStartOffset);
          lineDiv.appendChild(fnPrefixSpan);
          contentStartInLine = fnDefMatch[0].length;
        }

        const remainingText = lineText.slice(contentStartInLine);
        const tokens = tokenizeInline(
          remainingText,
          lineStartOffset + contentStartInLine,
          restoreSelection ? targetCaretOffset : null,
          forceEditLinkIndex,
          linkCounterObj,
          footnoteMap
        );

        tokens.forEach((tok) => {
          if (tok.type === 'text') {
            appendCaretTextNode(lineDiv, tok.raw, tok.start);
          } else if (tok.type === 'footnote-ref') {
            if (tok.editing) {
              const fnSpan = document.createElement('span');
              fnSpan.className = 'ob-editing-syntax';
              fnSpan.dataset.fnId = tok.fnId;
              fnSpan.dataset.start = String(tok.start);
              fnSpan.dataset.end = String(tok.end);
              appendCaretTextNode(fnSpan, tok.raw, tok.start);
              lineDiv.appendChild(fnSpan);
            } else {
              const sup = document.createElement('sup');
              sup.className = 'ob-footnote-ref';
              sup.dataset.raw = tok.raw;
              sup.dataset.fnId = tok.fnId;
              sup.dataset.start = String(tok.start);
              sup.dataset.end = String(tok.end);
              sup.title = '[' + tok.fnId + '] ' + tok.preview + '（點擊開啟行內註腳編輯）';
              sup.textContent = tok.fnId;
              lineDiv.appendChild(sup);
            }
          } else if (tok.type === 'wikilink') {
            if (tok.editing) {
              appendCaretTextNode(lineDiv, tok.raw, tok.start);
            } else {
              const wikiSpan = document.createElement('span');
              wikiSpan.className = 'ob-wikilink-rendered';
              wikiSpan.dataset.target = tok.target;
              wikiSpan.dataset.heading = tok.heading;
              wikiSpan.dataset.embed = String(tok.embed);
              wikiSpan.dataset.raw = tok.raw;
              wikiSpan.dataset.start = String(tok.start);
              wikiSpan.title = tok.target + (tok.heading ? '#' + tok.heading : '');
              const defaultLabel = tok.target.split('/').pop().replace(/\.md$/i, '');
              wikiSpan.innerHTML = renderMarkdownWithMath(tok.alias || defaultLabel || tok.target);
              lineDiv.appendChild(wikiSpan);
            }
          } else if (tok.type === 'link') {
            if (tok.editing) {
              const wrap = document.createElement('span');
              const b1 = document.createElement('span');
              b1.className = 'ob-editing-syntax';
              appendCaretTextNode(b1, '[', tok.start);

              const tSpan = document.createElement('span');
              tSpan.className = 'ob-editing-title';
              appendCaretTextNode(tSpan, tok.title, tok.start + 1, tok.title.length === 0);

              const uSpan = document.createElement('span');
              uSpan.className = 'ob-editing-syntax';
              appendCaretTextNode(uSpan, '](' + tok.url + ')', tok.start + 1 + tok.title.length);

              wrap.appendChild(b1);
              wrap.appendChild(tSpan);
              wrap.appendChild(uSpan);
              lineDiv.appendChild(wrap);
            } else {
              const rSpan = document.createElement('span');
              rSpan.className = 'ob-link-rendered';
              rSpan.dataset.raw = tok.raw;
              rSpan.dataset.url = tok.url;
              rSpan.dataset.linkIndex = tok.linkIdx;
              rSpan.dataset.linkTitle = tok.title;
              rSpan.dataset.bare = String(Boolean(tok.bare));
              rSpan.dataset.start = String(tok.start);
              rSpan.innerHTML = renderMarkdownWithMath(tok.title || '未命名時間戳');
              lineDiv.appendChild(rSpan);
            }
          } else if (tok.type === 'math-inline' || tok.type === 'math-block') {
            const delimLen = tok.type === 'math-block' ? 2 : 1;
            const delimStr = '$'.repeat(delimLen);
            if (tok.editing) {
              const wrap = document.createElement('span');
              wrap.className = 'ob-math-editing';
              const d1 = document.createElement('span');
              d1.className = 'ob-editing-syntax';
              appendCaretTextNode(d1, delimStr, tok.start);

              const body = document.createElement('span');
              appendCaretTextNode(body, tok.tex, tok.start + delimLen, tok.tex.length === 0);

              const d2 = document.createElement('span');
              d2.className = 'ob-editing-syntax';
              appendCaretTextNode(d2, delimStr, tok.end - delimLen);

              wrap.appendChild(d1);
              wrap.appendChild(body);
              wrap.appendChild(d2);
              lineDiv.appendChild(wrap);
            } else {
              const mSpan = document.createElement('span');
              mSpan.className = tok.type === 'math-block' ? 'ob-math-block-rendered' : 'ob-math-rendered';
              mSpan.dataset.raw = tok.raw;
              mSpan.dataset.start = String(tok.start);
              mSpan.innerHTML = renderLatexToHtml(tok.tex, tok.type === 'math-block');
              lineDiv.appendChild(mSpan);
            }
          } else {
            const delimiterMap = {
              bold: ['**', 'ob-bold'],
              italic: ['*', 'ob-italic'],
              strike: ['~~', 'ob-strike'],
              highlight: ['==', 'ob-highlight'],
              code: ['`', 'ob-inline-code'],
              comment: ['%%', 'ob-comment']
            };
            const [delim, cls] = delimiterMap[tok.type];
            if (tok.editing) {
              const wrap = document.createElement('span');
              const d1 = document.createElement('span');
              d1.className = 'ob-editing-syntax';
              appendCaretTextNode(d1, delim, tok.start);

              const body = document.createElement('span');
              body.className = cls;
              appendCaretTextNode(body, tok.content, tok.start + delim.length, tok.content.length === 0);

              const d2 = document.createElement('span');
              d2.className = 'ob-editing-syntax';
              appendCaretTextNode(d2, delim, tok.end - delim.length);

              wrap.appendChild(d1);
              wrap.appendChild(body);
              wrap.appendChild(d2);
              lineDiv.appendChild(wrap);
            } else {
              const rSpan = document.createElement('span');
              rSpan.className = cls;
              rSpan.dataset.raw = tok.raw;
              rSpan.dataset.start = String(tok.start);
              rSpan.textContent = tok.content;
              lineDiv.appendChild(rSpan);
            }
          }
        });
      }

      if (lineDiv.childNodes.length === 0) {
        lineDiv.appendChild(document.createElement('br'));
        checkDomPointMatch(lineDiv, lineStartOffset, 0, true);
      }

      fragment.appendChild(lineDiv);
    }

    editor.innerHTML = '';
    editor.appendChild(fragment);
    editor.scrollTop = prevScrollTop;

    lastKnownMd = mdText;
    if (markdownChanged) activeFindMatch = -1;
    refreshOutline();
    if (!replaceBar.classList.contains('vmd-hidden')) updateReplaceCount();
    if (targetCaretOffset !== null) {
      lastKnownCaret = Math.max(0, Math.min(targetCaretOffset, mdText.length));
      lastRenderedCaret = lastKnownCaret;
    }

    if (restoreSelection && targetNode) {
      const sel = window.getSelection();
      const range = document.createRange();
      try {
        range.setStart(targetNode, Math.min(targetNodeOffset, targetNode.length || 0));
        if (targetEndNode && targetEndOffset !== null && targetEndOffset > targetCaretOffset) {
          range.setEnd(targetEndNode, Math.min(targetEndNodeOffset, targetEndNode.length || 0));
        } else {
          range.collapse(true);
        }
        sel.removeAllRanges();
        sel.addRange(range);
        if (targetLineDiv && typeof targetLineDiv.scrollIntoView === 'function') {
          targetLineDiv.scrollIntoView({ block: 'nearest' });
        }
      } catch (e) {}
    }
    if (activeTableEdit) {
      const activeCell = editor.querySelector(
        '.ob-table-block-rendered[data-start="' + activeTableEdit.startOffset + '"] ' +
        '[data-table-row="' + activeTableEdit.rowIndex + '"][data-table-column="' + activeTableEdit.columnIndex + '"] .ob-table-cell-content'
      );
      if (activeCell) placeCaretInTableCell(activeCell, activeTableEdit.caret);
    }
  }

  // ==========================================
  // 9. Obsidian 註腳系統（行內懸浮編輯框 + 底部定義雙向跳轉）
  // ==========================================
  function updateFnPopoverGutterAndHeight() {
    const val = fnTextarea.value || '';
    const lineCount = val.split('\n').length;
    const nums = [];
    for (let i = 1; i <= lineCount; i++) nums.push(i);
    fnGutter.innerHTML = nums.join('<br>');

    fnTextarea.style.height = 'auto';
    fnTextarea.style.height = Math.min(140, Math.max(26, fnTextarea.scrollHeight)) + 'px';
  }

  function syncFootnoteTextToBottom(fnId, newContent) {
    const md = serializeToMarkdown();
    const escaped = fnId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const defRegex = new RegExp('(^\\[\\^' + escaped + '\\]:)[ \\t]*([^\\n]*)', 'm');
    const formattedBody = newContent.replace(/\n/g, '\n    ');
    let updatedMd = md;

    if (defRegex.test(md)) {
      updatedMd = md.replace(defRegex, '$1 ' + formattedBody);
    } else {
      const trimmedEnd = md.replace(/\n+$/, '');
      const lastLine = trimmedEnd.split('\n').pop() || '';
      const sep = trimmedEnd.length === 0 ? '' : (/^\[\^[^\]]+\]:/.test(lastLine) ? '\n' : '\n\n');
      updatedMd = trimmedEnd + sep + '[^' + fnId + ']: ' + formattedBody;
    }

    const keepCaret = activeFootnoteState ? activeFootnoteState.refEndOffset : lastKnownCaret;
    renderFromMarkdown(updatedMd, keepCaret, -1, false);
    saveState(updatedMd, keepCaret, false);
  }

  function openFootnotePopover(fnId, refEndOffset, anchorRect) {
    const md = serializeToMarkdown();
    const escaped = fnId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const defRegex = new RegExp('^\\[\\^' + escaped + '\\]:[ \\t]*(.*)$', 'm');
    const m = defRegex.exec(md);
    const currentDefText = m ? m[1] : '';

    activeFootnoteState = { fnId, refEndOffset };
    fnTextarea.value = currentDefText;
    updateFnPopoverGutterAndHeight();

    const panelRect = panel.getBoundingClientRect();
    const popW = Math.min(360, Math.max(260, panelRect.width - 28));
    fnPopover.style.width = popW + 'px';

    let left = anchorRect ? Math.max(panelRect.left + 12, Math.min(anchorRect.left - 18, panelRect.right - popW - 12)) : (panelRect.left + 16);
    let top = anchorRect ? (anchorRect.bottom + 6) : (panelRect.top + 60);
    if (top + 80 > window.innerHeight - 10) {
      top = Math.max(10, (anchorRect ? anchorRect.top : top) - 64);
    }

    fnPopover.style.left = Math.max(8, left) + 'px';
    fnPopover.style.top = Math.max(8, top) + 'px';
    fnPopover.classList.remove('vmd-hidden');

    setTimeout(() => {
      fnTextarea.focus();
      fnTextarea.setSelectionRange(fnTextarea.value.length, fnTextarea.value.length);
    }, 10);
  }

  function closeFootnotePopover(returnToRef = true) {
    if (fnPopover.classList.contains('vmd-hidden')) return;
    const state = activeFootnoteState;
    fnPopover.classList.add('vmd-hidden');
    activeFootnoteState = null;

    if (returnToRef && state) {
      const md = serializeToMarkdown();
      const targetPos = Math.min(state.refEndOffset, md.length);
      editor.focus();
      renderFromMarkdown(md, targetPos, -1, true);
      saveState(md, targetPos, true);
    }
  }

  fnTextarea.addEventListener('input', () => {
    updateFnPopoverGutterAndHeight();
    if (activeFootnoteState) {
      syncFootnoteTextToBottom(activeFootnoteState.fnId, fnTextarea.value);
    }
  });

  fnTextarea.addEventListener('keydown', (e) => {
    e.stopImmediatePropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.code === 'KeyQ')) {
      e.preventDefault();
      closeFootnotePopover(true);
    }
  });

  fnJumpBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!activeFootnoteState) return;
    const fnId = activeFootnoteState.fnId;
    closeFootnotePopover(false);
    const md = serializeToMarkdown();
    jumpToFootnoteDefinition(md, fnId);
  });

  document.addEventListener('mousedown', (e) => {
    if (!fnPopover.classList.contains('vmd-hidden') && !fnPopover.contains(e.target) && !e.target.closest('.ob-footnote-ref')) {
      closeFootnotePopover(true);
    }
  });

  function jumpToFootnoteDefinition(md, fnId) {
    const escaped = fnId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const defRegex = new RegExp('^\\[\\^' + escaped + '\\]:\\s*', 'm');
    const match = defRegex.exec(md);
    if (match) {
      const lineEndIdx = md.indexOf('\n', match.index);
      const targetPos = lineEndIdx === -1 ? md.length : lineEndIdx;
      editor.focus();
      renderFromMarkdown(md, targetPos, -1, true);
      updateLastKnownCaret(targetPos);
      return;
    }

    const trimmedEnd = md.replace(/\n+$/, '');
    const lastLine = trimmedEnd.split('\n').pop() || '';
    const sep = trimmedEnd.length === 0 ? '' : (/^\[\^[^\]]+\]:/.test(lastLine) ? '\n' : '\n\n');
    const defText = '[^' + fnId + ']: ';
    const newMd = trimmedEnd + sep + defText;
    const newCaret = newMd.length;
    editor.focus();
    renderFromMarkdown(newMd, newCaret, -1, true);
    saveState(newMd, newCaret, true);
  }

  function jumpToFootnoteReference(md, fnId) {
    const escaped = fnId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const refRegex = new RegExp('\\[\\^' + escaped + '\\](?!:)', 'g');
    const match = refRegex.exec(md);
    if (match) {
      const targetPos = match.index + match[0].length;
      editor.focus();
      renderFromMarkdown(md, targetPos, -1, true);
      updateLastKnownCaret(targetPos);
    }
  }

  function triggerObsidianFootnote() {
    if (!helpView.classList.contains('vmd-hidden')) setHelpVisible(false);
    if (!settingsView.classList.contains('vmd-hidden')) setSettingsVisible(false);

    const md = serializeToMarkdown();
    const selRange = getSelectionMarkdownRange() || { start: lastKnownCaret, end: lastKnownCaret, isCollapsed: true };
    const caret = selRange.start;

    const lineStart = md.lastIndexOf('\n', caret - 1) + 1;
    const lineEndIdx = md.indexOf('\n', caret);
    const lineEnd = lineEndIdx === -1 ? md.length : lineEndIdx;
    const currentLine = md.slice(lineStart, lineEnd);
    const defLineMatch = currentLine.match(/^\[\^([^\]]+)\]:/);
    if (defLineMatch) {
      jumpToFootnoteReference(md, defLineMatch[1]);
      return;
    }

    const inlineRefRegex = /\[\^([^\]]+)\](?!:)/g;
    let refMatch;
    while ((refMatch = inlineRefRegex.exec(md)) !== null) {
      const rStart = refMatch.index;
      const rEnd = rStart + refMatch[0].length;
      if (caret >= rStart && caret <= rEnd) {
        const refEl = editor.querySelector('[data-start="' + rStart + '"]');
        const rect = refEl ? refEl.getBoundingClientRect() : null;
        openFootnotePopover(refMatch[1], rEnd, rect);
        return;
      }
    }

    let maxNum = 0;
    const allNumRegex = /\[\^(\d+)\]/g;
    let m;
    while ((m = allNumRegex.exec(md)) !== null) {
      const num = parseInt(m[1], 10);
      if (num > maxNum) maxNum = num;
    }
    const nextId = String(maxNum + 1);
    const inlineTag = '[^' + nextId + ']';

    const insertPos = selRange.end;
    const refEndOffset = insertPos + inlineTag.length;
    const withRefMd = md.slice(0, insertPos) + inlineTag + md.slice(insertPos);

    const trimmedEnd = withRefMd.replace(/\n+$/, '');
    const lastLine = trimmedEnd.split('\n').pop() || '';
    const sep = /^\[\^[^\]]+\]:/.test(lastLine) ? '\n' : '\n\n';
    const finalMd = trimmedEnd + sep + '[^' + nextId + ']: ';

    renderFromMarkdown(finalMd, insertPos + 1, -1, true);
    saveState(finalMd, refEndOffset, true);

    const refEl = editor.querySelector('[data-start="' + insertPos + '"]');
    const rect = refEl ? refEl.getBoundingClientRect() : null;
    openFootnotePopover(nextId, refEndOffset, rect);
  }

  // ==========================================
  // 10. 完整版 Obsidian LaTeX Suite 引擎
  // ==========================================
  const LS_GREEK = 'alpha|beta|gamma|Gamma|delta|Delta|epsilon|varepsilon|zeta|eta|theta|Theta|vartheta|iota|kappa|lambda|Lambda|mu|nu|xi|Xi|pi|Pi|rho|varrho|sigma|Sigma|tau|upsilon|Upsilon|phi|varphi|Phi|chi|psi|Psi|omega|Omega';
  const LS_SYMBOL = 'parallel|perp|partial|nabla|hbar|ell|infty|aleph|Re|Im|emptyset|varnothing|forall|exists|nexists|neg|lnot|top|bot|vdash|models|checkmark|dagger|ddagger|star|ast|circ|bullet|cdot|times|div|oplus|ominus|otimes|oslash|odot|cap|cup|uplus|sqcap|sqcup|vee|wedge|setminus|diamond|triangleleft|triangleright|subset|supset|subseteq|supseteq|sqsubset|sqsupset|sqsubseteq|sqsupseteq|notin|propto|simeq|asymp|approx|cong|neq|doteq|equiv|leq|geq|prec|succ|preceq|succeq|leftarrow|rightarrow|leftrightarrow|Leftarrow|Rightarrow|Leftrightarrow|mapsto|hookleftarrow|hookrightarrow|leftharpoonup|leftharpoondown|rightharpoonup|rightharpoondown|rightleftharpoons|iff|implies|impliedby|gets|dots|cdots|ldots|vdots|ddots|angle|measuredangle|triangle|square|Box|Diamond|flat|natural|sharp|clubsuit|diamondsuit|heartsuit|spadesuit';
  const LS_MORE_SYMBOLS = 'leq|geq|neq|equiv|simeq|approx|propto|cdot|times|rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftarrow|Leftrightarrow|mapsto|notin|subset|supset|subseteq|supseteq|cup|cap|setminus|emptyset|infty|partial|nabla|forall|exists';

  function expandVars(str) {
    return str
      .replace(/\$\{GREEK\}/g, LS_GREEK)
      .replace(/\$\{SYMBOL\}/g, LS_SYMBOL)
      .replace(/\$\{MORE_SYMBOLS\}/g, LS_MORE_SYMBOLS);
  }

  const RAW_LATEX_SUITE_SNIPPETS = [
    { trigger: "mk", replacement: "$$0$", options: "tA" },
    { trigger: "dm", replacement: "$$\n$0\n$$", options: "tAw" },
    { trigger: "beg", replacement: "\\begin{$0}\n$1\n\\end{$0}", options: "mA" },

    { trigger: "@a", replacement: "\\alpha", options: "mA" },
    { trigger: "@b", replacement: "\\beta", options: "mA" },
    { trigger: "@g", replacement: "\\gamma", options: "mA" },
    { trigger: "@G", replacement: "\\Gamma", options: "mA" },
    { trigger: "@d", replacement: "\\delta", options: "mA" },
    { trigger: "@D", replacement: "\\Delta", options: "mA" },
    { trigger: "@e", replacement: "\\epsilon", options: "mA" },
    { trigger: ":e", replacement: "\\varepsilon", options: "mA" },
    { trigger: "@z", replacement: "\\zeta", options: "mA" },
    { trigger: "@t", replacement: "\\theta", options: "mA" },
    { trigger: "@T", replacement: "\\Theta", options: "mA" },
    { trigger: ":t", replacement: "\\vartheta", options: "mA" },
    { trigger: "@i", replacement: "\\iota", options: "mA" },
    { trigger: "@k", replacement: "\\kappa", options: "mA" },
    { trigger: "@l", replacement: "\\lambda", options: "mA" },
    { trigger: "@L", replacement: "\\Lambda", options: "mA" },
    { trigger: "@s", replacement: "\\sigma", options: "mA" },
    { trigger: "@S", replacement: "\\Sigma", options: "mA" },
    { trigger: "@u", replacement: "\\upsilon", options: "mA" },
    { trigger: "@U", replacement: "\\Upsilon", options: "mA" },
    { trigger: "@o", replacement: "\\omega", options: "mA" },
    { trigger: "@O", replacement: "\\Omega", options: "mA" },
    { trigger: "ome", replacement: "\\omega", options: "mA" },
    { trigger: "Ome", replacement: "\\Omega", options: "mA" },

    { trigger: "text", replacement: "\\text{$0}$1", options: "mA" },
    { trigger: "\"", replacement: "\\text{$0}$1", options: "mA" },

    { trigger: "sr", replacement: "^{2}", options: "mA" },
    { trigger: "cb", replacement: "^{3}", options: "mA" },
    { trigger: "rd", replacement: "^{$0}$1", options: "mA" },
    { trigger: "_", replacement: "_{$0}$1", options: "mA" },
    { trigger: "sts", replacement: "_\\text{$0}", options: "mA" },
    { trigger: "sq", replacement: "\\sqrt{ $0 }$1", options: "mA" },
    { trigger: "//", replacement: "\\frac{$0}{$1}$2", options: "mA" },
    { trigger: "ee", replacement: "e^{ $0 }$1", options: "mA" },
    { trigger: "invs", replacement: "^{-1}", options: "mA" },
    { trigger: /([A-Za-z])(\d)/, replacement: "[[0]]_{[[1]]}", options: "rmA", priority: -1 },

    { trigger: /([^\\])(exp|log|ln)/, replacement: "[[0]]\\[[1]]", options: "rmA" },
    { trigger: "conj", replacement: "^{*}", options: "mA" },
    { trigger: "Re", replacement: "\\mathrm{Re}", options: "mA" },
    { trigger: "Im", replacement: "\\mathrm{Im}", options: "mA" },
    { trigger: "bf", replacement: "\\mathbf{$0}", options: "mA" },
    { trigger: "rm", replacement: "\\mathrm{$0}$1", options: "mA" },

    { trigger: /([^\\])(det)/, replacement: "[[0]]\\[[1]]", options: "rmA" },
    { trigger: "trace", replacement: "\\mathrm{Tr}", options: "mA" },

    { trigger: "([a-zA-Z])hat", replacement: "\\hat{[[0]]}", options: "rmA" },
    { trigger: "([a-zA-Z])bar", replacement: "\\bar{[[0]]}", options: "rmA" },
    { trigger: "([a-zA-Z])dot", replacement: "\\dot{[[0]]}", options: "rmA", priority: -1 },
    { trigger: "([a-zA-Z])ddot", replacement: "\\ddot{[[0]]}", options: "rmA", priority: 1 },
    { trigger: "([a-zA-Z])tilde", replacement: "\\tilde{[[0]]}", options: "rmA" },
    { trigger: "([a-zA-Z])und", replacement: "\\underline{[[0]]}", options: "rmA" },
    { trigger: "([a-zA-Z])vec", replacement: "\\vec{[[0]]}", options: "rmA" },
    { trigger: "([a-zA-Z]),\\.", replacement: "\\mathbf{[[0]]}", options: "rmA" },
    { trigger: "([a-zA-Z])\\.,", replacement: "\\mathbf{[[0]]}", options: "rmA" },
    { trigger: "\\\\(${GREEK}),\\.", replacement: "\\boldsymbol{\\[[0]]}", options: "rmA" },
    { trigger: "\\\\(${GREEK})\\.,", replacement: "\\boldsymbol{\\[[0]]}", options: "rmA" },

    { trigger: "hat", replacement: "\\hat{$0}$1", options: "mA" },
    { trigger: "bar", replacement: "\\bar{$0}$1", options: "mA" },
    { trigger: "dot", replacement: "\\dot{$0}$1", options: "mA", priority: -1 },
    { trigger: "ddot", replacement: "\\ddot{$0}$1", options: "mA" },
    { trigger: "cdot", replacement: "\\cdot", options: "mA" },
    { trigger: "tilde", replacement: "\\tilde{$0}$1", options: "mA" },
    { trigger: "und", replacement: "\\underline{$0}$1", options: "mA" },
    { trigger: "vec", replacement: "\\vec{$0}$1", options: "mA" },

    { trigger: /([A-Za-z])_(\d\d)/, replacement: "[[0]]_{[[1]]}", options: "rmA" },
    { trigger: /([A-Za-z])_\{(\d+)\}(\d)/, replacement: "[[0]]_{[[1]][[2]]}", options: "rmA" },
    { trigger: /\\hat{([A-Za-z])}(\d)/, replacement: "\\hat{[[0]]}_{[[1]]}", options: "rmA" },
    { trigger: /\\vec{([A-Za-z])}(\d)/, replacement: "\\vec{[[0]]}_{[[1]]}", options: "rmA" },
    { trigger: /\\mathbf{([A-Za-z])}(\d)/, replacement: "\\mathbf{[[0]]}_{[[1]]}", options: "rmA" },
    { trigger: /\\(hat|vec|mathbf)\{([A-Za-z])\}_\{(\d+)\}(\d)/, replacement: "\\[[0]]{[[1]]}_{[[2]][[3]]}", options: "rmA" },

    { trigger: "xnn", replacement: "x_{n}", options: "mA" },
    { trigger: "\\xii", replacement: "x_{i}", options: "mA", priority: 1 },
    { trigger: "xjj", replacement: "x_{j}", options: "mA" },
    { trigger: "xp1", replacement: "x_{n+1}", options: "mA" },
    { trigger: "ynn", replacement: "y_{n}", options: "mA" },
    { trigger: "yii", replacement: "y_{i}", options: "mA" },
    { trigger: "yjj", replacement: "y_{j}", options: "mA" },

    { trigger: "ooo", replacement: "\\infty", options: "mA" },
    { trigger: "sum", replacement: "\\sum", options: "mA" },
    { trigger: "prod", replacement: "\\prod", options: "mA" },
    { trigger: "\\sum", replacement: "\\sum_{${0:i}=${1:1}}^{${2:N}} $3", options: "m" },
    { trigger: "\\prod", replacement: "\\prod_{${0:i}=${1:1}}^{${2:N}} $3", options: "m" },
    { trigger: "lim", replacement: "\\lim_{ ${0:n} \\to ${1:\\infty} } $2", options: "mA" },
    { trigger: "+-", replacement: "\\pm", options: "mA" },
    { trigger: "-+", replacement: "\\mp", options: "mA" },
    { trigger: "...", replacement: "\\dots", options: "mA" },
    { trigger: "nabl", replacement: "\\nabla", options: "mA" },
    { trigger: "xx", replacement: "\\times", options: "mA" },
    { trigger: "**", replacement: "\\cdot", options: "mA" },
    { trigger: "para", replacement: "\\parallel", options: "mA" },

    { trigger: "===", replacement: "\\equiv", options: "mA" },
    { trigger: "!=", replacement: "\\neq", options: "mA" },
    { trigger: ">=", replacement: "\\geq", options: "mA" },
    { trigger: "<=", replacement: "\\leq", options: "mA" },
    { trigger: ">>", replacement: "\\gg", options: "mA" },
    { trigger: "<<", replacement: "\\ll", options: "mA" },
    { trigger: "simm", replacement: "\\sim", options: "mA" },
    { trigger: "sim=", replacement: "\\simeq", options: "mA" },
    { trigger: "prop", replacement: "\\propto", options: "mA" },

    { trigger: "<->", replacement: "\\leftrightarrow ", options: "mA" },
    { trigger: "->", replacement: "\\to", options: "mA" },
    { trigger: "!>", replacement: "\\mapsto", options: "mA" },
    { trigger: "=>", replacement: "\\implies", options: "mA" },
    { trigger: "=<", replacement: "\\impliedby", options: "mA" },

    { trigger: "and", replacement: "\\cap", options: "mA" },
    { trigger: "orr", replacement: "\\cup", options: "mA" },
    { trigger: "inn", replacement: "\\in", options: "mA" },
    { trigger: "notin", replacement: "\\not\\in", options: "mA" },
    { trigger: "\\\\\\", replacement: "\\setminus", options: "mA" },
    { trigger: "sub=", replacement: "\\subseteq", options: "mA" },
    { trigger: "sup=", replacement: "\\supseteq", options: "mA" },
    { trigger: "eset", replacement: "\\emptyset", options: "mA" },
    { trigger: "set", replacement: "\\{ $0 \\}$1", options: "mA" },
    { trigger: "e\\xi sts", replacement: "\\exists", options: "mA", priority: 1 },

    { trigger: "LL", replacement: "\\mathcal{L}", options: "mA" },
    { trigger: "HH", replacement: "\\mathcal{H}", options: "mA" },
    { trigger: "CC", replacement: "\\mathbb{C}", options: "mA" },
    { trigger: "RR", replacement: "\\mathbb{R}", options: "mA" },
    { trigger: "ZZ", replacement: "\\mathbb{Z}", options: "mA" },
    { trigger: "NN", replacement: "\\mathbb{N}", options: "mA" },

    { trigger: "([^\\\\])(${GREEK})", replacement: "[[0]]\\[[1]]", options: "rmA" },
    { trigger: "([^\\\\])(${SYMBOL})", replacement: "[[0]]\\[[1]]", options: "rmA" },
    { trigger: "\\\\(${GREEK}|${SYMBOL}|${MORE_SYMBOLS})([A-Za-z])", replacement: "\\[[0]] [[1]]", options: "rmA" },
    { trigger: "\\\\(${GREEK}|${SYMBOL}) sr", replacement: "\\[[0]]^{2}", options: "rmA" },
    { trigger: "\\\\(${GREEK}|${SYMBOL}) cb", replacement: "\\[[0]]^{3}", options: "rmA" },
    { trigger: "\\\\(${GREEK}|${SYMBOL}) rd", replacement: "\\[[0]]^{$0}$1", options: "rmA" },
    { trigger: "\\\\(${GREEK}|${SYMBOL}) hat", replacement: "\\hat{\\[[0]]}", options: "rmA" },
    { trigger: "\\\\(${GREEK}|${SYMBOL}) dot", replacement: "\\dot{\\[[0]]}", options: "rmA" },
    { trigger: "\\\\(${GREEK}|${SYMBOL}) bar", replacement: "\\bar{\\[[0]]}", options: "rmA" },
    { trigger: "\\\\(${GREEK}|${SYMBOL}) vec", replacement: "\\vec{\\[[0]]}", options: "rmA" },
    { trigger: "\\\\(${GREEK}|${SYMBOL}) tilde", replacement: "\\tilde{\\[[0]]}", options: "rmA" },
    { trigger: "\\\\(${GREEK}|${SYMBOL}) und", replacement: "\\underline{\\[[0]]}", options: "rmA" },

    { trigger: "par", replacement: "\\frac{ \\partial ${0:y} }{ \\partial ${1:x} } $2", options: "m" },
    { trigger: /pa([A-Za-z])([A-Za-z])/, replacement: "\\frac{ \\partial [[0]] }{ \\partial [[1]] } ", options: "rm" },
    { trigger: "ddt", replacement: "\\frac{d}{dt} ", options: "mA" },

    { trigger: /([^\\])int/, replacement: "[[0]]\\int", options: "rmA", priority: -1 },
    { trigger: "\\int", replacement: "\\int $0 \\, d${1:x} $2", options: "m" },
    { trigger: "dint", replacement: "\\int_{${0:0}}^{${1:1}} $2 \\, d${3:x} $4", options: "mA" },
    { trigger: "oint", replacement: "\\oint", options: "mA" },
    { trigger: "iint", replacement: "\\iint", options: "mA" },
    { trigger: "iiint", replacement: "\\iiint", options: "mA" },
    { trigger: "oinf", replacement: "\\int_{0}^{\\infty} $0 \\, d${1:x} $2", options: "mA" },
    { trigger: "infi", replacement: "\\int_{-\\infty}^{\\infty} $0 \\, d${1:x} $2", options: "mA" },

    { trigger: /arc\\(sin|cos|tan)/, replacement: "\\arc[[0]]", options: "rmA", priority: 2 },
    { trigger: /([^\\])(arcsin|sin|arccos|cos|arctan|tan|csc|sec|cot)/, replacement: "[[0]]\\[[1]]", options: "rmA" },
    { trigger: /\\(arcsin|sin|arccos|cos|arctan|tan|csc|sec|cot)([A-Za-gi-z])/, replacement: "\\[[0]] [[1]]", options: "rmA" },
    { trigger: /\\(sinh|cosh|tanh|coth)([A-Za-z])/, replacement: "\\[[0]] [[1]]", options: "rmA" },

    { trigger: "U", replacement: "\\underbrace{ ${VISUAL} }_{ $0 }", options: "mA" },
    { trigger: "O", replacement: "\\overbrace{ ${VISUAL} }^{ $0 }", options: "mA" },
    { trigger: "B", replacement: "\\underset{ $0 }{ ${VISUAL} }", options: "mA" },
    { trigger: "C", replacement: "\\cancel{ ${VISUAL} }", options: "mA" },
    { trigger: "K", replacement: "\\cancelto{ $0 }{ ${VISUAL} }", options: "mA" },
    { trigger: "S", replacement: "\\sqrt{ ${VISUAL} }", options: "mA" },

    { trigger: "kbt", replacement: "k_{B}T", options: "mA" },
    { trigger: "msun", replacement: "M_{\\odot}", options: "mA" },

    { trigger: "dag", replacement: "^{\\dagger}", options: "mA" },
    { trigger: "o+", replacement: "\\oplus ", options: "mA" },
    { trigger: "ox", replacement: "\\otimes ", options: "mA" },
    { trigger: "bra", replacement: "\\bra{$0} $1", options: "mA" },
    { trigger: "ket", replacement: "\\ket{$0} $1", options: "mA" },
    { trigger: "brk", replacement: "\\braket{ $0 | $1 } $2", options: "mA" },
    { trigger: "outer", replacement: "\\ket{${0:\\psi}} \\bra{${0:\\psi}} $1", options: "mA" },

    { trigger: "pu", replacement: "\\pu{ $0 }", options: "mA" },
    { trigger: "cee", replacement: "\\ce{ $0 }", options: "mA" },
    { trigger: "he4", replacement: "{}^{4}_{2}He ", options: "mA" },
    { trigger: "he3", replacement: "{}^{3}_{2}He ", options: "mA" },
    { trigger: "iso", replacement: "{}^{${0:4}}_{${1:2}}${2:He}", options: "mA" },

    { trigger: "pmat", replacement: "\\begin{pmatrix}\n$0\n\\end{pmatrix}", options: "MA" },
    { trigger: "bmat", replacement: "\\begin{bmatrix}\n$0\n\\end{bmatrix}", options: "MA" },
    { trigger: "Bmat", replacement: "\\begin{Bmatrix}\n$0\n\\end{Bmatrix}", options: "MA" },
    { trigger: "vmat", replacement: "\\begin{vmatrix}\n$0\n\\end{vmatrix}", options: "MA" },
    { trigger: "Vmat", replacement: "\\begin{Vmatrix}\n$0\n\\end{Vmatrix}", options: "MA" },
    { trigger: "matrix", replacement: "\\begin{matrix}\n$0\n\\end{matrix}", options: "MA" },

    { trigger: "pmat", replacement: "\\begin{pmatrix}$0\\end{pmatrix}", options: "nA" },
    { trigger: "bmat", replacement: "\\begin{bmatrix}$0\\end{bmatrix}", options: "nA" },
    { trigger: "Bmat", replacement: "\\begin{Bmatrix}$0\\end{Bmatrix}", options: "nA" },
    { trigger: "vmat", replacement: "\\begin{vmatrix}$0\\end{vmatrix}", options: "nA" },
    { trigger: "Vmat", replacement: "\\begin{Vmatrix}$0\\end{Vmatrix}", options: "nA" },
    { trigger: "matrix", replacement: "\\begin{matrix}$0\\end{matrix}", options: "nA" },

    { trigger: "cases", replacement: "\\begin{cases}\n$0\n\\end{cases}", options: "mA" },
    { trigger: "align", replacement: "\\begin{align}\n$0\n\\end{align}", options: "mA" },
    { trigger: "array", replacement: "\\begin{array}\n$0\n\\end{array}", options: "mA" },

    { trigger: "avg", replacement: "\\langle $0 \\rangle $1", options: "mA" },
    { trigger: "norm", replacement: "\\lvert $0 \\rvert $1", options: "mA", priority: 1 },
    { trigger: "Norm", replacement: "\\lVert $0 \\rVert $1", options: "mA", priority: 1 },
    { trigger: "ceil", replacement: "\\lceil $0 \\rceil $1", options: "mA" },
    { trigger: "floor", replacement: "\\lfloor $0 \\rfloor $1", options: "mA" },
    { trigger: "mod", replacement: "|$0|$1", options: "mA" },
    { trigger: "(", replacement: "(${VISUAL})", options: "mA" },
    { trigger: "[", replacement: "[${VISUAL}]", options: "mA" },
    { trigger: "{", replacement: "{${VISUAL}}", options: "mA" },
    { trigger: "(", replacement: "($0)$1", options: "mA" },
    { trigger: "{", replacement: "{$0}$1", options: "mA" },
    { trigger: "[", replacement: "[$0]$1", options: "mA" },
    { trigger: "lr(", replacement: "\\left( $0 \\right) $1", options: "mA" },
    { trigger: "lr{", replacement: "\\left\\{ $0 \\right\\} $1", options: "mA" },
    { trigger: "lr[", replacement: "\\left[ $0 \\right] $1", options: "mA" },
    { trigger: "lr|", replacement: "\\left| $0 \\right| $1", options: "mA" },
    { trigger: "lra", replacement: "\\left< $0 \\right> $1", options: "mA" },
    { trigger: "ol", replacement: "\\overline{$0}$1", options: "mA" },
    { trigger: /([A-Za-z])rf/, replacement: "[[0]]^{ \\overline{ $0 } }", options: "rmA" },
    { trigger: /([A-Za-z])ff/, replacement: "[[0]]^{ \\underline{ $0 } }", options: "rmA" },

    {
      trigger: "tayl",
      replacement: "${0:f}(${1:x} + ${2:h}) = ${0:f}(${1:x}) + ${0:f}'(${1:x})${2:h} + ${0:f}''(${1:x}) \\frac{${2:h}^{2}}{2!} + \\dots$3",
      options: "mA"
    },
    {
      trigger: /iden(\d)/,
      replacement: (match) => {
        const n = parseInt(match[1], 10);
        const arr = [];
        for (let j = 0; j < n; j++) {
          const row = [];
          for (let i = 0; i < n; i++) row.push(i === j ? 1 : 0);
          arr.push(row.join(' & '));
        }
        return '\\begin{pmatrix}\n' + arr.join(' \\\\\n') + '\n\\end{pmatrix}';
      },
      options: "mA"
    }
  ];

  function escapeRegexLiteral(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  const COMPILED_SNIPPETS = RAW_LATEX_SUITE_SNIPPETS.map((rawSnip) => {
    const opts = rawSnip.options || '';
    const isRegex = rawSnip.trigger instanceof RegExp || opts.includes('r');
    const isVisual = typeof rawSnip.replacement === 'string' && rawSnip.replacement.includes('${VISUAL}');
    const priority = rawSnip.priority || 0;

    let patternStr;
    if (rawSnip.trigger instanceof RegExp) {
      patternStr = expandVars(rawSnip.trigger.source);
    } else if (isRegex) {
      patternStr = expandVars(String(rawSnip.trigger));
    } else {
      patternStr = escapeRegexLiteral(String(rawSnip.trigger));
    }

    if (opts.includes('w')) {
      patternStr = '(?:^|(?<![A-Za-z0-9_]))(?:' + patternStr + ')';
    }

    const compiledRegex = new RegExp('(?:' + patternStr + ')$');
    const staticLen = (!isRegex && typeof rawSnip.trigger === 'string') ? rawSnip.trigger.length : 0;

    return {
      ...rawSnip,
      opts,
      isRegex,
      isVisual,
      priority,
      staticLen,
      compiledRegex
    };
  }).sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.staticLen - a.staticLen;
  });

  function checkSnippetModeMatch(snip, mathZone) {
    const opts = snip.opts;
    if (!mathZone) {
      return opts.includes('t');
    }
    if (opts.includes('m')) return true;
    if (opts.includes('M') && mathZone.isBlock) return true;
    if (opts.includes('n') && !mathZone.isBlock) return true;
    return false;
  }

  function buildReplacementWithTabstops(templateStr, baseOffset) {
    const tokenRe = /\$\{(\d+):([^}]*)\}|\$(\d+)/g;
    let plain = '';
    let lastIdx = 0;
    const rawStops = new Map();
    let m;

    while ((m = tokenRe.exec(templateStr)) !== null) {
      plain += templateStr.slice(lastIdx, m.index);
      const stopIdx = parseInt(m[1] !== undefined ? m[1] : m[3], 10);
      const defaultVal = m[2] !== undefined ? m[2] : '';
      const start = baseOffset + plain.length;
      plain += defaultVal;
      const end = baseOffset + plain.length;

      if (!rawStops.has(stopIdx)) rawStops.set(stopIdx, []);
      rawStops.get(stopIdx).push({ start, end });
      lastIdx = tokenRe.lastIndex;
    }
    plain += templateStr.slice(lastIdx);

    const sortedIndices = Array.from(rawStops.keys()).sort((a, b) => a - b);
    const stops = sortedIndices.map(idx => ({ index: idx, ranges: rawStops.get(idx) }));

    return { plain, stops };
  }

  function shiftTabstopFrame(frame, thresholdPos, delta) {
    if (!frame || delta === 0) return;
    frame.stops.forEach((st) => {
      st.ranges.forEach((r) => {
        if (r.start >= thresholdPos) {
          r.start += delta;
          r.end += delta;
        }
      });
    });
  }

  function clearAllTabstops() {
    activeTabstops = null;
    tabstopStack = [];
  }

  function activateNewTabstops(stops, matchStart, netDelta) {
    tabstopStack.forEach(frame => shiftTabstopFrame(frame, matchStart, netDelta));

    if (stops.length > 0) {
      const firstRange = stops[0].ranges[0];
      const hasMultipleSteps = !(stops.length === 1 && firstRange.start === firstRange.end);

      if (hasMultipleSteps) {
        if (activeTabstops && activeTabstops.currentStep + 1 < activeTabstops.stops.length) {
          const remaining = activeTabstops.stops.slice(activeTabstops.currentStep + 1).map(st => ({
            index: st.index,
            ranges: st.ranges.map(r => ({
              start: r.start >= matchStart ? r.start + netDelta : r.start,
              end: r.end >= matchStart ? r.end + netDelta : r.end
            }))
          }));
          tabstopStack.push({ stops: remaining, currentStep: -1 });
        }
        activeTabstops = { stops, currentStep: 0 };
      } else if (activeTabstops) {
        shiftTabstopFrame(activeTabstops, matchStart, netDelta);
      }
      return { start: firstRange.start, end: firstRange.end };
    }

    if (activeTabstops) {
      shiftTabstopFrame(activeTabstops, matchStart, netDelta);
    }
    return null;
  }

  function runLatexSuiteMatch(md, caret, requireAuto, isManualTab = false) {
    const before = md.slice(0, caret);
    const after = md.slice(caret);
    const mathZone = getMathZoneAt(md, caret);

    for (const snip of COMPILED_SNIPPETS) {
      if (snip.isVisual) continue;
      const isAuto = snip.opts.includes('A');
      if (requireAuto && !isAuto) continue;
      if (isManualTab && isAuto) continue;
      if (!checkSnippetModeMatch(snip, mathZone)) continue;

      const match = snip.compiledRegex.exec(before);
      if (!match) continue;

      const matchedStr = match[0];
      const matchStart = before.length - matchedStr.length;

      if (snip.isRegex && typeof snip.replacement === 'string' && snip.replacement.startsWith('[[0]]\\[[1]]')) {
        if (match[1] === '\\') continue;
      }

      let resolvedTemplate;
      if (typeof snip.replacement === 'function') {
        resolvedTemplate = snip.replacement(match);
      } else {
        resolvedTemplate = snip.replacement.replace(/\[\[(\d+)\]\]/g, (_, idxStr) => {
          const idx = parseInt(idxStr, 10) + 1;
          return match[idx] !== undefined ? match[idx] : '';
        });
      }

      const { plain, stops } = buildReplacementWithTabstops(resolvedTemplate, matchStart);
      const newMd = before.slice(0, matchStart) + plain + after;
      const netDelta = plain.length - matchedStr.length;

      const sel = activateNewTabstops(stops, matchStart, netDelta);
      if (sel) {
        return { md: newMd, selection: sel };
      }

      const endPos = matchStart + plain.length;
      return {
        md: newMd,
        selection: { start: endPos, end: endPos }
      };
    }

    return null;
  }

  function tryApplyVisualLatexSnippet(md, selRange, keyChar) {
    if (selRange.isCollapsed) return null;
    const mathZone = getMathZoneAt(md, selRange.start);
    if (!mathZone || selRange.end > mathZone.closeStart) return null;

    const visualSnip = COMPILED_SNIPPETS.find(s =>
      s.isVisual &&
      s.opts.includes('A') &&
      s.trigger === keyChar &&
      checkSnippetModeMatch(s, mathZone)
    );
    if (!visualSnip) return null;

    const selectedText = md.slice(selRange.start, selRange.end);
    const resolvedTemplate = visualSnip.replacement.replace(/\$\{VISUAL\}/g, selectedText);
    const { plain, stops } = buildReplacementWithTabstops(resolvedTemplate, selRange.start);
    const newMd = md.slice(0, selRange.start) + plain + md.slice(selRange.end);
    const netDelta = plain.length - selectedText.length;

    const sel = activateNewTabstops(stops, selRange.start, netDelta);
    if (sel) {
      return { md: newMd, selection: sel };
    }

    const endPos = selRange.start + plain.length;
    return { md: newMd, selection: { start: endPos, end: endPos } };
  }

  function updateTabstopsOnEdit(oldMd, newMd, newCaret) {
    if (!activeTabstops) return { md: newMd, caret: newCaret };

    const curStop = activeTabstops.stops[activeTabstops.currentStep];
    if (!curStop || curStop.ranges.length === 0) {
      clearAllTabstops();
      return { md: newMd, caret: newCaret };
    }

    const primary = curStop.ranges[0];
    const delta = newMd.length - oldMd.length;
    const newPrimaryEnd = primary.end + delta;

    if (newCaret < primary.start || newCaret > newPrimaryEnd || newPrimaryEnd < primary.start) {
      clearAllTabstops();
      return { md: newMd, caret: newCaret };
    }

    const newValue = newMd.slice(primary.start, newPrimaryEnd);

    if (curStop.ranges.length === 1) {
      primary.end = newPrimaryEnd;
      activeTabstops.stops.forEach((st, sIdx) => {
        if (sIdx === activeTabstops.currentStep) return;
        st.ranges.forEach(r => {
          if (r.start >= primary.start) {
            r.start += delta;
            r.end += delta;
          }
        });
      });
      tabstopStack.forEach(frame => shiftTabstopFrame(frame, primary.start, delta));
      return { md: newMd, caret: newCaret };
    }

    const oldRangesSnapshot = activeTabstops.stops.map(st => ({
      index: st.index,
      ranges: st.ranges.map(r => ({ ...r }))
    }));

    const allPrimaryClones = curStop.ranges.map((r, cloneIdx) => ({
      cloneIdx,
      oldStart: r.start,
      oldEnd: r.end
    }));

    let workingMd = newMd;
    let finalCaret = newCaret;
    const shiftRecords = [{ pos: primary.start, delta }];

    for (let c = 1; c < allPrimaryClones.length; c++) {
      const clone = allPrimaryClones[c];
      let curShift = 0;
      for (const rec of shiftRecords) {
        if (rec.pos <= clone.oldStart) curShift += rec.delta;
      }
      const curStart = clone.oldStart + curShift;
      const curEnd = clone.oldEnd + curShift;
      const cloneDelta = newValue.length - (curEnd - curStart);

      workingMd = workingMd.slice(0, curStart) + newValue + workingMd.slice(curEnd);
      if (curStart <= finalCaret) {
        finalCaret += cloneDelta;
      }
      shiftRecords.push({ pos: clone.oldStart, delta: cloneDelta });
    }

    activeTabstops.stops = oldRangesSnapshot.map((st, sIdx) => ({
      index: st.index,
      ranges: st.ranges.map((r) => {
        let startShift = 0;
        for (const rec of shiftRecords) {
          if (rec.pos < r.start) startShift += rec.delta;
        }
        const newStart = r.start + startShift;
        if (sIdx === activeTabstops.currentStep) {
          return { start: newStart, end: newStart + newValue.length };
        }
        let endShift = 0;
        for (const rec of shiftRecords) {
          if (rec.pos < r.end) endShift += rec.delta;
        }
        return { start: newStart, end: r.end + endShift };
      })
    }));

    const totalDelta = workingMd.length - oldMd.length;
    tabstopStack.forEach(frame => shiftTabstopFrame(frame, primary.start, totalDelta));

    return { md: workingMd, caret: finalCaret };
  }

  // ==========================================
  // 11. 本機資料夾 .md 雙向同步與跨分頁連動引擎
  // ==========================================
  const folderBtn = document.getElementById('vmd-folder-btn');
  const newFileBtn = document.getElementById('vmd-new-file-btn');
  const fileStatusEl = document.getElementById('vmd-file-status');
  const newFileBar = document.getElementById('vmd-new-file-bar');
  const newFileInput = document.getElementById('vmd-new-file-input');
  const newFileConfirm = document.getElementById('vmd-new-file-confirm');
  const newFileCancel = document.getElementById('vmd-new-file-cancel');

  let fsWriteTimer = null;
  let pendingFsWrite = null;
  let fsWriteGeneration = 0;
  let fsDirty = false;
  let folderState = 'unlinked';
  let linkedFolderName = '';
  let currentFileName = '';
  let lastKnownDiskMtime = 0;

  function sendFsMessage(payload) {
    return new Promise((resolve) => {
      if (!isExtensionContextValid()) {
        resolve({ ok: false });
        return;
      }
      try {
        chrome.runtime.sendMessage(payload, (res) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false });
          } else {
            resolve(res || { ok: false });
          }
        });
      } catch (_) {
        resolve({ ok: false });
      }
    });
  }

  function resolveLocalMarkdownNote(target) {
    const normalize = (value) => String(value || '')
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '')
      .replace(/\.md$/i, '')
      .toLocaleLowerCase();
    const requested = normalize(target);
    const exact = localMarkdownFiles.find((file) => normalize(file.name) === requested);
    if (exact) return exact;

    const basename = requested.split('/').pop();
    const matches = localMarkdownFiles.filter((file) =>
      normalize(file.name).split('/').pop() === basename
    );
    return matches.length === 1 ? matches[0] : null;
  }

  function normalizeHeadingText(value) {
    return String(value || '')
      .replace(/^#{1,6}\s*/, '')
      .replace(/\s+#+\s*$/, '')
      .replace(/[*`~_=]/g, '')
      .trim()
      .toLocaleLowerCase();
  }

  function invalidateWikilinkPreviewCache() {
    wikilinkPreviewCacheVersion++;
    wikilinkPreviewCache.clear();
  }

  async function readNoteForPreview(fileName) {
    if (wikilinkPreviewCache.has(fileName)) return wikilinkPreviewCache.get(fileName);
    const cacheVersion = wikilinkPreviewCacheVersion;
    const response = await sendFsMessage({ type: 'VMD_FS_READ_PREVIEW', fileName });
    if (!response.ok) throw new Error(response.error || `無法讀取「${fileName}」`);
    if (cacheVersion !== wikilinkPreviewCacheVersion) return readNoteForPreview(fileName);
    wikilinkPreviewCache.set(fileName, response.content || '');
    return response.content || '';
  }

  function renderWikilinkPreviewMarkdown(markdown, targetHeading) {
    wikilinkPreviewContent.replaceChildren();
    const targetKey = normalizeHeadingText(targetHeading);
    let targetElement = null;
    String(markdown || '').split('\n').forEach((line) => {
      const element = document.createElement('div');
      const heading = line.match(/^(#{1,6})[ \t]+(.+?)\s*#*\s*$/);
      if (heading) {
        element.className = 'vmd-wikilink-preview-line vmd-wikilink-preview-heading';
        element.innerHTML = renderMarkdownWithMath(heading[2]);
        if (!targetElement && targetKey && normalizeHeadingText(heading[2]) === targetKey) {
          targetElement = element;
        }
      } else {
        element.className = 'vmd-wikilink-preview-line';
        element.innerHTML = renderMarkdownWithMath(line);
      }
      wikilinkPreviewContent.appendChild(element);
    });
    wikilinkPreviewContent.scrollTop = targetElement ? targetElement.offsetTop : 0;
  }

  function closeWikilinkPreview() {
    wikilinkPreviewRequest++;
    clearTimeout(wikilinkPreviewTimer);
    clearTimeout(wikilinkPreviewCloseTimer);
    wikilinkPreview.classList.add('vmd-hidden');
    wikilinkPreviewTarget = null;
    isWikilinkPreviewHovered = false;
  }

  async function showWikilinkPreview(link) {
    const request = ++wikilinkPreviewRequest;
    const file = resolveLocalMarkdownNote(link.dataset.target);
    wikilinkPreviewTarget = file ? { file, heading: link.dataset.heading || '' } : null;
    wikilinkPreviewPath.textContent = file ? file.name : (link.dataset.target || '');
    wikilinkPreviewContent.replaceChildren();

    if (!file) {
      const missing = document.createElement('div');
      missing.className = 'vmd-wikilink-preview-message';
      missing.textContent = `找不到筆記：${link.dataset.target || ''}`;
      wikilinkPreviewContent.appendChild(missing);
      wikilinkPreviewOpenButton.disabled = true;
    } else {
      wikilinkPreviewOpenButton.disabled = false;
      try {
        const markdown = await readNoteForPreview(file.name);
        if (request !== wikilinkPreviewRequest) return;
        renderWikilinkPreviewMarkdown(markdown, link.dataset.heading || '');
      } catch (error) {
        if (request !== wikilinkPreviewRequest) return;
        const message = document.createElement('div');
        message.className = 'vmd-wikilink-preview-message';
        message.textContent = error.message || '無法讀取筆記';
        wikilinkPreviewContent.appendChild(message);
      }
    }

    if (request !== wikilinkPreviewRequest) return;
    const anchorRect = link.getBoundingClientRect();
    const width = Math.min(440, window.innerWidth - 16);
    const height = Math.min(420, window.innerHeight - 16);
    let left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - width - 8));
    let top = anchorRect.bottom + 8;
    if (top + height > window.innerHeight - 8) top = Math.max(8, anchorRect.top - height - 8);
    wikilinkPreview.style.width = width + 'px';
    wikilinkPreview.style.maxHeight = height + 'px';
    wikilinkPreview.style.left = left + 'px';
    wikilinkPreview.style.top = top + 'px';
    wikilinkPreview.classList.remove('vmd-hidden');
  }

  function scheduleWikilinkPreview(link, ctrlHeld = false) {
    wikilinkHoverTarget = link;
    clearTimeout(wikilinkPreviewTimer);
    clearTimeout(wikilinkPreviewCloseTimer);
    if (!ctrlHeld &&
        !document.body.classList.contains('vmd-ctrl-down')) return;
    wikilinkPreviewTimer = setTimeout(() => showWikilinkPreview(link), 200);
  }

  async function openWikilinkInEditor(target, heading = '') {
    const file = resolveLocalMarkdownNote(target);
    if (!file) {
      console.warn(`找不到筆記：${target}`);
      return;
    }
    closeWikilinkPreview();
    if (file.name !== currentFileName) await loadDiskFileIntoEditor(file.name, false);
    if (currentFileName !== file.name) return;
    if (heading) {
      const markdown = serializeToMarkdown();
      const lines = markdown.split('\n');
      let offset = 0;
      for (const line of lines) {
        const match = line.match(/^(#{1,6})[ \t]+(.+?)\s*#*\s*$/);
        if (match && normalizeHeadingText(match[2]) === normalizeHeadingText(heading)) {
          editor.focus();
          renderFromMarkdown(markdown, offset, -1, true);
          return;
        }
        offset += line.length + 1;
      }
    }
    editor.focus();
  }

  wikilinkPreview.addEventListener('mouseenter', () => {
    isWikilinkPreviewHovered = true;
    clearTimeout(wikilinkPreviewCloseTimer);
  });
  wikilinkPreview.addEventListener('mouseleave', () => {
    isWikilinkPreviewHovered = false;
    wikilinkPreviewCloseTimer = setTimeout(closeWikilinkPreview, 180);
  });
  wikilinkPreviewOpenButton.addEventListener('click', () => {
    if (wikilinkPreviewTarget) {
      openWikilinkInEditor(wikilinkPreviewTarget.file.name, wikilinkPreviewTarget.heading);
    }
  });
  document.addEventListener('mousemove', (event) => {
    const link = event.target.closest && event.target.closest('.ob-wikilink-rendered');
    if (link && editor.contains(link)) {
      scheduleWikilinkPreview(link, event.ctrlKey || event.metaKey);
      return;
    }
    wikilinkHoverTarget = null;
    clearTimeout(wikilinkPreviewTimer);
    if (!isWikilinkPreviewHovered) {
      clearTimeout(wikilinkPreviewCloseTimer);
      wikilinkPreviewCloseTimer = setTimeout(closeWikilinkPreview, 180);
    }
  }, true);
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !wikilinkPreview.classList.contains('vmd-hidden')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeWikilinkPreview();
      return;
    }
    if ((event.key === 'Control' || event.key === 'Meta') && wikilinkHoverTarget) {
      scheduleWikilinkPreview(wikilinkHoverTarget, true);
    }
  }, true);
  window.addEventListener('keyup', (event) => {
    if (event.key === 'Control' || event.key === 'Meta') {
      clearTimeout(wikilinkPreviewTimer);
      if (!isWikilinkPreviewHovered) closeWikilinkPreview();
    }
  }, true);

  function renderSidebarFiles() {
    sidebarFileList.innerHTML = '';
    const query = sidebarFileSearch.value.trim().toLowerCase();
    const root = { name: '', path: '', folders: new Map(), files: [] };
    const allFolderPaths = new Set();
    localMarkdownFiles.forEach((file) => {
      const parts = file.name.replace(/\\/g, '/').split('/').filter(Boolean).slice(0, -1);
      let path = '';
      parts.forEach((part) => {
        path = path ? path + '/' + part : part;
        allFolderPaths.add(path);
      });
    });
    const hasExpandedFolders = Array.from(allFolderPaths).some((path) => !collapsedFolders.has(path));
    folderCollapseAllButton.textContent = hasExpandedFolders ? '▾' : '▸';
    folderCollapseAllButton.title = hasExpandedFolders ? '全部收闔' : '全部展開';
    folderCollapseAllButton.disabled = allFolderPaths.size === 0;
    const matchingFiles = localMarkdownFiles.filter((file) =>
      !query || file.name.toLowerCase().includes(query)
    );

    matchingFiles.forEach((file) => {
      const parts = file.name.replace(/\\/g, '/').split('/').filter(Boolean);
      if (parts.length === 0) return;
      const fileName = parts.pop();
      let node = root;
      let path = '';
      parts.forEach((folderName) => {
        path = path ? path + '/' + folderName : folderName;
        if (!node.folders.has(folderName)) {
          node.folders.set(folderName, { name: folderName, path, folders: new Map(), files: [] });
        }
        node = node.folders.get(folderName);
      });
      node.files.push({ ...file, name: file.name.replace(/\\/g, '/'), baseName: fileName });
    });

    if (matchingFiles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vmd-sb-empty';
      empty.textContent = localMarkdownFiles.length ? '找不到符合的檔案' : '尚無本機 Markdown 檔案';
      sidebarFileList.appendChild(empty);
      return;
    }

    function renderFile(file, container, depth) {
      const row = document.createElement('div');
      row.className = 'vmd-sb-file-row';
      row.style.paddingLeft = (depth * 12) + 'px';

      if (renamingFileName === file.name) {
        const input = document.createElement('input');
        input.className = 'vmd-file-rename-input';
        input.value = file.baseName;
        input.setAttribute('aria-label', '重新命名 ' + file.name);
        input.addEventListener('keydown', (event) => {
          event.stopImmediatePropagation();
          if (event.key === 'Enter') {
            event.preventDefault();
            const parentPath = file.name.includes('/')
              ? file.name.slice(0, file.name.lastIndexOf('/') + 1)
              : '';
            const rawName = input.value.trim();
            const target = /[\\/]/.test(rawName) ? rawName : parentPath + rawName;
            commitFileRename(file.name, target);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            renamingFileName = '';
            renderSidebarFiles();
          }
        });
        row.appendChild(input);
        container.appendChild(row);
        setTimeout(() => {
          input.focus();
          input.select();
        }, 0);
        return;
      }

      const fileButton = document.createElement('button');
      fileButton.type = 'button';
      fileButton.className = 'vmd-sb-file-item';
      if (file.name === currentFileName) fileButton.classList.add('vmd-active-file');
      fileButton.textContent = file.baseName;
      fileButton.title = file.name;
      fileButton.addEventListener('click', () => {
        if (file.name !== currentFileName) loadDiskFileIntoEditor(file.name, false);
      });
      row.appendChild(fileButton);

      const actions = document.createElement('div');
      actions.className = 'vmd-file-actions';
      const renameButton = document.createElement('button');
      renameButton.type = 'button';
      renameButton.className = 'vmd-file-action';
      renameButton.textContent = '✎';
      renameButton.title = '重新命名';
      renameButton.addEventListener('click', (event) => {
        event.stopPropagation();
        renamingFileName = file.name;
        renderSidebarFiles();
      });
      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'vmd-file-action';
      deleteButton.textContent = '×';
      deleteButton.title = '刪除檔案';
      deleteButton.addEventListener('click', (event) => {
        event.stopPropagation();
        deleteMarkdownFile(file.name);
      });
      actions.append(renameButton, deleteButton);
      row.appendChild(actions);
      container.appendChild(row);
    }

    function renderFolder(node, container, depth) {
      const folders = Array.from(node.folders.values())
        .sort((a, b) => a.name.localeCompare(b.name));
      const files = node.files.sort((a, b) => a.baseName.localeCompare(b.baseName));

      folders.forEach((folder) => {
        const collapsed = !query && collapsedFolders.has(folder.path);
        const row = document.createElement('div');
        row.className = 'vmd-sb-folder-row';
        row.style.paddingLeft = (depth * 12) + 'px';
        row.setAttribute('aria-expanded', String(!collapsed));
        const caret = document.createElement('span');
        caret.className = 'vmd-sb-folder-caret';
        caret.textContent = collapsed ? '▸' : '▾';
        const label = document.createElement('span');
        label.className = 'vmd-sb-folder-name';
        label.textContent = folder.name;
        row.append(caret, label);
        row.addEventListener('click', () => {
          if (collapsedFolders.has(folder.path)) collapsedFolders.delete(folder.path);
          else collapsedFolders.add(folder.path);
          renderSidebarFiles();
        });
        container.appendChild(row);
        if (!collapsed) renderFolder(folder, container, depth + 1);
      });

      files.forEach((file) => renderFile(file, container, depth));
    }

    renderFolder(root, sidebarFileList, 0);
  }

  folderCollapseAllButton.addEventListener('click', () => {
    const paths = new Set();
    localMarkdownFiles.forEach((file) => {
      const parts = file.name.replace(/\\/g, '/').split('/').filter(Boolean).slice(0, -1);
      let path = '';
      parts.forEach((part) => {
        path = path ? path + '/' + part : part;
        paths.add(path);
      });
    });
    const shouldCollapse = Array.from(paths).some((path) => !collapsedFolders.has(path));
    collapsedFolders = shouldCollapse ? paths : new Set();
    renderSidebarFiles();
  });

  function refreshOutline() {
    if (!sidebarOutlineList) return;
    sidebarOutlineList.innerHTML = '';
    const md = serializeToMarkdown();
    const lines = md.split('\n');
    const blockMathZones = findAllMathZones(md).filter((zone) => zone.isBlock);
    let inCodeFence = false;
    let offset = 0;
    const headings = [];
    const headingCounts = new Map();

    lines.forEach((line, lineIndex) => {
      const lineStart = offset;
      const isFence = /^\s*```/.test(line);
      if (isFence) {
        inCodeFence = !inCodeFence;
        offset += line.length + 1;
        return;
      }

      const inBlockMath = blockMathZones.some((zone) => lineStart >= zone.openStart && lineStart <= zone.closeEnd);
      if (!inCodeFence && !inBlockMath) {
        const heading = line.match(/^(#{1,6})[ \t]+(.+?)\s*#*\s*$/);
        if (heading) {
          const level = heading[1].length;
          const text = heading[2].trim();
          const countKey = level + ':' + text.toLocaleLowerCase();
          const duplicate = headingCounts.get(countKey) || 0;
          headingCounts.set(countKey, duplicate + 1);
          headings.push({
            level,
            text,
            lineStart,
            key: countKey + ':' + duplicate,
            children: []
          });
        }
      }
      offset += line.length + 1;
    });

    const roots = [];
    const stack = [];
    headings.forEach((heading) => {
      while (stack.length && stack[stack.length - 1].level >= heading.level) stack.pop();
      if (stack.length) stack[stack.length - 1].children.push(heading);
      else roots.push(heading);
      stack.push(heading);
    });

    if (headings.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'vmd-sb-empty';
      empty.textContent = '沒有標題';
      sidebarOutlineList.appendChild(empty);
      outlineCollapseAllButton.disabled = true;
      outlineCollapseAllButton.textContent = '▾';
      outlineCollapseAllButton.title = '沒有可折疊的標題';
      return;
    }

    function renderHeadingTree(nodes, container, depth) {
      nodes.forEach((heading) => {
        const row = document.createElement('div');
        row.className = 'vmd-sb-outline-row';
        row.style.paddingLeft = (4 + depth * 12) + 'px';
        const isCollapsed = collapsedHeadings.has(heading.key);
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'vmd-sb-outline-toggle';
        toggle.textContent = heading.children.length ? (isCollapsed ? '▸' : '▾') : '';
        toggle.disabled = heading.children.length === 0;
        toggle.setAttribute('aria-expanded', String(!isCollapsed));
        if (heading.children.length) {
          toggle.title = isCollapsed ? '展開子標題' : '收闔子標題';
          toggle.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (collapsedHeadings.has(heading.key)) collapsedHeadings.delete(heading.key);
            else collapsedHeadings.add(heading.key);
            refreshOutline();
          });
        }

        const label = document.createElement('button');
        label.type = 'button';
        label.className = 'vmd-sb-outline-item';
        label.innerHTML = renderInlineMarkdownCell(heading.text);
        label.title = heading.text;
        label.addEventListener('click', () => {
          const currentMd = serializeToMarkdown();
          editor.focus();
          renderFromMarkdown(currentMd, heading.lineStart, -1, true);
        });
        row.append(toggle, label);
        container.appendChild(row);

        if (heading.children.length && !isCollapsed) {
          renderHeadingTree(heading.children, container, depth + 1);
        }
      });
    }

    const allHeadingKeys = headings.filter((heading) => heading.children.length).map((heading) => heading.key);
    const allCollapsed = allHeadingKeys.length > 0 && allHeadingKeys.every((key) => collapsedHeadings.has(key));
    outlineCollapseAllButton.disabled = allHeadingKeys.length === 0;
    outlineCollapseAllButton.textContent = allCollapsed ? '▸' : '▾';
    outlineCollapseAllButton.title = allCollapsed ? '全部展開' : '全部收闔';
    renderHeadingTree(roots, sidebarOutlineList, 0);
  }

  outlineCollapseAllButton.addEventListener('click', () => {
    const buttons = Array.from(sidebarOutlineList.querySelectorAll('.vmd-sb-outline-toggle:not(:disabled)'));
    const isExpanded = buttons.some((button) => button.getAttribute('aria-expanded') === 'true');
    const md = serializeToMarkdown();
    const headingKeys = [];
    const lines = md.split('\n');
    const blockMathZones = findAllMathZones(md).filter((zone) => zone.isBlock);
    let lineStart = 0;
    const counts = new Map();
    let inFence = false;
    lines.forEach((line) => {
      const isFence = /^\s*```/.test(line);
      if (isFence) inFence = !inFence;
      const inBlockMath = blockMathZones.some((zone) =>
        lineStart >= zone.openStart && lineStart <= zone.closeEnd
      );
      const match = !inFence && !inBlockMath && line.match(/^(#{1,6})[ \t]+(.+?)\s*#*\s*$/);
      if (match) {
        const countKey = match[1].length + ':' + match[2].trim().toLocaleLowerCase();
        const duplicate = counts.get(countKey) || 0;
        counts.set(countKey, duplicate + 1);
        headingKeys.push({ key: countKey + ':' + duplicate, level: match[1].length });
      }
      lineStart += line.length + 1;
    });
    const parentKeys = new Set();
    const stack = [];
    headingKeys.forEach((heading) => {
      while (stack.length && stack[stack.length - 1].level >= heading.level) stack.pop();
      if (stack.length) parentKeys.add(stack[stack.length - 1].key);
      stack.push(heading);
    });
    collapsedHeadings = isExpanded ? parentKeys : new Set();
    refreshOutline();
  });

  function collectFindMatches(mdText = serializeToMarkdown()) {
    const query = findInput.value;
    if (!query) return [];
    const source = findUseRegex
      ? query
      : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let regex;
    try {
      regex = new RegExp(source, 'g' + (findCaseSensitive ? '' : 'i'));
      findInput.title = '';
    } catch (err) {
      findInput.title = err.message;
      return null;
    }

    const matches = [];
    let match;
    while ((match = regex.exec(mdText)) !== null) {
      matches.push({ start: match.index, end: match.index + match[0].length, text: match[0] });
      if (match[0].length === 0) regex.lastIndex++;
    }
    return matches;
  }

  function updateReplaceCount(matches = collectFindMatches()) {
    if (!matches) {
      replaceCount.textContent = '正規表達式錯誤';
      return;
    }
    const current = activeFindMatch >= 0 && activeFindMatch < matches.length
      ? activeFindMatch + 1
      : 0;
    replaceCount.textContent = current + ' / ' + matches.length;
  }

  function openReplaceBar() {
    if (replaceBar.classList.contains('vmd-hidden')) {
      const selection = getSelectionMarkdownRange();
      if (selection && selection.end > selection.start) {
        const selectedText = serializeToMarkdown().slice(selection.start, selection.end);
        if (!selectedText.includes('\n')) findInput.value = selectedText;
      }
      replaceBar.classList.remove('vmd-hidden');
      activeFindMatch = -1;
      updateReplaceCount();
      findInput.focus();
      findInput.select();
      return;
    }
    findInput.focus();
  }

  function closeReplaceBar() {
    replaceBar.classList.add('vmd-hidden');
    editor.focus();
  }

  function runFind(direction) {
    const md = serializeToMarkdown();
    const matches = collectFindMatches(md);
    if (!matches) {
      updateReplaceCount(matches);
      return;
    }
    if (matches.length === 0) {
      activeFindMatch = -1;
      updateReplaceCount(matches);
      return;
    }

    const selection = getSelectionMarkdownRange();
    const caret = selection ? (direction > 0 ? selection.end : selection.start) : lastKnownCaret;
    let index = -1;
    if (activeFindMatch >= 0 && activeFindMatch < matches.length) {
      index = (activeFindMatch + direction + matches.length) % matches.length;
    } else if (direction > 0) {
      index = matches.findIndex((match) => match.start >= caret);
      if (index < 0) index = 0;
    } else {
      for (let i = matches.length - 1; i >= 0; i--) {
        if (matches[i].end <= caret) {
          index = i;
          break;
        }
      }
      if (index < 0) index = matches.length - 1;
    }

    activeFindMatch = index;
    const match = matches[index];
    renderFromMarkdown(md, match.start, -1, true);
    saveState(md, match.start, true);
    updateReplaceCount(matches);
  }

  function applyReplacement(replaceAll) {
    const md = serializeToMarkdown();
    const matches = collectFindMatches(md);
    if (!matches) {
      updateReplaceCount(matches);
      return;
    }
    if (matches.length === 0) {
      activeFindMatch = -1;
      updateReplaceCount(matches);
      return;
    }

    let selectedMatches;
    if (replaceAll) {
      selectedMatches = matches;
    } else {
      let index = activeFindMatch;
      if (index < 0 || index >= matches.length) {
        const caret = lastKnownCaret;
        index = matches.findIndex((match) => match.start >= caret);
        if (index < 0) index = 0;
      }
      selectedMatches = [matches[index]];
    }

    const replacement = replaceInput.value;
    let nextMd = '';
    let sourceOffset = 0;
    let newCaret = lastKnownCaret;
    selectedMatches.forEach((match) => {
      nextMd += md.slice(sourceOffset, match.start) + replacement;
      newCaret = nextMd.length;
      sourceOffset = match.end;
    });
    nextMd += md.slice(sourceOffset);
    if (nextMd === md) return;

    activeFindMatch = -1;
    editor.focus();
    renderFromMarkdown(nextMd, newCaret, -1, true);
    saveState(nextMd, newCaret, true);
    updateReplaceCount();
  }

  function toggleSidebar(side) {
    const sidebar = side === 'left' ? leftSidebar : rightSidebar;
    const willOpen = sidebar.classList.contains('vmd-hidden');
    sidebar.classList.toggle('vmd-hidden', !willOpen);

    const anySidebarOpen =
      !leftSidebar.classList.contains('vmd-hidden') ||
      !rightSidebar.classList.contains('vmd-hidden');
    if (anySidebarOpen && originalPanelWidth === null) {
      const width = panel.getBoundingClientRect().width;
      if (width < 580) {
        originalPanelWidth = panel.style.width;
        panel.style.width = '580px';
      }
    } else if (!anySidebarOpen && originalPanelWidth !== null) {
      panel.style.width = originalPanelWidth;
      originalPanelWidth = null;
    }

    if (side === 'right' && willOpen) refreshOutline();
  }

  function handleWorkspaceShortcuts(e) {
    if (panel.classList.contains('vmd-hidden')) return false;
    if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.code === 'ArrowLeft') {
      e.preventDefault();
      e.stopImmediatePropagation();
      toggleSidebar('left');
      return true;
    }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.code === 'ArrowRight') {
      e.preventDefault();
      e.stopImmediatePropagation();
      toggleSidebar('right');
      return true;
    }
    return false;
  }

  function handleReplaceShortcut(e) {
    if (panel.classList.contains('vmd-hidden')) return false;
    const isAltH = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyH';
    const isCtrlH = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.code === 'KeyH';
    if (!isAltH && !isCtrlH) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    openReplaceBar();
    return true;
  }

  sidebarFileSearch.addEventListener('input', renderSidebarFiles);
  findInput.addEventListener('input', () => {
    activeFindMatch = -1;
    updateReplaceCount();
  });
  findCaseButton.addEventListener('click', () => {
    findCaseSensitive = !findCaseSensitive;
    findCaseButton.classList.toggle('vmd-active', findCaseSensitive);
    activeFindMatch = -1;
    updateReplaceCount();
  });
  findRegexButton.addEventListener('click', () => {
    findUseRegex = !findUseRegex;
    findRegexButton.classList.toggle('vmd-active', findUseRegex);
    activeFindMatch = -1;
    updateReplaceCount();
  });
  findPrevButton.addEventListener('click', () => runFind(-1));
  findNextButton.addEventListener('click', () => runFind(1));
  replaceOneButton.addEventListener('click', () => applyReplacement(false));
  replaceAllButton.addEventListener('click', () => applyReplacement(true));
  replaceCloseButton.addEventListener('click', closeReplaceBar);
  [findInput, replaceInput].forEach((input) => {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeReplaceBar();
      } else if (input === findInput && e.key === 'Enter') {
        e.preventDefault();
        e.stopImmediatePropagation();
        runFind(e.shiftKey ? -1 : 1);
      } else if (input === replaceInput && e.key === 'Enter') {
        e.preventDefault();
        e.stopImmediatePropagation();
        applyReplacement(false);
      }
    });
  });

  function updateSidebarUI(files = null) {
    if (Array.isArray(files)) {
      localMarkdownFiles = files;
      invalidateWikilinkPreviewCache();
    }
    if (folderState === 'unlinked') {
      localMarkdownFiles = [];
      sidebarFolderName.textContent = '連結資料夾';
      sidebarFolderIcon.textContent = '📁';
      folderBtn.title = '連結或切換本機資料夾';
      renderSidebarFiles();
      folderBtn.classList.remove('vmd-warn-btn');
      fileStatusEl.textContent = '暫存模式';
      fileStatusEl.title = '尚未連結本機資料夾';
      return;
    }

    if (folderState === 'prompt') {
      localMarkdownFiles = [];
      sidebarFolderName.textContent = linkedFolderName || '恢復權限';
      sidebarFolderIcon.textContent = '🔒';
      renderSidebarFiles();
      folderBtn.classList.add('vmd-warn-btn');
      folderBtn.title = `點擊恢復本機資料夾「${linkedFolderName}」的讀寫權限`;
      fileStatusEl.textContent = '待授權';
      fileStatusEl.title = folderBtn.title;
      return;
    }

    sidebarFolderName.textContent = linkedFolderName || '本機資料夾';
    sidebarFolderIcon.textContent = '📁';
    folderBtn.classList.remove('vmd-warn-btn');
    folderBtn.title = `目前連結資料夾：${linkedFolderName}（點擊可切換資料夾）`;
    if (!fileStatusEl.textContent || ['待授權', '暫存模式'].includes(fileStatusEl.textContent)) {
      fileStatusEl.textContent = currentFileName ? '已同步' : '已連結';
    }
    fileStatusEl.title = '';
    renderSidebarFiles();
  }

  async function loadDiskFileIntoEditor(fileName, preserveCaret = false) {
    if (!fileName) return;
    if (currentFileName && currentFileName !== fileName) {
      await flushPendingDiskWrite();
    }
    const res = await sendFsMessage({ type: 'VMD_FS_READ', fileName });
    if (!res.ok) {
      fileStatusEl.textContent = '讀取失敗';
      fileStatusEl.title = res.error || `無法讀取「${fileName}」`;
      return;
    }

    currentFileName = res.fileName;
    let activePath = '';
    currentFileName.split('/').slice(0, -1).forEach((folderName) => {
      activePath = activePath ? activePath + '/' + folderName : folderName;
      collapsedFolders.delete(activePath);
    });
    renderSidebarFiles();
    lastKnownDiskMtime = res.lastModified || 0;
    fsDirty = false;
    fileStatusEl.textContent = '已同步';
    fileStatusEl.title = currentFileName;
    safeStorageSet({ vmd_active_file_name: currentFileName });

    activeTableEdit = null;
    isRemoteUpdating = true;
    const nextMd = res.content || '';
    const nextCaret = preserveCaret
      ? Math.max(0, Math.min(lastKnownCaret, nextMd.length))
      : nextMd.length;
    lastKnownCaret = nextCaret;
    undoStack.length = 0;
    redoStack.length = 0;
    pushUndo(nextMd, nextCaret);
    renderFromMarkdown(nextMd, nextCaret, -1, false);
    isRemoteUpdating = false;
  }

  async function refreshLocalFolderState(preferredFileName = '', createWhenEmpty = true, forceLoad = false) {
    const listRes = await sendFsMessage({ type: 'VMD_FS_LIST' });
    if (!listRes.ok) {
      folderState = listRes.status || 'unlinked';
      linkedFolderName = listRes.folderName || '';
      updateSidebarUI();
      return;
    }

    folderState = 'granted';
    linkedFolderName = listRes.folderName || '';
    const files = listRes.files || [];

    if (files.length === 0) {
      if (!createWhenEmpty) {
        currentFileName = '';
        lastKnownDiskMtime = 0;
        fsDirty = false;
        safeStorageSet({ vmd_active_file_name: '' });
        undoStack.length = 0;
        redoStack.length = 0;
        pushUndo('', 0);
        updateSidebarUI([]);
        fileStatusEl.textContent = '沒有 Markdown 檔案';
        fileStatusEl.title = '';
        activeTableEdit = null;
        renderFromMarkdown('', 0, -1, false);
        return;
      }

      const existingDraft = serializeToMarkdown();
      const created = await sendFsMessage({
        type: 'VMD_FS_CREATE',
        fileName: '',
        initialContent: existingDraft
      });
      if (created.ok) {
        currentFileName = created.fileName;
        lastKnownDiskMtime = created.lastModified || 0;
        updateSidebarUI([{ name: created.fileName, lastModified: created.lastModified }]);
        fileStatusEl.textContent = '已建立';
        safeStorageSet({ vmd_active_file_name: currentFileName });
      } else {
        updateSidebarUI([]);
        fileStatusEl.textContent = '建立失敗';
        fileStatusEl.title = created.error || '無法建立本機 Markdown 檔案';
      }
      return;
    }

    const targetName =
      (preferredFileName && files.some((f) => f.name === preferredFileName) && preferredFileName) ||
      (currentFileName && files.some((f) => f.name === currentFileName) && currentFileName) ||
      files[0].name;

    updateSidebarUI(files);
    if (!forceLoad && targetName === currentFileName) return;
    await loadDiskFileIntoEditor(targetName, false);
  }

  async function flushPendingDiskWrite() {
    if (fsWriteTimer) {
      clearTimeout(fsWriteTimer);
      fsWriteTimer = null;
    }
    const pending = pendingFsWrite;
    if (!pending) return;
    pendingFsWrite = null;
    const writeGeneration = ++fsWriteGeneration;

    const res = await sendFsMessage({
      type: 'VMD_FS_WRITE',
      fileName: pending.fileName,
      content: pending.content
    });
    if (currentFileName !== pending.fileName) return;

    if (res.ok) {
      invalidateWikilinkPreviewCache();
      lastKnownDiskMtime = res.lastModified || Date.now();
      if (writeGeneration === fsWriteGeneration && !pendingFsWrite && !fsWriteTimer) {
        fsDirty = false;
        fileStatusEl.textContent = '已儲存';
        fileStatusEl.title = '';
      }
    } else if (res.status === 'prompt') {
      if (writeGeneration !== fsWriteGeneration || pendingFsWrite || fsWriteTimer) return;
      fsDirty = false;
      folderState = 'prompt';
      updateSidebarUI();
    } else {
      if (writeGeneration !== fsWriteGeneration || pendingFsWrite || fsWriteTimer) return;
      fsDirty = false;
      fileStatusEl.textContent = '寫入失敗';
      fileStatusEl.title = res.error || '無法寫入本機檔案';
    }
  }

  function scheduleWriteToDisk(mdText) {
    if (folderState !== 'granted' || !currentFileName) return;
    fsDirty = true;
    fileStatusEl.textContent = '寫入中...';
    fileStatusEl.title = '';
    pendingFsWrite = { fileName: currentFileName, content: mdText };
    if (fsWriteTimer) clearTimeout(fsWriteTimer);
    fsWriteTimer = setTimeout(flushPendingDiskWrite, 100);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingDiskWrite();
  });

  function saveState(mdText, caretOffset = lastKnownCaret, recordHistory = true) {
    lastKnownCaret = Math.max(0, Math.min(caretOffset, mdText.length));
    if (recordHistory) pushUndo(mdText, lastKnownCaret);
    if (isRemoteUpdating) return;
    scheduleWriteToDisk(mdText);
  }

  function updateLastKnownCaret(caretOffset) {
    lastKnownCaret = caretOffset;
  }

  function getActiveTableCellContent() {
    if (!activeTableEdit) return null;
    return editor.querySelector(
      '.ob-table-block-rendered[data-start="' + activeTableEdit.startOffset + '"] ' +
      '[data-table-row="' + activeTableEdit.rowIndex + '"][data-table-column="' +
      activeTableEdit.columnIndex + '"] .ob-table-cell-content'
    );
  }

  function replaceActiveTableCellText(start, end, insertion, selectedLength = insertion.length) {
    const cell = getActiveTableCellContent();
    if (!cell) return false;
    const text = getTableCellText(cell);
    const safeStart = Math.max(0, Math.min(start, text.length));
    const safeEnd = Math.max(safeStart, Math.min(end, text.length));
    const nextText = text.slice(0, safeStart) + insertion + text.slice(safeEnd);
    cell.textContent = nextText || '\u200B';
    const caret = safeStart + selectedLength;
    activeTableEdit.caret = caret;
    placeCaretInTableCell(cell, caret);
    syncActiveTableCellToMarkdown();
    return true;
  }

  function isInsideTableCodeOrMath(text, caret) {
    let mathDelimiter = 0;
    let codeDelimiter = 0;
    for (let index = 0; index < caret;) {
      if (text[index] === '\\') {
        index += 2;
        continue;
      }
      if (text[index] === '`' && !mathDelimiter) {
        let run = 1;
        while (text[index + run] === '`') run++;
        if (!codeDelimiter) codeDelimiter = run;
        else if (codeDelimiter === run) codeDelimiter = 0;
        index += run;
        continue;
      }
      if (text[index] === '$' && !codeDelimiter) {
        const run = text[index + 1] === '$' ? 2 : 1;
        if (!mathDelimiter) mathDelimiter = run;
        else if (mathDelimiter === run) mathDelimiter = 0;
        index += run;
        continue;
      }
      index++;
    }
    return Boolean(mathDelimiter || codeDelimiter);
  }

  function moveTableCell(rowDelta, columnDelta, edgeDirection = '') {
    const root = getActiveTableCellContent()?.closest('.ob-table-block-rendered');
    if (!root) return false;
    const cells = Array.from(root.querySelectorAll('th, td'));
    const currentCell = getActiveTableCellContent().closest('th, td');
    const index = cells.indexOf(currentCell);
    const targetIndex = index + (rowDelta * Math.max(1, root.querySelector('.ob-md-table thead th')?.parentElement.children.length || 1)) + columnDelta;
    if (targetIndex < 0 || targetIndex >= cells.length) {
      if (edgeDirection) exitTableToBody(edgeDirection);
      return true;
    }
    const target = cells[targetIndex];
    activateTableCell(root, Number(target.dataset.tableRow), Number(target.dataset.tableColumn), 0);
    return true;
  }

  function exitTableToBody(direction) {
    const root = getActiveTableCellContent()?.closest('.ob-table-block-rendered');
    if (!root) return;
    const start = Number(root.dataset.start);
    const end = start + root.dataset.raw.length;
    const md = commitActiveTableEdit(false, true);
    const target = direction === 'before' ? Math.max(0, start - 1) : Math.min(md.length, end + 1);
    renderFromMarkdown(md, target, -1, true);
    editor.focus();
    const selection = window.getSelection();
    if (!selection.rangeCount || !editor.contains(selection.anchorNode)) {
      const range = document.createRange();
      range.setStart(editor, direction === 'before' ? 0 : editor.childNodes.length);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  function insertTimestampInActiveTableCell(isListItem = false) {
    const cell = getActiveTableCellContent();
    if (!cell) return false;
    const editState = activeTableEdit;
    const range = getTableCellSelection(cell) || {
      start: activeTableEdit.caret,
      end: activeTableEdit.caret
    };
    resolveTimestampUrlAsync((url) => {
      if (activeTableEdit !== editState) return;
      const currentCell = getActiveTableCellContent();
      const currentRange = getTableCellSelection(currentCell) || range;
      const currentText = getTableCellText(currentCell);
      const prefix = isListItem ? '- [' : '[';
      const selectedText = currentText.slice(currentRange.start, currentRange.end);
      const insertion = prefix + selectedText + '](' + url + ')';
      replaceActiveTableCellText(
        currentRange.start,
        currentRange.end,
        insertion,
        prefix.length + selectedText.length
      );
    });
    return true;
  }

  function handleTableCellShortcuts(event) {
    if (!activeTableEdit) return false;
    const cell = getActiveTableCellContent();
    if (!cell) return false;
    const text = getTableCellText(cell);
    const range = getTableCellSelection(cell) || {
      start: activeTableEdit.caret,
      end: activeTableEdit.caret,
      isCollapsed: true
    };

    if (event.key === '|' && !event.ctrlKey && !event.altKey && !event.metaKey &&
        !isInsideTableCodeOrMath(text, range.start)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      replaceActiveTableCellText(range.start, range.end, '|');
      return true;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      exitTableToBody(event.shiftKey ? 'before' : 'after');
      return true;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
        event.code === 'KeyQ') {
      event.preventDefault();
      event.stopImmediatePropagation();
      const md = serializeToMarkdown();
      const tagMatch = md.match(/\[\^(\d+)\]/g) || [];
      const nextId = String(tagMatch.reduce((highest, tag) =>
        Math.max(highest, Number(tag.match(/\d+/)[0])), 0) + 1);
      const tag = '[^' + nextId + ']';
      const root = cell.closest('.ob-table-block-rendered');
      const rootRect = root.getBoundingClientRect();
      replaceActiveTableCellText(range.start, range.end, tag);
      const updated = serializeToMarkdown();
      const currentRoot = editor.querySelector(
        '.ob-table-block-rendered[data-start="' + activeTableEdit.startOffset + '"]'
      );
      const refStart = currentRoot.dataset.raw.indexOf(tag);
      const tableEnd = Number(currentRoot.dataset.start) + currentRoot.dataset.raw.length;
      const beforeDefinition = updated.slice(0, tableEnd);
      const afterDefinition = updated.slice(tableEnd);
      const suffix = afterDefinition.replace(/^\n+/, '');
      const finalMd = beforeDefinition + '\n\n[^' + nextId + ']: ' +
        (suffix ? '\n\n' + suffix : '');
      const referenceEnd = Number(currentRoot.dataset.start) + Math.max(0, refStart) + tag.length;
      const rowIndex = activeTableEdit.rowIndex;
      const columnIndex = activeTableEdit.columnIndex;
      activeTableEdit = null;
      renderFromMarkdown(finalMd, referenceEnd, -1, false);
      saveState(finalMd, referenceEnd, true);
      const anchor = editor.querySelector(
        '.ob-table-block-rendered[data-start="' + currentRoot.dataset.start + '"] ' +
        '[data-table-row="' + rowIndex + '"][data-table-column="' + columnIndex + '"]'
      );
      openFootnotePopover(nextId, referenceEnd, anchor ? anchor.getBoundingClientRect() : rootRect);
      return true;
    }

    if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (range.isCollapsed && !event.shiftKey) {
        const manual = runLatexSuiteMatch(text, range.start, false, true);
        if (manual) {
          cell.textContent = manual.md || '\u200B';
          activeTableEdit.caret = manual.selection.end;
          placeCaretInTableCell(cell, manual.selection.start, manual.selection.end);
          syncActiveTableCellToMarkdown();
          return true;
        }
      }
      if (!event.shiftKey && activeTabstops && activeTabstops.currentStep + 1 < activeTabstops.stops.length) {
        activeTabstops.currentStep++;
        const stop = activeTabstops.stops[activeTabstops.currentStep].ranges[0];
        if (activeTabstops.currentStep === activeTabstops.stops.length - 1 &&
            stop.start === stop.end) {
          activeTabstops = tabstopStack.length > 0 ? tabstopStack.pop() : null;
        }
        placeCaretInTableCell(cell, stop.start, stop.end);
        activeTableEdit.caret = stop.end;
        return true;
      }
      if (!event.shiftKey && tabstopStack.length > 0) {
        activeTabstops = tabstopStack.pop();
        activeTabstops.currentStep = 0;
        const stop = activeTabstops.stops[0].ranges[0];
        placeCaretInTableCell(cell, stop.start, stop.end);
        activeTableEdit.caret = stop.end;
        return true;
      }
      const cells = Array.from(cell.closest('table').querySelectorAll('th, td'));
      const current = cells.indexOf(cell.closest('th, td'));
      const next = current + (event.shiftKey ? -1 : 1);
      if (next >= 0 && next < cells.length) {
        const target = cells[next];
        activateTableCell(
          cell.closest('.ob-table-block-rendered'),
          Number(target.dataset.tableRow),
          Number(target.dataset.tableColumn),
          event.shiftKey ? getTableCellText(target.querySelector('.ob-table-cell-content')).length : 0
        );
      } else if (!event.shiftKey) {
        const root = cell.closest('.ob-table-block-rendered');
        mutateTable(root, 'add-row', Number(cell.closest('td, th').dataset.tableRow), 0);
      } else {
        exitTableToBody('before');
      }
      return true;
    }

    if (event.key === 'Enter' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.shiftKey) {
        replaceActiveTableCellText(range.start, range.end, '\n');
        return true;
      }
      const row = Number(cell.closest('th, td').dataset.tableRow);
      const col = Number(cell.closest('th, td').dataset.tableColumn);
      const table = cell.closest('table');
      const target = table.querySelector('[data-table-row="' + (row + 1) + '"][data-table-column="' + col + '"]');
      if (target) {
        activateTableCell(cell.closest('.ob-table-block-rendered'), row + 1, col, 0);
      } else {
        mutateTable(cell.closest('.ob-table-block-rendered'), 'add-row', row, col);
      }
      return true;
    }

    if (event.key === 'ArrowLeft' && range.isCollapsed && range.start === 0) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return moveTableCell(0, -1, 'before');
    }
    if (event.key === 'ArrowRight' && range.isCollapsed && range.end === text.length) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return moveTableCell(0, 1, 'after');
    }
    if (event.key === 'ArrowUp' && range.isCollapsed && !text.slice(0, range.start).includes('\n')) {
      const row = Number(cell.closest('th, td').dataset.tableRow);
      const col = Number(cell.closest('th, td').dataset.tableColumn);
      if (row === 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
        exitTableToBody('before');
      } else {
        event.preventDefault();
        event.stopImmediatePropagation();
        activateTableCell(cell.closest('.ob-table-block-rendered'), row - 1, col, 0);
      }
      return true;
    }
    if (event.key === 'ArrowDown' && range.isCollapsed && !text.slice(range.start).includes('\n')) {
      const row = Number(cell.closest('th, td').dataset.tableRow);
      const col = Number(cell.closest('th, td').dataset.tableColumn);
      const next = cell.closest('table').querySelector(
        '[data-table-row="' + (row + 1) + '"][data-table-column="' + col + '"]'
      );
      event.preventDefault();
      event.stopImmediatePropagation();
      if (next) activateTableCell(cell.closest('.ob-table-block-rendered'), row + 1, col, 0);
      else exitTableToBody('after');
      return true;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
        ['KeyB', 'KeyI', 'KeyE', 'KeyK'].includes(event.code)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const delimiters = {
        KeyB: ['**', '**'],
        KeyI: ['*', '*'],
        KeyE: ['`', '`'],
        KeyK: ['[', ']()']
      };
      const [left, right] = delimiters[event.code];
      let start = range.start;
      let end = range.end;
      const source = text;
      const hasWrap = start >= left.length &&
        source.slice(start - left.length, start) === left &&
        source.slice(end, end + right.length) === right;
      if (hasWrap) {
        start -= left.length;
        end += right.length;
        const without = source.slice(0, start) + source.slice(start + left.length, end - right.length) + source.slice(end);
        cell.textContent = without || '\u200B';
        placeCaretInTableCell(cell, range.start - left.length, Math.max(range.start - left.length, range.end - left.length));
      } else {
        const selected = source.slice(start, end);
        const wrapped = left + selected + right;
        cell.textContent = source.slice(0, start) + wrapped + source.slice(end) || '\u200B';
        const caret = start + left.length + selected.length + (event.code === 'KeyK' ? 2 : 0);
        placeCaretInTableCell(cell, caret);
      }
      syncActiveTableCellToMarkdown();
      return true;
    }

    if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyQ') {
      event.preventDefault();
      event.stopImmediatePropagation();
      insertTimestampInActiveTableCell(event.shiftKey);
      return true;
    }

    return false;
  }

  function handleEditorChange() {
    if (isComposing) return;
    if (activeTableEdit && getActiveTableCellContent()) {
      const cell = getActiveTableCellContent();
      const selection = getTableCellSelection(cell);
      let currentText = getTableCellText(cell);
      let caret = selection ? selection.end : activeTableEdit.caret;
      if (selection && activeTabstops) {
        const tabSync = updateTabstopsOnEdit(activeTableEdit.lastText || currentText, currentText, caret);
        currentText = tabSync.md;
        caret = tabSync.caret;
        if (getTableCellText(cell) !== currentText) {
          cell.textContent = currentText || '\u200B';
          placeCaretInTableCell(cell, caret);
        }
      }
      activeTableEdit.caret = caret;
      const expanded = runLatexSuiteMatch(currentText, caret, true, false);
      if (expanded) {
        cell.textContent = expanded.md || '\u200B';
        activeTableEdit.caret = expanded.selection.end;
        placeCaretInTableCell(cell, expanded.selection.start, expanded.selection.end);
        currentText = expanded.md;
      }
      syncActiveTableCellToMarkdown();
      return;
    }
    let md = serializeToMarkdown();
    let caret = getCaretMarkdownOffset() ?? lastKnownCaret;

    const tabSync = updateTabstopsOnEdit(lastKnownMd, md, caret);
    md = tabSync.md;
    caret = tabSync.caret;

    const expanded = runLatexSuiteMatch(md, caret, true, false);
    if (expanded) {
      renderFromMarkdown(expanded.md, expanded.selection, -1, true);
      saveState(expanded.md, expanded.selection.end, true);
      return;
    }

    renderFromMarkdown(md, caret, -1, true);
    saveState(md, caret, true);
  }

  safeStorageGet(['vmd_active_file_name'], async (res) => {
    const savedActiveFile = res.vmd_active_file_name || '';
    const statusRes = await sendFsMessage({ type: 'VMD_FS_STATUS' });

    if (statusRes.status === 'granted') {
      await refreshLocalFolderState(savedActiveFile);
    } else {
      folderState = statusRes.status || 'unlinked';
      linkedFolderName = statusRes.folderName || '';
      updateSidebarUI();
      pushUndo('', 0);
    }
  });

  if (isExtensionContextValid()) {
    try {
      chrome.runtime.onMessage.addListener((msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'VMD_TOGGLE_PANEL') {
          togglePanelVisibility();
        } else if (msg.type === 'VMD_FS_REFRESH_ALL') {
          refreshLocalFolderState(
            msg.switchToFile || currentFileName,
            msg.createWhenEmpty !== false,
            msg.forceLoad === true
          );
        } else if (msg.type === 'VMD_FS_EXTERNAL_UPDATE') {
          invalidateWikilinkPreviewCache();
          if (msg.fileName === currentFileName && !fsDirty && !isComposing &&
              msg.lastModified > lastKnownDiskMtime) {
            lastKnownDiskMtime = msg.lastModified;
            const nextMd = msg.content || '';
            if (nextMd !== serializeToMarkdown()) {
              activeTableEdit = null;
              isRemoteUpdating = true;
              const keepCaret = Math.max(0, Math.min(lastKnownCaret, nextMd.length));
              renderFromMarkdown(nextMd, keepCaret, -1, document.activeElement === editor);
              fileStatusEl.textContent = '已從本機更新';
              isRemoteUpdating = false;
            }
          }
        }
      });

      chrome.storage.onChanged.addListener((changes, area) => {
        if (!isExtensionContextValid() || area !== 'local') return;
        if (changes.vmd_settings) applySettingsToUI(changes.vmd_settings.newValue);
        if (changes.vmd_active_file_name && folderState === 'granted') {
          const nextFile = changes.vmd_active_file_name.newValue;
          if (nextFile && nextFile !== currentFileName) {
            loadDiskFileIntoEditor(nextFile, false);
          }
        }
      });
    } catch (_) {}
  }

  async function requestFolderAccess() {
    const action = folderState === 'prompt' ? 'reauth' : 'pick';
    const res = await sendFsMessage({ type: 'VMD_OPEN_BRIDGE', action });
    if (!res.ok && !res.cancelled) {
      fileStatusEl.textContent = '資料夾連結失敗';
      fileStatusEl.title = res.error || '無法連結本機資料夾';
    }
  }

  folderBtn.addEventListener('click', requestFolderAccess);

  function setNewFileBarVisible(visible) {
    if (visible) {
      newFileBar.classList.remove('vmd-hidden');
      newFileInput.value = '';
      setTimeout(() => newFileInput.focus(), 10);
    } else {
      newFileBar.classList.add('vmd-hidden');
      sidebarFileSearch.focus();
    }
  }

  async function confirmCreateNewFile() {
    const rawName = newFileInput.value.trim();
    const parentPath = currentFileName.includes('/')
      ? currentFileName.slice(0, currentFileName.lastIndexOf('/'))
      : '';
    const res = await sendFsMessage({
      type: 'VMD_FS_CREATE',
      fileName: rawName,
      parentPath: /[\\/]/.test(rawName) ? '' : parentPath,
      initialContent: ''
    });
    if (res.ok) {
      setNewFileBarVisible(false);
      await refreshLocalFolderState(res.fileName);
      editor.focus();
    } else {
      fileStatusEl.textContent = '建立失敗';
      fileStatusEl.title = res.error || '無法建立本機 Markdown 檔案';
      newFileInput.focus();
    }
  }

  newFileBtn.addEventListener('click', () => {
    if (folderState !== 'granted') {
      requestFolderAccess();
      return;
    }
    const isHidden = newFileBar.classList.contains('vmd-hidden');
    setNewFileBarVisible(isHidden);
  });

  newFileConfirm.addEventListener('click', confirmCreateNewFile);
  newFileCancel.addEventListener('click', () => setNewFileBarVisible(false));
  newFileInput.addEventListener('keydown', (e) => {
    e.stopImmediatePropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmCreateNewFile();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setNewFileBarVisible(false);
    }
  });

  async function commitFileRename(oldFileName, newFileName) {
    const nextName = newFileName.trim();
    if (!nextName) {
      renamingFileName = '';
      fileStatusEl.textContent = '檔名不可空白';
      fileStatusEl.title = '請輸入新的 Markdown 檔名';
      renderSidebarFiles();
      return;
    }
    if (nextName === oldFileName) {
      renamingFileName = '';
      renderSidebarFiles();
      return;
    }

    const wasCurrent = currentFileName === oldFileName;
    if (wasCurrent) await flushPendingDiskWrite();
    const res = await sendFsMessage({
      type: 'VMD_FS_RENAME',
      fileName: oldFileName,
      newFileName: nextName
    });
    renamingFileName = '';
    if (!res.ok) {
      fileStatusEl.textContent = '重新命名失敗';
      fileStatusEl.title = res.error || '無法重新命名檔案';
      renderSidebarFiles();
      return;
    }

    if (wasCurrent) {
      currentFileName = res.fileName;
      safeStorageSet({ vmd_active_file_name: currentFileName });
    }
    await refreshLocalFolderState(wasCurrent ? res.fileName : currentFileName);
    if (wasCurrent) editor.focus();
    else sidebarFileSearch.focus();
  }

  async function deleteMarkdownFile(fileName) {
    if (!window.confirm(`確定刪除「${fileName}」？此操作無法復原。`)) return;
    const wasCurrent = currentFileName === fileName;
    if (wasCurrent) await flushPendingDiskWrite();
    const res = await sendFsMessage({ type: 'VMD_FS_DELETE', fileName });
    if (!res.ok) {
      fileStatusEl.textContent = '刪除失敗';
      fileStatusEl.title = res.error || '無法刪除檔案';
      return;
    }

    if (wasCurrent) {
      currentFileName = '';
      lastKnownDiskMtime = 0;
      fsDirty = false;
      safeStorageSet({ vmd_active_file_name: '' });
    }
    await refreshLocalFolderState(wasCurrent ? '' : currentFileName, false);
    if (wasCurrent) editor.focus();
    else sidebarFileSearch.focus();
  }

  // ==========================================
  // 12. 滑鼠點擊交互（時間戳連結、註腳懸浮框、公式編輯）
  // ==========================================
  editor.addEventListener('mousedown', (e) => {
    clearAllTabstops();

    const wikiLink = e.target.closest('.ob-wikilink-rendered');
    if (wikiLink && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      closeWikilinkPreview();
      openWikilinkInEditor(wikiLink.dataset.target, wikiLink.dataset.heading || '');
      return;
    }
    if (wikiLink) {
      e.preventDefault();
      const md = serializeToMarkdown();
      editor.focus();
      renderFromMarkdown(md, Number(wikiLink.dataset.start), -1, true);
      return;
    }

    const tableControl = e.target.closest('[data-table-action]');
    if (tableControl) {
      e.preventDefault();
      e.stopPropagation();
      const root = tableControl.closest('.ob-table-block-rendered');
      const cell = tableControl.closest('th, td');
      const row = cell ? Number(cell.dataset.tableRow) : 0;
      const column = cell
        ? Number(cell.dataset.tableColumn)
        : (tableControl.dataset.tableAction === 'add-row' ? 0 : parseMarkdownTableBlock(root.dataset.raw).width - 1);
      if (root) {
        if (tableControl.dataset.tableAction === 'column-menu' ||
            tableControl.dataset.tableAction === 'row-menu') {
          showTableMenu(root, row, column, e.clientX, e.clientY);
        } else if (tableControl.dataset.tableAction === 'add-row') {
          mutateTable(root, 'add-row', row, column);
        } else if (tableControl.dataset.tableAction === 'add-column') {
          mutateTable(root, 'add-column', 0, column);
        }
      }
      return;
    }

    const tableLink = e.target.closest('.ob-table-link-rendered');
    if (tableLink) {
      e.preventDefault();
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey) jumpToTimestamp(tableLink.dataset.url);
      else openExternalUrl(tableLink.dataset.url);
      return;
    }

    const tableCell = e.target.closest('.ob-md-table th, .ob-md-table td');
    if (tableCell) {
      if (activeTableEdit &&
          activeTableEdit.startOffset === Number(tableCell.closest('.ob-table-block-rendered').dataset.start) &&
          activeTableEdit.rowIndex === Number(tableCell.dataset.tableRow) &&
          activeTableEdit.columnIndex === Number(tableCell.dataset.tableColumn)) {
        return;
      }
      e.preventDefault();
      const root = tableCell.closest('.ob-table-block-rendered');
      const content = tableCell.querySelector('.ob-table-cell-content');
      const caret = content ? getTableCellOffsetAtPoint(content, e.clientX, e.clientY) : 0;
      activateTableCell(root, Number(tableCell.dataset.tableRow), Number(tableCell.dataset.tableColumn), caret);
      return;
    }

    const renderedLink = e.target.closest('.ob-link-rendered');
    if (renderedLink) {
      e.preventDefault();
      const url = renderedLink.dataset.url;
      if (e.ctrlKey || e.metaKey) {
        jumpToTimestamp(url);
        return;
      }

      const targetUrl = parseSafeLinkUrl(url);
      const hasTimestamp = Boolean(targetUrl &&
        (targetUrl.searchParams.has('t') || /(?:^|[?&#])t=\d+/.test(targetUrl.hash)));
      const currentUrl = new URL(window.location.href);
      let isSameVideoTimestamp = Boolean(targetUrl && targetUrl.origin === currentUrl.origin &&
        targetUrl.pathname === currentUrl.pathname);
      if (targetUrl && getYouTubeVideoId(targetUrl)) {
        isSameVideoTimestamp = getYouTubeVideoId(targetUrl) === getYouTubeVideoId(currentUrl);
      } else if (targetUrl && targetUrl.hostname.includes('bilibili.com')) {
        const targetId = targetUrl.pathname.match(/\/video\/(BV[a-zA-Z0-9]+|av\d+)/);
        const currentId = currentUrl.pathname.match(/\/video\/(BV[a-zA-Z0-9]+|av\d+)/);
        isSameVideoTimestamp = Boolean(targetId && currentId && targetId[1] === currentId[1] &&
          (targetUrl.searchParams.get('p') || '1') === (currentUrl.searchParams.get('p') || '1'));
      }
      if (renderedLink.dataset.bare === 'true' || !hasTimestamp || !isSameVideoTimestamp) {
        openExternalUrl(url);
        return;
      }

      const linkIdx = parseInt(renderedLink.dataset.linkIndex, 10);
      const md = serializeToMarkdown();
      let clickCharOffset = renderedLink.textContent.length;
      if (document.caretRangeFromPoint) {
        const range = document.caretRangeFromPoint(e.clientX, e.clientY);
        if (range && renderedLink.contains(range.startContainer)) {
          clickCharOffset = range.startOffset;
        }
      }

      const titleLength = (renderedLink.dataset.linkTitle || '').length;
      const targetGlobalPos = Number(renderedLink.dataset.start) + 1 +
        Math.min(clickCharOffset, titleLength);

      editor.focus();
      renderFromMarkdown(md, targetGlobalPos, linkIdx, true);
      updateLastKnownCaret(targetGlobalPos);
      return;
    }

    const fnRef = e.target.closest('.ob-footnote-ref');
    if (fnRef) {
      e.preventDefault();
      const fnId = fnRef.dataset.fnId;
      const rStart = parseInt(fnRef.dataset.start, 10);
      const rEnd = parseInt(fnRef.dataset.end, 10);
      const md = serializeToMarkdown();
      renderFromMarkdown(md, rStart + 1, -1, false);
      const expandedEl = editor.querySelector('[data-start="' + rStart + '"]');
      openFootnotePopover(fnId, rEnd, expandedEl ? expandedEl.getBoundingClientRect() : null);
      return;
    }

    const fnDefPrefix = e.target.closest('.ob-footnote-def-prefix');
    if (fnDefPrefix && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      const md = serializeToMarkdown();
      jumpToFootnoteReference(md, fnDefPrefix.dataset.fnId);
      return;
    }

    const renderedEl = e.target.closest('[data-raw]');
    if (renderedEl && !renderedEl.classList.contains('ob-bullet')) {
      e.preventDefault();
      const md = serializeToMarkdown();
      const rawStr = renderedEl.dataset.raw;
      const exactStart = renderedEl.dataset.start !== undefined
        ? parseInt(renderedEl.dataset.start, 10)
        : md.indexOf(rawStr);
      if (exactStart !== -1 && !isNaN(exactStart)) {
        const pos = exactStart + Math.floor(rawStr.length / 2);
        editor.focus();
        renderFromMarkdown(md, pos, -1, true);
        updateLastKnownCaret(pos);
      }
    }
  });

  editor.addEventListener('contextmenu', (event) => {
    const cell = event.target.closest('.ob-md-table th, .ob-md-table td');
    if (!cell) return;
    event.preventDefault();
    const root = cell.closest('.ob-table-block-rendered');
    if (activeTableEdit && activeTableEdit.startOffset !== Number(root.dataset.start)) {
      commitActiveTableEdit(false, true);
    }
    showTableMenu(
      root,
      Number(cell.dataset.tableRow),
      Number(cell.dataset.tableColumn),
      event.clientX,
      event.clientY
    );
  });

  editor.addEventListener('focusout', () => {
    setTimeout(() => {
      if (activeTableEdit && !editor.contains(document.activeElement) &&
          tableMenu.classList.contains('vmd-hidden')) {
        commitActiveTableEdit(true, true);
      }
    }, 0);
  });

  document.addEventListener('selectionchange', () => {
    if (isComposing || activeTableEdit || document.activeElement !== editor) return;
    const sel = window.getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return;

    const md = serializeToMarkdown();
    if (md !== lastKnownMd) return;

    const currentCaret = getCaretMarkdownOffset();
    if (currentCaret === null || currentCaret === lastRenderedCaret) return;

    updateLastKnownCaret(currentCaret);
    renderFromMarkdown(md, currentCaret, -1, true);
  });

  // ==========================================
  // 13. 插入時間戳（行內無縫插入，不強制換行）
  // ==========================================
  function insertTimestamp(isListItem) {
    const savedSelRange = getSelectionMarkdownRange();

    resolveTimestampUrlAsync((url) => {
      const prefix = isListItem ? '- [' : '[';

      panel.classList.remove('vmd-hidden');
      if (!helpView.classList.contains('vmd-hidden')) setHelpVisible(false);
      if (!settingsView.classList.contains('vmd-hidden')) setSettingsVisible(false);

      const md = serializeToMarkdown();
      const activeSel = getSelectionMarkdownRange() || savedSelRange;
      let start = activeSel ? activeSel.start : lastKnownCaret;
      let end = activeSel ? activeSel.end : start;
      start = Math.max(0, Math.min(start, md.length));
      end = Math.max(start, Math.min(end, md.length));
      performInsertion(md, start, end, prefix, url, isListItem);
    });
  }

  function performInsertion(md, start, end, prefix, url, isListItem) {
    const leadingNewLine = (isListItem && start > 0 && md[start - 1] !== '\n') ? '\n' : '';
    const selectedText = md.slice(start, end);
    const wrapped = leadingNewLine + prefix + selectedText + '](' + url + ')';
    const newMd = md.slice(0, start) + wrapped + md.slice(end);
    const newCaret = selectedText.length > 0
      ? (start + wrapped.length)
      : (start + leadingNewLine.length + prefix.length);

    editor.focus();
    renderFromMarkdown(newMd, newCaret, -1, true);
    saveState(newMd, newCaret, true);
  }

  // ==========================================
  // 14. Obsidian 編輯器與 LaTeX Suite 快捷鍵矩陣
  // ==========================================
  function toggleWrapSelection(md, selRange, leftDelim, rightDelim = leftDelim, cursorInsideOffset = null) {
    const start = selRange.start;
    const end = selRange.end;
    const selectedText = md.slice(start, end);

    if (
      start >= leftDelim.length &&
      md.slice(start - leftDelim.length, start) === leftDelim &&
      md.slice(end, end + rightDelim.length) === rightDelim
    ) {
      const newMd = md.slice(0, start - leftDelim.length) + selectedText + md.slice(end + rightDelim.length);
      const newCaret = start - leftDelim.length + selectedText.length;
      renderFromMarkdown(newMd, newCaret, -1, true);
      saveState(newMd, newCaret, true);
      return;
    }

    const wrapped = leftDelim + selectedText + rightDelim;
    const newMd = md.slice(0, start) + wrapped + md.slice(end);
    const newCaret = cursorInsideOffset !== null
      ? (start + cursorInsideOffset)
      : (start + leftDelim.length + selectedText.length);

    renderFromMarkdown(newMd, newCaret, -1, true);
    saveState(newMd, newCaret, true);
  }

  function createTableFromLine(md, lineStart, lineEnd, headerCells) {
    const width = Math.max(2, headerCells.length);
    const headers = Array.from({ length: width }, (_, index) => headerCells[index] || ('欄位 ' + (index + 1)));
    const tableData = {
      width,
      header: headers,
      alignments: Array(width).fill('left'),
      rows: [Array(width).fill('')]
    };
    const block = buildMarkdownTableBlock(tableData);
    const nextMd = md.slice(0, lineStart) + block + md.slice(lineEnd);
    activeTableEdit = {
      startOffset: lineStart,
      rawBlock: block,
      rowIndex: 1,
      columnIndex: 0,
      caret: 0
    };
    clearAllTabstops();
    renderFromMarkdown(nextMd, lineStart, -1, true);
    saveState(nextMd, lineStart, true);
  }

  function handleEditorShortcuts(e) {
    if (e.isComposing || e.keyCode === 229 || isComposing) return false;
    if (handleWorkspaceShortcuts(e) || handleReplaceShortcut(e)) return true;
    if (handleTableCellShortcuts(e)) return true;

    const md = serializeToMarkdown();
    const selRange = getSelectionMarkdownRange() || { start: lastKnownCaret, end: lastKnownCaret, isCollapsed: true };
    const caret = selRange.start;
    const lineStart = md.lastIndexOf('\n', caret - 1) + 1;
    const lineEndIndex = md.indexOf('\n', caret);
    const lineEnd = lineEndIndex === -1 ? md.length : lineEndIndex;
    const currentLine = md.slice(lineStart, lineEnd);

    if ((e.key === ' ' || e.key === 'Enter') && selRange.isCollapsed &&
        /^\/(?:table|表格)$/i.test(currentLine.trim())) {
      e.preventDefault();
      e.stopImmediatePropagation();
      createTableFromLine(md, lineStart, lineEnd, ['欄位 1', '欄位 2']);
      return true;
    }

    if (e.key === 'Escape' && (activeTabstops || tabstopStack.length > 0)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      clearAllTabstops();
      renderFromMarkdown(md, caret, -1, true);
      return true;
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyZ' && !e.shiftKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      clearAllTabstops();
      activeTableEdit = null;
      if (undoStack.length > 1) {
        const current = undoStack.pop();
        redoStack.push(current);
        const prev = undoStack[undoStack.length - 1];
        renderFromMarkdown(prev.md, prev.caret, -1, true);
        saveState(prev.md, prev.caret, false);
      }
      return true;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      clearAllTabstops();
      activeTableEdit = null;
      if (redoStack.length > 0) {
        const next = redoStack.pop();
        undoStack.push(next);
        renderFromMarkdown(next.md, next.caret, -1, true);
        saveState(next.md, next.caret, false);
      }
      return true;
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyQ') {
      e.preventDefault();
      e.stopImmediatePropagation();
      clearAllTabstops();
      triggerObsidianFootnote();
      return true;
    }

    if (!selRange.isCollapsed && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.length === 1) {
      const visualResult = tryApplyVisualLatexSnippet(md, selRange, e.key);
      if (visualResult) {
        e.preventDefault();
        e.stopImmediatePropagation();
        renderFromMarkdown(visualResult.md, visualResult.selection, -1, true);
        saveState(visualResult.md, visualResult.selection.end, true);
        return true;
      }
    }

    if (e.key === 'Backspace' && !e.altKey && !e.ctrlKey && !e.metaKey && selRange.isCollapsed) {
      if (md[caret - 1] === '$' && md[caret] === '$' && md[caret - 2] !== '$' && md[caret + 1] !== '$') {
        e.preventDefault();
        e.stopImmediatePropagation();
        clearAllTabstops();
        const newMd = md.slice(0, caret - 1) + md.slice(caret + 1);
        const newCaret = caret - 1;
        renderFromMarkdown(newMd, newCaret, -1, true);
        saveState(newMd, newCaret, true);
        return true;
      }
    }

    if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      e.stopImmediatePropagation();

      if (!e.shiftKey) {
        if (selRange.isCollapsed && caret >= lineEnd && currentLine.includes('|')) {
          const headerCells = splitMarkdownTableRow(currentLine);
          if (headerCells.length > 1) {
            const followingLine = lineEndIndex === -1
              ? ''
              : md.slice(lineEndIndex + 1, md.indexOf('\n', lineEndIndex + 1) === -1
                ? md.length
                : md.indexOf('\n', lineEndIndex + 1));
            const separatorRegex = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;
            if (!separatorRegex.test(followingLine)) {
              createTableFromLine(md, lineStart, lineEnd, headerCells);
              return true;
            }
          }
        }

        const outdentOneLevel = (ind) => {
          if (ind.endsWith('\t')) return ind.slice(0, -1);
          if (ind.endsWith('  ')) return ind.slice(0, -2);
          if (ind.endsWith(' ')) return ind.slice(0, -1);
          return '';
        };

        const taskMatch = currentLine.match(/^(\s*)([-*+])\s+\[([ xX])\](?:\s+(.*))?$/);
        if (taskMatch) {
          const [, indent, bullet, , content = ''] = taskMatch;
          if (content.trim() === '') {
            const replacement = indent.length > 0 ? (outdentOneLevel(indent) + bullet + ' [ ] ') : '';
            const newMd = md.slice(0, lineStart) + replacement + md.slice(lineEnd);
            const newCaret = lineStart + replacement.length;
            renderFromMarkdown(newMd, newCaret, -1, true);
            saveState(newMd, newCaret, true);
          } else {
            const insertPrefix = '\n' + indent + bullet + ' [ ] ';
            const newMd = md.slice(0, selRange.start) + insertPrefix + md.slice(selRange.end);
            const newCaret = selRange.start + insertPrefix.length;
            renderFromMarkdown(newMd, newCaret, -1, true);
            saveState(newMd, newCaret, true);
          }
          return true;
        }

        const ulMatch = currentLine.match(/^(\s*)([-*+])(?:\s+(.*))?$/);
        if (ulMatch) {
          const [, indent, bullet, content = ''] = ulMatch;
          if (content.trim() === '') {
            const replacement = indent.length > 0 ? (outdentOneLevel(indent) + bullet + ' ') : '';
            const newMd = md.slice(0, lineStart) + replacement + md.slice(lineEnd);
            const newCaret = lineStart + replacement.length;
            renderFromMarkdown(newMd, newCaret, -1, true);
            saveState(newMd, newCaret, true);
          } else {
            const insertPrefix = '\n' + indent + bullet + ' ';
            const newMd = md.slice(0, selRange.start) + insertPrefix + md.slice(selRange.end);
            const newCaret = selRange.start + insertPrefix.length;
            renderFromMarkdown(newMd, newCaret, -1, true);
            saveState(newMd, newCaret, true);
          }
          return true;
        }

        const olMatch = currentLine.match(/^(\s*)(\d+)\.(?:\s+(.*))?$/);
        if (olMatch) {
          const [, indent, numStr, content = ''] = olMatch;
          if (content.trim() === '') {
            const replacement = indent.length > 0 ? (outdentOneLevel(indent) + '1. ') : '';
            const newMd = md.slice(0, lineStart) + replacement + md.slice(lineEnd);
            const newCaret = lineStart + replacement.length;
            renderFromMarkdown(newMd, newCaret, -1, true);
            saveState(newMd, newCaret, true);
          } else {
            const nextNum = parseInt(numStr, 10) + 1;
            const insertPrefix = '\n' + indent + nextNum + '. ';
            const newMd = md.slice(0, selRange.start) + insertPrefix + md.slice(selRange.end);
            const newCaret = selRange.start + insertPrefix.length;
            renderFromMarkdown(newMd, newCaret, -1, true);
            saveState(newMd, newCaret, true);
          }
          return true;
        }

        const quoteMatch = currentLine.match(/^(\s*>+\s?)(.*)$/);
        if (quoteMatch) {
          const [, prefix, content] = quoteMatch;
          if (content.trim() === '') {
            const newMd = md.slice(0, lineStart) + md.slice(lineEnd);
            renderFromMarkdown(newMd, lineStart, -1, true);
            saveState(newMd, lineStart, true);
          } else {
            const insertPrefix = '\n' + prefix;
            const newMd = md.slice(0, selRange.start) + insertPrefix + md.slice(selRange.end);
            const newCaret = selRange.start + insertPrefix.length;
            renderFromMarkdown(newMd, newCaret, -1, true);
            saveState(newMd, newCaret, true);
          }
          return true;
        }

      }

      const newMd = md.slice(0, selRange.start) + '\n' + md.slice(selRange.end);
      const newCaret = selRange.start + 1;
      if (activeTabstops) {
        const synced = updateTabstopsOnEdit(md, newMd, newCaret);
        renderFromMarkdown(synced.md, synced.caret, -1, true);
        saveState(synced.md, synced.caret, true);
      } else {
        renderFromMarkdown(newMd, newCaret, -1, true);
        saveState(newMd, newCaret, true);
      }
      return true;
    }

    if (e.key === '$' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (selRange.isCollapsed) {
        if (md[caret - 1] === '$' && md[caret] === '$' && md[caret - 2] !== '$') {
          const newMd = md.slice(0, caret) + '$$' + md.slice(caret);
          renderFromMarkdown(newMd, caret + 1, -1, true);
          saveState(newMd, caret + 1, true);
          return true;
        }
        if (md.slice(caret, caret + 2) === '$$') {
          clearAllTabstops();
          renderFromMarkdown(md, caret + 2, -1, true);
          updateLastKnownCaret(caret + 2);
          return true;
        }
        if (md[caret] === '$') {
          clearAllTabstops();
          renderFromMarkdown(md, caret + 1, -1, true);
          updateLastKnownCaret(caret + 1);
          return true;
        }
      }
      toggleWrapSelection(md, selRange, '$', '$');
      return true;
    }

    const currentMathZone = getMathZoneAt(md, caret);
    if (currentMathZone && !e.ctrlKey && !e.altKey && !e.metaKey && selRange.isCollapsed) {
      if ((e.key === ')' && md[caret] === ')') ||
          (e.key === ']' && md[caret] === ']') ||
          (e.key === '}' && md[caret] === '}')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        renderFromMarkdown(md, caret + 1, -1, true);
        updateLastKnownCaret(caret + 1);
        return true;
      }
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      if (e.code === 'KeyB') {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleWrapSelection(md, selRange, '**');
        return true;
      }
      if (e.code === 'KeyI') {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleWrapSelection(md, selRange, '*');
        return true;
      }
      if (e.code === 'KeyE') {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleWrapSelection(md, selRange, '`');
        return true;
      }
      if (e.code === 'KeyK') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const selLen = selRange.end - selRange.start;
        toggleWrapSelection(md, selRange, '[', ']()', selLen + 3);
        return true;
      }
      if (e.code === 'Slash') {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleWrapSelection(md, selRange, '%%', '%%');
        return true;
      }
    }

    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'Backquote') {
      e.preventDefault();
      e.stopImmediatePropagation();

      const blockStart = md.lastIndexOf('\n', selRange.start - 1) + 1;
      const nextNewLine = md.indexOf('\n', selRange.end);
      const blockEnd = nextNewLine === -1 ? md.length : nextNewLine;

      const selectedBlock = md.slice(blockStart, blockEnd);
      const blockLines = selectedBlock.split('\n');
      const allAreBullets = blockLines.every(l => /^\s*-\s+/.test(l) || l.trim() === '');

      const transformedLines = blockLines.map(line => {
        if (line.trim() === '') return line;
        return allAreBullets ? line.replace(/^(\s*)-\s+/, '$1') : line.replace(/^(\s*)/, '$1- ');
      });

      const newBlock = transformedLines.join('\n');
      const newMd = md.slice(0, blockStart) + newBlock + md.slice(blockEnd);
      const newCaret = Math.max(blockStart, selRange.end + (newBlock.length - selectedBlock.length));

      renderFromMarkdown(newMd, newCaret, -1, true);
      saveState(newMd, newCaret, true);
      return true;
    }

    if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey) {
      e.preventDefault();
      e.stopImmediatePropagation();

      const linkRegex = /\[([^\]]*)\]\(([^)]+)\)/g;
      let match;
      while ((match = linkRegex.exec(md)) !== null) {
        const start = match.index;
        const end = start + match[0].length;
        if (caret >= start && caret <= end) {
          renderFromMarkdown(md, end, -1, true);
          updateLastKnownCaret(end);
          return true;
        }
      }

      if (selRange.isCollapsed) {
        const manualExpanded = runLatexSuiteMatch(md, caret, false, true);
        if (manualExpanded) {
          renderFromMarkdown(manualExpanded.md, manualExpanded.selection, -1, true);
          saveState(manualExpanded.md, manualExpanded.selection.end, true);
          return true;
        }
      }

      if (activeTabstops && activeTabstops.currentStep + 1 < activeTabstops.stops.length) {
        activeTabstops.currentStep++;
        const nextStop = activeTabstops.stops[activeTabstops.currentStep];
        const targetRange = nextStop.ranges[0];
        if (activeTabstops.currentStep === activeTabstops.stops.length - 1 && targetRange.start === targetRange.end) {
          activeTabstops = tabstopStack.length > 0 ? tabstopStack.pop() : null;
        }
        renderFromMarkdown(md, targetRange, -1, true);
        updateLastKnownCaret(targetRange.end);
        return true;
      }

      if (tabstopStack.length > 0) {
        activeTabstops = tabstopStack.pop();
        activeTabstops.currentStep = 0;
        const targetRange = activeTabstops.stops[0].ranges[0];
        renderFromMarkdown(md, targetRange, -1, true);
        updateLastKnownCaret(targetRange.end);
        return true;
      }

      if (currentMathZone) {
        clearAllTabstops();
        const nextEmptyBrace = md.indexOf('{}', caret);
        if (nextEmptyBrace !== -1 && nextEmptyBrace < currentMathZone.closeStart) {
          const newPos = nextEmptyBrace + 1;
          renderFromMarkdown(md, newPos, -1, true);
          updateLastKnownCaret(newPos);
          return true;
        }
        if (caret < currentMathZone.closeStart && ['}', ')', ']'].includes(md[caret])) {
          renderFromMarkdown(md, caret + 1, -1, true);
          updateLastKnownCaret(caret + 1);
          return true;
        }
        const newPos = currentMathZone.closeEnd;
        renderFromMarkdown(md, newPos, -1, true);
        updateLastKnownCaret(newPos);
        return true;
      }

const blockStart = md.lastIndexOf('\n', selRange.start - 1) + 1;
      const nextNewLine = md.indexOf('\n', selRange.end);
      const blockEnd = nextNewLine === -1 ? md.length : nextNewLine;
      const selectedBlock = md.slice(blockStart, blockEnd);
      const blockLines = selectedBlock.split('\n');
      const indentedBlock = blockLines.map(l => '  ' + l).join('\n');
      const newMd = md.slice(0, blockStart) + indentedBlock + md.slice(blockEnd);
      const newSelection = selRange.isCollapsed
        ? (selRange.start + 2)
        : { start: selRange.start + 2, end: selRange.end + blockLines.length * 2 };
      renderFromMarkdown(newMd, newSelection, -1, true);
      saveState(newMd, typeof newSelection === 'number' ? newSelection : newSelection.end, true);
      return true;
    }

    if (e.key === 'Tab' && e.shiftKey && !e.altKey && !e.ctrlKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const blockStart = md.lastIndexOf('\n', selRange.start - 1) + 1;
      const nextNewLine = md.indexOf('\n', selRange.end);
      const blockEnd = nextNewLine === -1 ? md.length : nextNewLine;
      const selectedBlock = md.slice(blockStart, blockEnd);
      const blockLines = selectedBlock.split('\n');

      let firstLineRemoved = 0;
      let totalRemoved = 0;
      const outdentedBlock = blockLines.map((l, idx) => {
        let rem = 0;
        if (l.startsWith('  ')) rem = 2;
        else if (l.startsWith(' ') || l.startsWith('\t')) rem = 1;
        if (idx === 0) firstLineRemoved = rem;
        totalRemoved += rem;
        return l.slice(rem);
      }).join('\n');

      if (totalRemoved > 0) {
        const newMd = md.slice(0, blockStart) + outdentedBlock + md.slice(blockEnd);
        const newStart = Math.max(blockStart, selRange.start - firstLineRemoved);
        const newSelection = selRange.isCollapsed
          ? newStart
          : { start: newStart, end: Math.max(newStart, selRange.end - totalRemoved) };
        renderFromMarkdown(newMd, newSelection, -1, true);
        saveState(newMd, typeof newSelection === 'number' ? newSelection : newSelection.end, true);
      }
      return true;
    }

    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      clearAllTabstops();

      const lines = md.split('\n');
      const startLineIdx = md.slice(0, selRange.start).split('\n').length - 1;
      const endLineIdx = md.slice(0, selRange.end).split('\n').length - 1;
      const rawColOffset = caret - (md.lastIndexOf('\n', caret - 1) + 1);
      const clampedCol = Math.min(rawColOffset, lines[startLineIdx].length);

      if (e.key === 'ArrowUp' && startLineIdx > 0) {
        const targetSwapLine = lines[startLineIdx - 1];
        const movingBlock = lines.slice(startLineIdx, endLineIdx + 1);
        lines.splice(startLineIdx - 1, movingBlock.length + 1, ...movingBlock, targetSwapLine);

        const newMd = lines.join('\n');
        const newLineStart = lines.slice(0, startLineIdx - 1).join('\n').length + (startLineIdx - 1 > 0 ? 1 : 0);
        const newCaret = newLineStart + clampedCol;
        renderFromMarkdown(newMd, newCaret, -1, true);
        saveState(newMd, newCaret, true);
      } else if (e.key === 'ArrowDown' && endLineIdx < lines.length - 1) {
        const targetSwapLine = lines[endLineIdx + 1];
        const movingBlock = lines.slice(startLineIdx, endLineIdx + 1);
        lines.splice(startLineIdx, movingBlock.length + 1, targetSwapLine, ...movingBlock);

        const newMd = lines.join('\n');
        const newLineStart = lines.slice(0, startLineIdx + 1).join('\n').length + 1;
        const newCaret = newLineStart + clampedCol;
        renderFromMarkdown(newMd, newCaret, -1, true);
        saveState(newMd, newCaret, true);
      }
      return true;
    }

    return false;
  }

  // ==========================================
  // 15. 全域鍵盤監聽
  // ==========================================
  editor.addEventListener('compositionstart', () => { isComposing = true; });
  editor.addEventListener('compositionend', () => {
    isComposing = false;
    handleEditorChange();
  });

  editor.addEventListener('input', handleEditorChange);

  editor.addEventListener('paste', (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    if (activeTableEdit && getActiveTableCellContent()) {
      const range = getTableCellSelection(getActiveTableCellContent()) || {
        start: activeTableEdit.caret,
        end: activeTableEdit.caret
      };
      replaceActiveTableCellText(range.start, range.end, text);
      return;
    }
    const md = serializeToMarkdown();
    const selRange = getSelectionMarkdownRange() || { start: lastKnownCaret, end: lastKnownCaret };
    const newMd = md.slice(0, selRange.start) + text + md.slice(selRange.end);
    const newCaret = selRange.start + text.length;
    renderFromMarkdown(newMd, newCaret, -1, true);
    saveState(newMd, newCaret, true);
  });

  ['keypress', 'keyup'].forEach((evtType) => {
    window.addEventListener(evtType, (e) => {
      const isEditorFocused = document.activeElement === editor || editor.contains(document.activeElement);
      if (isEditorFocused) {
        e.stopImmediatePropagation();
      }
    }, true);
  });

function togglePanelVisibility() {
    panel.classList.toggle('vmd-hidden');
    if (!panel.classList.contains('vmd-hidden')) {
      if (helpView.classList.contains('vmd-hidden') && settingsView.classList.contains('vmd-hidden')) {
        editor.focus();
      }
    } else {
      closeFootnotePopover(false);
      editor.blur();
    }
  }

  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'VMD_TOGGLE_PANEL') {
      togglePanelVisibility();
    }
  });

  function handleGlobalKeyDown(e) {
    if (handleAltPlaybackKeyDown(e, () => dispatchVideoCommand('TOGGLE_PLAY'))) return;

    if (e.altKey && e.code === 'KeyX') {
      e.preventDefault();
      e.stopImmediatePropagation();
      togglePanelVisibility();
      return;
    }

    if (e.defaultPrevented) return;
    if (handleWorkspaceShortcuts(e) || handleReplaceShortcut(e)) return;
    const isEditorFocused = document.activeElement === editor || editor.contains(document.activeElement);

    if (e.key === 'Escape' && !panel.classList.contains('vmd-hidden')) {
      if (!helpView.classList.contains('vmd-hidden')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setHelpVisible(false);
        return;
      }
      if (!settingsView.classList.contains('vmd-hidden')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setSettingsVisible(false);
        return;
      }
    }

    if (document.querySelector('video') && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyQ') {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeFootnotePopover(false);
      if (!insertTimestampInActiveTableCell(false)) insertTimestamp(false);
      return;
    }

    if (document.querySelector('video') && e.altKey && !e.ctrlKey && !e.metaKey && e.shiftKey && e.code === 'KeyQ') {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeFootnotePopover(false);
      if (!insertTimestampInActiveTableCell(true)) insertTimestamp(true);
      return;
    }

    const videoCmd = matchVideoShortcutCommand(e);
    if (videoCmd) {
      e.preventDefault();
      e.stopImmediatePropagation();
      dispatchVideoCommand(videoCmd);
      return;
    }

    if (isEditorFocused) {
      if (handleEditorShortcuts(e)) return;
      e.stopImmediatePropagation();
    }
  }

  window.addEventListener('keydown', handleGlobalKeyDown, true);

  copyBtn.addEventListener('click', async () => {
    const md = serializeToMarkdown();
    if (!md) return;
    try {
      await navigator.clipboard.writeText(md);
      const originalText = copyBtn.textContent;
      copyBtn.textContent = '已複製';
      setTimeout(() => { copyBtn.textContent = originalText; }, 1200);
    } catch (err) {
      copyBtn.textContent = '失敗';
    }
  });

  clearBtn.addEventListener('click', () => {
    clearAllTabstops();
    activeTableEdit = null;
    tableMenu.classList.add('vmd-hidden');
    closeFootnotePopover(false);
    setHelpVisible(false);
    setSettingsVisible(false);
    renderFromMarkdown('', 0, -1, false);
    saveState('', 0, true);
    editor.focus();
  });
})();