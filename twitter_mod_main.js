(() => {
  'use strict';
  const app = globalThis.TwitterMod;
  const active = new Set();
  let lastUrl = location.href;
  let timer = null;
  let initialized = false;
  let scans = 0;
  const errors = {};
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== 'twm-status' || sender.id !== chrome.runtime.id) return;
    const videos = [...document.querySelectorAll('video')];
    reply({ version: chrome.runtime.getManifest().version, initialized, scans,
      active: [...active], errors: {...errors}, videos: videos.length,
      players: new Set(videos.map(video => app.getPlayer(video)).filter(Boolean)).size,
      images: [...document.images].filter(img => /pbs\.twimg\.com\/media\//.test(img.currentSrc || img.src)).length,
      collapsedAds: document.querySelectorAll('.twm-ad-collapsed').length,
      totalAds: document.querySelectorAll('.twm-ad').length,
      originalButtons: document.querySelectorAll('.twm-original-open').length,
      fullscreenButtons: active.has('windowFullscreen') ? app.features.find(feature => feature.id === 'windowFullscreen').countControls() : 0,
      volumeWheelOperations: app.features.find(feature => feature.id === 'volumeWheel')?.stats() ?? 0,
      speedControls: document.querySelectorAll('.twm-speed-group').length,
      dmDefaultFilter: app.features.find(feature => feature.id === 'dmDefaultFilter')?.stats(),
      dmVideo: app.features.find(feature => feature.id === 'dmVideo')?.stats(),
      rates: videos.slice(0, 5).map(video => video.playbackRate),
      volumes: videos.slice(0, 5).map(video => Math.round(video.volume * 100)) });
  });
  function run(feature, method, ...args) {
    try { feature[method]?.(...args); }
    catch (error) { errors[`${feature.id}.${method}`] = String(error); console.error(`[Twitter Mod] ${feature.id}.${method}`, error); }
  }
  function executeFunctions() {
    timer = null;
    scans++;
    checkNavigation();
    for (const feature of app.features) if (active.has(feature.id)) run(feature, 'scan');
  }
  function scheduleScan() {
    if (timer === null) timer = setTimeout(executeFunctions, app.config.domCheckMs);
  }
  function checkNavigation() {
    if (lastUrl === location.href) return;
    const previous = lastUrl;
    lastUrl = location.href;
    for (const feature of app.features) if (active.has(feature.id)) run(feature, 'onNavigate', lastUrl, previous);
    scheduleScan();
  }
  function syncFeatures() {
    for (const feature of app.features) {
      if (app.settings[feature.id] && !active.has(feature.id)) {
        active.add(feature.id);
        run(feature, 'enable');
      } else if (!app.settings[feature.id] && active.has(feature.id)) {
        active.delete(feature.id);
        run(feature, 'disable');
      }
    }
    scheduleScan();
  }
  async function initialize() {
    try { await app.loadSettings(); }
    catch (error) { errors.settings = String(error); console.warn('[Twitter Mod] 設定の読み込み失敗。初期値を使用します。', error); }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      const changed = {};
      for (const [key, change] of Object.entries(changes)) {
        if (!(key in app.defaults)) continue;
        app.settings[key] = app.normalize(key, change.newValue);
        changed[key] = app.settings[key];
      }
      if (!Object.keys(changed).length) return;
      syncFeatures();
      for (const feature of app.features) if (active.has(feature.id)) run(feature, 'onSettingsChanged', changed);
    });
    syncFeatures();
    // 全機能で一つの監視を共有。自作ボタンによる変更も次回走査にまとめる。
    const observer = new MutationObserver(scheduleScan);
    observer.observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['src', 'srcset', 'data-testid', 'aria-label', 'poster'] });
    window.addEventListener('popstate', checkNavigation);
    window.addEventListener('hashchange', checkNavigation);
    window.addEventListener('focus', scheduleScan);
    // pushState / replaceState による SPA 遷移も検知する。
    setInterval(checkNavigation, app.config.navigationCheckMs);
    // DOM属性以外の遅延読み込みや再描画も補足する。
    document.addEventListener('load', event => { if (event.target instanceof HTMLImageElement) scheduleScan(); }, true);
    document.addEventListener('loadedmetadata', scheduleScan, true);
    setInterval(() => { if (!document.hidden) scheduleScan(); }, 2500);
    initialized = true;
    console.info('[Twitter Mod] 起動完了', chrome.runtime.getManifest().version);
  }
  initialize().catch(error => { errors.initialize = String(error); console.error("[Twitter Mod] 初期化失敗", error); });
})();
