const NATIVE_HOST_NAME = 'com.vmd.notes_host';

let nativePort = null;
let reqSeq = 0;
const pendingRequests = new Map();

async function broadcastToAllTabs(message, excludedTabId = null) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id && tab.id !== excludedTabId) {
      chrome.tabs.sendMessage(tab.id, message).catch(() => {});
    }
  }
}

function ensureNativePort() {
  if (nativePort) return nativePort;

  const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);

  port.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== 'object') return;

    // 1. 回應來自 content script 的請求
    if (msg.id !== undefined && pendingRequests.has(msg.id)) {
      const { resolve, timer } = pendingRequests.get(msg.id);
      clearTimeout(timer);
      pendingRequests.delete(msg.id);
      resolve(msg);
      return;
    }

    // 2. Python 背景監聽執行緒主動推送的外部檔案變更（Obsidian 修改磁碟檔案）
    if (msg.type === 'VMD_FS_EXTERNAL_UPDATE') {
      broadcastToAllTabs(msg);
    }
  });

  port.onDisconnect.addListener(() => {
    const errText = chrome.runtime.lastError?.message || 'Native host disconnected';
    nativePort = null;
    for (const [id, entry] of pendingRequests.entries()) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, status: 'unlinked', error: errText });
      pendingRequests.delete(id);
    }
  });

  nativePort = port;
  return port;
}

function callNativeHost(payload, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let port;
    try {
      port = ensureNativePort();
    } catch (err) {
      resolve({ ok: false, status: 'unlinked', error: String(err) });
      return;
    }

    const id = ++reqSeq;
    const timer = setTimeout(() => {
      if (pendingRequests.has(id)) {
        pendingRequests.delete(id);
        resolve({ ok: false, error: 'Native host timeout' });
      }
    }, timeoutMs);

    pendingRequests.set(id, { resolve, timer });
    try {
      port.postMessage({ ...payload, id });
    } catch (err) {
      clearTimeout(timer);
      pendingRequests.delete(id);
      nativePort = null;
      resolve({ ok: false, status: 'unlinked', error: String(err) });
    }
  });
}

async function togglePanelInActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'VMD_TOGGLE_PANEL' }).catch(() => {});
  }
}

chrome.action.onClicked.addListener(togglePanelInActiveTab);
chrome.commands.onCommand.addListener((cmd) => {
  if (cmd === 'toggle-vmd-panel') togglePanelInActiveTab();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'VMD_OPEN_URL') {
    let targetUrl;
    try {
      targetUrl = new URL(msg.url);
    } catch (err) {
      sendResponse({ ok: false, error: '無效的網址' });
      return false;
    }

    const allowedProtocols = new Set([
      'http:', 'https:', 'obsidian:', 'mailto:', 'tel:', 'vscode:', 'vscode-insiders:'
    ]);
    if (!allowedProtocols.has(targetUrl.protocol)) {
      sendResponse({ ok: false, error: '不允許開啟此網址協定' });
      return false;
    }

    chrome.tabs.create({ url: targetUrl.href }, (tab) => {
      if (chrome.runtime.lastError) {
        sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      sendResponse({ ok: true, tabId: tab && tab.id });
    });
    return true;
  }

  // 點擊「📁 連結資料夾」時，呼叫 Python 彈出 Windows 原生資料夾選擇視窗
  if (msg.type === 'VMD_OPEN_BRIDGE') {
    callNativeHost({ type: 'VMD_FS_PICK_FOLDER' }, 120000)
      .then(async (res) => {
        if (res.ok) {
          try {
            await broadcastToAllTabs({ type: 'VMD_FS_REFRESH_ALL', forceLoad: true });
          } catch (err) {
            console.error('Failed to refresh tabs after selecting a folder:', err);
          }
        }
        sendResponse(res);
      })
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  // 其餘檔案操作直接轉發給 Python Native Host
  if ([
    'VMD_FS_STATUS',
    'VMD_FS_LIST',
    'VMD_FS_READ',
    'VMD_FS_READ_PREVIEW',
    'VMD_FS_WRITE',
    'VMD_FS_CREATE',
    'VMD_FS_RENAME',
    'VMD_FS_DELETE'
  ].includes(msg.type)) {
    callNativeHost(msg)
      .then(async (res) => {
        if (res.ok && ['VMD_FS_CREATE', 'VMD_FS_RENAME', 'VMD_FS_DELETE'].includes(msg.type)) {
          try {
            await broadcastToAllTabs(
              {
                type: 'VMD_FS_REFRESH_ALL',
                createWhenEmpty: msg.type !== 'VMD_FS_DELETE'
              },
              sender && sender.tab ? sender.tab.id : null
            );
          } catch (err) {
            console.error('Failed to refresh note lists in other tabs:', err);
          }
        }
        sendResponse(res);
      })
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});