/**
 * VideoBox 助手（Chrome MV3 service worker）：
 * - Cookie 一键采集（工具图标点击 / 右键菜单）→ POST /cookies（Netscape 文本）
 * - 页面媒体嗅探（chrome.webRequest 响应头观察）→ POST /sniffed
 * 桥接：http://127.0.0.1:8722 + x-videobox-token（在扩展选项页粘贴 VideoBox 设置页显示的令牌）。
 */

const BRIDGE_URL = 'http://127.0.0.1:8722';

async function getToken() {
  const { token } = await chrome.storage.local.get('token');
  return String(token || '');
}

async function bridgePost(path, body) {
  const token = await getToken();
  if (!token) {
    console.warn('[videobox-ext] 未配置 token（扩展选项页）');
    return { ok: false, error: 'no_token' };
  }
  try {
    const res = await fetch(BRIDGE_URL + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-videobox-token': token },
      body: JSON.stringify(body)
    });
    return { ok: res.ok, status: res.status };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

/** 采集某标签页站点的全部 Cookie → Netscape 文本 */
async function collectCookiesForTab(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const url = new URL(tab.url || '');
  const domain = url.hostname;
  const cookies = await chrome.cookies.getAll({ domain });
  const lines = ['# Netscape HTTP Cookie File', '# Collected by VideoBox extension', ''];
  for (const c of cookies) {
    const d = c.domain.startsWith('.') ? c.domain : '.' + c.domain;
    const flag = 'TRUE';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const exp = c.expirationDate ? String(Math.floor(c.expirationDate)) : '0';
    const name = c.hostOnly ? c.name : c.name;
    const prefix = c.httpOnly ? '#HttpOnly_' : '';
    lines.push(`${prefix}${d}\t${flag}\t${c.path}\t${secure}\t${exp}\t${c.name}\t${c.value}`);
  }
  return { domain, text: lines.join('\n') };
}

async function sendCookiesForTab(tabId) {
  try {
    const { domain, text } = await collectCookiesForTab(tabId);
    const r = await bridgePost('/cookies', { cookie: text });
    notify(r.ok ? `已推送 ${domain} 的 Cookie 到 VideoBox` : '推送失败：' + (r.error || r.status));
  } catch (e) {
    notify('采集失败：' + e);
  }
}

function notify(message) {
  console.log('[videobox-ext]', message);
  // 角标反馈（无需图标资源）
  try {
    chrome.action.setBadgeText({ text: '✓' });
    chrome.action.setBadgeBackgroundColor({ color: '#34c759' });
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), 3000);
  } catch {
    /* ignore */
  }
}

// 工具图标点击 = 采集当前站 Cookie
chrome.action.onClicked.addListener((tab) => {
  if (tab.id) void sendCookiesForTab(tab.id);
});

// 右键菜单
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'videobox-collect-cookies',
    title: '采集本站 Cookie 并发送到 VideoBox',
    contexts: ['page']
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'videobox-collect-cookies' && tab?.id) {
    void sendCookiesForTab(tab.id);
  }
});

// 页面媒体嗅探：观察媒体类响应（MV3 允许观察性 webRequest）
const MEDIA_TYPES = ['media', 'xmlhttprequest', 'other'];
const MEDIA_CT = /video\/|audio\/|mpegurl|octet-stream/i;

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    const headers = details.responseHeaders || [];
    let contentType;
    let contentLength;
    for (const h of headers) {
      const n = (h.name || '').toLowerCase();
      if (n === 'content-type') contentType = h.value;
      if (n === 'content-length') contentLength = Number(h.value);
    }
    const isMedia =
      (contentType && MEDIA_CT.test(contentType)) || MEDIA_TYPES.includes(details.type);
    if (!isMedia || !contentType || !MEDIA_CT.test(contentType)) return;
    let host = '';
    try {
      host = new URL(details.url).hostname;
    } catch {
      return;
    }
    void bridgePost('/sniffed', {
      url: details.url,
      contentType,
      contentLength,
      referer: details.initiator || undefined,
      host
    });
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders']
);
