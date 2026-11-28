// 複数タブをポップアップブロックに依存せず開くための MV3 Service Worker。
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!['twm-open-originals', 'twm-open-dm-post'].includes(message?.type)) return;
  const source = sender.url || sender.tab?.url || '';
  if (sender.id !== chrome.runtime.id || !sender.tab || !/^https:\/\/(?:www\.)?(?:x|twitter)\.com(?:\/|$)/.test(source)) {
    sendResponse({ok: false, error: '対象外の送信元'});
    return;
  }
  if (message.type === 'twm-open-dm-post') {
    if (typeof message.url !== 'string' || !/^https:\/\/x\.com\/i\/web\/status\/\d+$/.test(message.url)) { sendResponse({ok: false, error: '対象外の投稿URL'}); return; }
    chrome.tabs.create({url: message.url, active: true, windowId: sender.tab.windowId, index: sender.tab.index + 1}).then(() => sendResponse({ok: true}), error => sendResponse({ok: false, error: String(error)}));
    return true;
  }
  if (!Array.isArray(message.urls) || !message.urls.length || message.urls.length > 32) {
    sendResponse({ok: false, error: '画像件数が不正です'});
    return;
  }
  const urls = [...new Set(message.urls)];
  try {
    for (const value of urls) {
      const url = new URL(value);
      if (typeof value !== 'string' || url.origin !== 'https://pbs.twimg.com' || url.username || url.password || !url.pathname.startsWith('/media/') || url.searchParams.get('name') !== 'orig') throw new Error('対象外の画像URL');
    }
  } catch (error) {
    sendResponse({ok: false, error: String(error)});
    return;
  }
  (async () => {
    let opened = 0;
    try {
      for (const url of urls) {
        await chrome.tabs.create({url, active: false, windowId: sender.tab.windowId, index: sender.tab.index + 1 + opened});
        opened++;
      }
      sendResponse({ok: true, opened});
    } catch (error) { sendResponse({ok: false, opened, error: String(error)}); }
  })();
  return true;
});
