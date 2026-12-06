(() => {
  'use strict';
  const app = globalThis.TwitterMod;
  const active = new Set();
  let lastUrl = location.href;
  let timer = null;
  let initialized = false;
  let scans = 0;
  const dmPanel = '[data-testid*="chatDrawer" i], [data-testid*="chatConversation" i], [data-testid*="chatRoom" i], [data-testid*="chatList" i], [data-testid*="chatMessage" i], [data-testid*="dmDrawer" i], [data-testid*="dmConversation" i], [data-testid*="messageEntry" i], [data-testid*="messageBubble" i], [data-testid="conversation"], [role="log"]';
  const dmTitle = 'h1,h2,h3,[role="heading"],span,div';
  const dmTitles = new Set(['チャット', 'Chat', 'Chats']);
  const dmComposer = '[data-testid*="dmComposer" i], [placeholder="メッセージ"], [aria-label="メッセージ"], [data-placeholder="メッセージ"], [placeholder="Message" i], [aria-label="Message" i], [data-placeholder="Message" i], [placeholder="Start a new message" i]';
  const dmEmbed = '[id^="_xchat-embed-"], [id^="base-ui-_xchat-embed-"]';
  const dmObserverOptions = {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ['aria-expanded', 'aria-controls', 'aria-hidden', 'hidden', 'role', 'class', 'data-state', 'data-testid', 'autoplay', 'src', 'poster', 'id', 'href', 'aria-label', 'placeholder', 'data-placeholder', 'style']
  };
  const dmRoots = new Map();
  const dmMarkers = new Map();
  const dmChanges = new Set();
  let dmActive = false;
  let dmQueued = false;
  let dmProbe = null;
  let dmProbeScopes = [];

  function markerScope(node) {
    if (node.matches(dmEmbed)) return node.closest('a[href]') || node;
    if (node.matches(dmPanel)) return node.closest('section,aside,[role="dialog"]') || node;
    if (node.localName.includes('-') && /chat|message|dm-drawer/.test(node.localName)) return node;
    if (!node.matches(dmComposer) && (!node.matches(dmTitle) ||
        (node.childElementCount && !node.matches('h1,h2,h3,[role="heading"]')) ||
        !dmTitles.has(node.textContent.replace(/\s+/g, ' ').trim()))) return null;
    if (node.closest('article,[data-testid="tweet"],nav,[role="navigation"],a[href]')) return null;
    return node.closest(dmPanel) || node.closest('section,aside,[role="dialog"]') || node.parentElement?.parentElement;
  }
  function inspect(node) {
    if (node.shadowRoot) watchDmRoot(node.shadowRoot);
    const scope = markerScope(node);
    if (scope) dmMarkers.set(node, scope);
    else dmMarkers.delete(node);
  }
  function walkElements(node, visit) {
    if (node instanceof Element) visit(node);
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) visit(walker.currentNode);
  }
  function inspectTree(node) {
    if (node instanceof Element || node instanceof Document || node instanceof ShadowRoot) walkElements(node, inspect);
  }
  function watchDmRoot(root) {
    if (dmRoots.has(root) || !root.host.isConnected) return;
    const observer = new MutationObserver(records => dmMutations(root, records));
    dmRoots.set(root, observer);
    observer.observe(root, dmObserverOptions);
    inspectTree(root);
    queueDm(root);
  }
  function dmMutations(root, records) {
    if (!dmActive) return;
    const targets = new Set();
    const additions = new Set();
    for (const record of records) {
      const element = record.target instanceof Element ? record.target : record.target.parentElement;
      if (element?.isConnected) targets.add(element);
      for (const node of record.addedNodes) if (node.isConnected) additions.add(node);
    }
    for (const element of targets) if (!additions.has(element)) inspect(element);
    for (const node of additions) inspectTree(node);
    queueDm(root);
  }
  function queueDm(root) {
    dmChanges.add(root);
    if (dmQueued) return;
    dmQueued = true;
    queueMicrotask(() => {
      dmQueued = false;
      if (dmActive) notifyDm();
    });
  }
  function refreshDm() {
    queueDm(document);
    for (const root of dmRoots.keys()) dmChanges.add(root);
  }
  function notifyDm() {
    for (const [root, observer] of dmRoots) {
      if (root.host.isConnected) continue;
      observer.disconnect();
      dmRoots.delete(root);
    }
    const scopes = new Map();
    if (document.body && /^\/(?:messages|i\/(?:chat|messages))(?:\/|$)/.test(location.pathname)) {
      scopes.set(document, new Set([document.querySelector('main') || document.body]));
    }
    for (const [marker, scope] of dmMarkers) {
      if (!marker.isConnected || !scope.isConnected) {
        dmMarkers.delete(marker);
        continue;
      }
      const root = scope.getRootNode();
      if (!scopes.has(root)) scopes.set(root, new Set());
      scopes.get(root).add(scope);
    }
    for (const group of scopes.values()) {
      for (const scope of group) if ([...group].some(parent => parent !== scope && parent.contains(scope))) group.delete(scope);
    }
    const changes = new Set(dmChanges);
    dmChanges.clear();
    for (const feature of app.features) if (active.has(feature.id)) run(feature, 'onDmUpdate', changes, scopes, dmRoots);
    dmProbeScopes = document.hidden ? [] : [...scopes.values()].flatMap(group => [...group].filter(isVisibleDmScope));
    if (dmProbeScopes.length && dmProbe === null) dmProbe = setTimeout(probeDmRoots, 500);
    else if (!dmProbeScopes.length && dmProbe !== null) {
      clearTimeout(dmProbe);
      dmProbe = null;
    }
  }
  function isVisibleDmScope(scope) {
    return scope.isConnected && scope.getClientRects().length && !scope.closest('[hidden],[aria-hidden="true"]');
  }
  function probeDmRoots() {
    dmProbe = null;
    if (!dmActive || document.hidden) return;
    // attachShadow() は祖先の MutationObserver では見えない。表示中の DM とその内側の open root を確認する。
    const seen = new Set();
    function inspectHost(node) {
      const root = node.shadowRoot;
      if (!root || seen.has(root)) return;
      seen.add(root);
      watchDmRoot(root);
      walkElements(root, inspectHost);
    }
    const scopes = dmProbeScopes.filter(isVisibleDmScope);
    for (const scope of scopes) walkElements(scope, inspectHost);
    if (scopes.length) dmProbe = setTimeout(probeDmRoots, 500);
  }
  function stopDm() {
    clearTimeout(dmProbe);
    dmProbe = null;
    for (const observer of dmRoots.values()) observer.disconnect();
    dmProbeScopes = [];
    dmRoots.clear();
    dmMarkers.clear();
    dmChanges.clear();
  }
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
    if (dmActive) {
      refreshDm();
    }
    scheduleScan();
  }
  function syncFeatures() {
    let dmChanged = false;
    for (const feature of app.features) {
      if (app.settings[feature.id] && !active.has(feature.id)) {
        active.add(feature.id);
        dmChanged ||= Boolean(feature.onDmUpdate);
        run(feature, 'enable');
      } else if (!app.settings[feature.id] && active.has(feature.id)) {
        active.delete(feature.id);
        dmChanged ||= Boolean(feature.onDmUpdate);
        run(feature, 'disable');
      }
    }
    if (dmChanged) {
      const wasActive = dmActive;
      dmActive = app.features.some(feature => active.has(feature.id) && feature.onDmUpdate);
      if (dmActive) {
        if (!wasActive) inspectTree(document);
        refreshDm();
      } else stopDm();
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
        if (key === 'videoVolume' && !app.acceptStoredVolume(change.newValue)) continue;
        app.settings[key] = app.normalize(key, change.newValue);
        changed[key] = app.settings[key];
      }
      if (!Object.keys(changed).length) return;
      if (Object.keys(changed).some(key => key !== 'videoVolume')) syncFeatures();
      for (const feature of app.features) if (active.has(feature.id)) run(feature, 'onSettingsChanged', changed);
    });
    syncFeatures();
    // 全機能で一つの監視を共有。自作ボタンによる変更も次回走査にまとめる。
    const commonAttributes = ['src', 'srcset', 'data-testid', 'aria-label', 'poster'];
    const observer = new MutationObserver(records => {
      if (records.some(record => record.type !== 'attributes' || commonAttributes.includes(record.attributeName))) scheduleScan();
      dmMutations(document, records);
    });
    observer.observe(document, { ...dmObserverOptions, attributeFilter: [...new Set([...commonAttributes, ...dmObserverOptions.attributeFilter])] });
    document.addEventListener('visibilitychange', () => {
      if (dmActive) refreshDm();
      if (document.hidden) app.flushVideoVolume();
    });
    window.addEventListener('pagehide', app.flushVideoVolume);
    window.addEventListener('blur', app.flushVideoVolume);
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
