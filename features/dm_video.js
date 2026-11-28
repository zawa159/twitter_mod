(() => {
  'use strict';
  const app = globalThis.TwitterMod;
  const dm = '[data-testid*="dmDrawer" i], [data-testid*="dmConversation" i], [data-testid*="messageEntry" i], [data-testid*="messageBubble" i], [data-testid*="chatMessage" i], [data-testid*="chatDrawer" i], [data-testid="conversation"], [role="log"]';
  const composer = '[data-testid*="dmComposer" i], [data-testid*="chatComposer" i], [placeholder="メッセージ"], [aria-label="メッセージ"], [data-placeholder="メッセージ"], [placeholder="Message" i], [aria-label="Message" i], [data-placeholder="Message" i], [placeholder="Start a new message" i]';
  const dialog = '[role="dialog"], [aria-modal="true"], [data-testid*="mediaViewer" i], [data-testid*="videoViewer" i]';
  const tweet = 'article, [data-testid="tweet"]';
  const timeline = 'main, [data-testid="primaryColumn"]';
  const boundary = `html, body, ${timeline}, [data-testid*="drawer" i], [data-testid*="conversation" i], [role="log"]`;
  const message = '[data-testid*="messageEntry" i], [data-testid*="messageBubble" i], [data-testid*="chatMessage" i]';
  const edit = 'input,textarea,[contenteditable="true"],[role="textbox"]';
  const videoHint = 'video, [data-testid*="video" i], [aria-label*="動画"], [aria-label*="play video" i], img[src*="video_thumb"], [style*="video_thumb"]';
  // 実機で確認された X Chat の共有投稿構造。通常投稿の media と区別する。
  const embedMarker = '[id^="_xchat-embed-"], [id^="base-ui-_xchat-embed-"]';
  const embedMedia = '[data-testid="post-single-media"]';
  const guarded = new Map();
  const blockedPreviews = new Map();
  // document の監視では ShadowRoot 内の変更・非 composed の play は届かない。
  // この機能だけが open root を監視し、他の5機能には影響させない。
  const roots = new Map();
  let discoveryTimer = null, rootScanTimer = null, enabled = false;
  let lastDiscovery = -Infinity;
  let pending = null;
  let opened = 0, paused = 0, clicks = 0, previews = 0, viewers = 0, dmClicks = 0, last = '待機中';
  const dmRoute = () => /^\/(?:messages|i\/(?:chat|messages))(?:\/|$)/.test(location.pathname);
  function visible(n) {
    if (!n.isConnected || !n.getClientRects().length) return false;
    const r = n.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(n).visibility !== 'hidden';
  }
  function panel(n) {
    if (n.closest(dm) || dmRoute()) return true;
    // 浮動DMは main の外とは限らない。入力欄と局所的なパネルの形から判定。
    for (let p = n, i = 0; p && i < 18 && !p.matches('html, body, [data-testid="primaryColumn"]'); p = p.parentElement, i++) {
      if (!p.querySelector(composer)) continue;
      const r = p.getBoundingClientRect();
      if (r.width > 0 && r.width <= Math.min(innerWidth * .85, 750) && !p.querySelector('[data-testid="primaryColumn"]')) return true;
    }
    return false;
  }
  function tweetURL(value) {
    try {
      const u = new URL(value, location.href);
      if (u.protocol !== 'https:' || !/^(?:www\.)?(?:x|twitter)\.com$/.test(u.hostname) || u.port || u.username || u.password) return null;
      const m = u.pathname.match(/^\/(?:[A-Za-z0-9_]+\/status|i\/web\/status|i\/status)\/(\d+)(?:\/(?:video|photo)\/\d+)?\/?$/);
      return m ? `https://x.com/i/web/status/${m[1]}` : null;
    } catch { return null; }
  }
  function sharedVideo(node) {
    const media = node.closest(embedMedia);
    if (!media || !(media.querySelector('video') || /動画|video/i.test(media.getAttribute('aria-label') || ''))) return null;
    const link = media.closest('a[href]');
    const url = link && tweetURL(link.href);
    // 埋め込み固有IDはリンクのヘッダーに存在する。親パネル全体は探索しない。
    if (!url || !link.querySelector(embedMarker) || link.querySelectorAll(embedMedia).length !== 1) return null;
    return {media, url};
  }
  // Shadow DOM 内でも効くよう、専用の装飾要素に直接スタイルを設定する。
  // ポインター操作を受け取らないため、既存の元投稿を開く処理を妨げない。
  const markerEvents = ['loadedmetadata', 'durationchange', 'emptied', 'loadstart'];
  function durationText(duration) {
    if (!Number.isFinite(duration) || duration <= 0) return '';
    const seconds = Math.floor(duration);
    const h = Math.floor(seconds / 3600);
    const m = Math.floor(seconds / 60) % 60;
    const s = String(seconds % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }
  function removeMarker(state) {
    if (!state.marker) return;
    const {media, overlay, previousPosition} = state.marker;
    overlay.remove();
    if (previousPosition && media.style.getPropertyValue('position') === 'relative' &&
        media.style.getPropertyPriority('position') === '') {
      if (previousPosition.value) media.style.setProperty('position', previousPosition.value, previousPosition.priority);
      else media.style.removeProperty('position');
    }
    state.marker = null;
  }
  function updateMarker(video, state) {
    const shared = sharedVideo(video);
    if (!shared || !video.isConnected) { removeMarker(state); return; }
    const {media} = shared;
    if (state.marker && (state.marker.media !== media || state.marker.overlay.parentNode !== media)) removeMarker(state);
    if (!state.marker) {
      // 同一コンテナに複数の装飾を作らない。
      if (media.querySelector(':scope > [data-twm-dm-video-marker]')) return;
      let previousPosition = null;
      if (getComputedStyle(media).position === 'static') {
        previousPosition = {value: media.style.getPropertyValue('position'), priority: media.style.getPropertyPriority('position')};
        media.style.setProperty('position', 'relative');
      }
      const overlay = document.createElement('div');
      overlay.setAttribute('data-twm-dm-video-marker', '');
      overlay.setAttribute('aria-hidden', 'true');
      overlay.style.cssText = 'position:absolute;inset:0;z-index:2;pointer-events:none;display:block;user-select:none;';
      const play = document.createElement('span');
      play.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:36px;height:36px;border-radius:50%;background:rgba(0,0,0,.58);display:flex;align-items:center;justify-content:center;box-sizing:border-box;border:1px solid rgba(255,255,255,.75);pointer-events:none;';
      const triangle = document.createElement('span');
      triangle.style.cssText = 'display:block;width:0;height:0;margin-left:3px;border-top:7px solid transparent;border-bottom:7px solid transparent;border-left:11px solid #fff;pointer-events:none;';
      play.append(triangle);
      const time = document.createElement('span');
      time.setAttribute('data-twm-dm-video-duration', '');
      time.style.cssText = 'position:absolute;right:5px;bottom:5px;background:rgba(0,0,0,.75);color:#fff;padding:2px 5px;border-radius:4px;font:600 11px/14px Arial,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;display:none;';
      overlay.append(play, time);
      media.append(overlay);
      state.marker = {media, overlay, time, previousPosition};
    }
    const value = durationText(video.duration);
    const {time} = state.marker;
    if (time.textContent !== value) time.textContent = value;
    const display = value ? 'block' : 'none';
    if (time.style.display !== display) time.style.display = display;
  }
  function stopPreview(video) {
    let state = blockedPreviews.get(video);
    if (!state) {
      state = {autoplay: video.hasAttribute('autoplay'), marker: null};
      state.updateMarker = () => updateMarker(video, state);
      blockedPreviews.set(video, state);
      for (const event of markerEvents) video.addEventListener(event, state.updateMarker);
    }
    if (video.hasAttribute('autoplay')) video.removeAttribute('autoplay');
    if (!video.paused) { video.pause(); paused++; }
    updateMarker(video, state);
  }
  function releasePreview(video, state) {
    for (const event of markerEvents) video.removeEventListener(event, state.updateMarker);
    removeMarker(state);
    if (state.autoplay && video.isConnected) video.setAttribute('autoplay', '');
    blockedPreviews.delete(video);
  }
  function openPost(url) {
    pending = null;
    chrome.runtime.sendMessage({type: 'twm-open-dm-post', url}).then(result => {
      if (result?.ok) { opened++; last = '元投稿を新規タブで表示'; }
      else { last = '新規タブ作成失敗'; console.warn('[Twitter Mod] DM 投稿を開けませんでした', result?.error); }
    }).catch(error => { last = '新規タブ作成失敗'; console.warn('[Twitter Mod] DM 投稿を開けませんでした', error); });
  }
  function videoPreview(n) {
    return n.matches(videoHint) || !!n.querySelector(videoHint) ||
      /(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(n.getAttribute('style') || '') ||
      (n.matches('img') && /(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\//.test(n.currentSrc || n.src));
  }
  function findPreview(target) {
    // 透明なオーバーレイや SVG の再生アイコンからも、近くのプレビューを探す。
    for (let n = target, i = 0; n && i < 5 && !n.matches(boundary); n = n.parentElement, i++) {
      if (n.querySelector(composer) || n.querySelectorAll(message).length > 1) break;
      if (videoPreview(n)) return n;
      if (n.matches(message)) break;
    }
    return null;
  }
  function findTweet(node) {
    const direct = node.closest('a[href]');
    if (direct && tweetURL(direct.href)) return tweetURL(direct.href);
    for (let n = node, i = 0; n && i < 9 && !n.matches(boundary); n = n.parentElement, i++) {
      if (n.querySelector(composer) || n.querySelectorAll(message).length > 1) break;
      const urls = [...new Set([...n.querySelectorAll('a[href]')].map(a => tweetURL(a.href)).filter(Boolean))];
      if (urls.length > 1) return null;
      if (urls.length === 1) return urls[0];
      if (n.matches(message) || n.matches(tweet)) break;
      // DM DOM が不明な場合はカード付近だけを探索し、メッセージ一覧に広げない。
      if (n.querySelectorAll('img,video').length > 5 || n.querySelectorAll('a[href]').length > 6) break;
    }
    return null;
  }
  function arm(target, strong) {
    pending = { until: performance.now() + 5000, strong, videos: new Set([...document.querySelectorAll('video')].filter(visible)), url: location.href, target };
  }
  function onClick(event) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const target = event.composedPath().find(node => node instanceof Element) || event.target;
    if (!(target instanceof Element) || target.closest(edit)) return;
    // 既存のパネル判定を通さず、動画と元投稿リンクの明示的な関係を優先する。
    const shared = sharedVideo(target);
    if (shared) {
      clicks++; dmClicks++; previews++;
      event.preventDefault(); event.stopImmediatePropagation();
      last = 'X Chat 埋め込み動画・投稿リンク検出';
      openPost(shared.url);
      return;
    }
    // Shadow DOM では明示的な共有投稿だけを対象とし、曖昧な推測で別の投稿を開かない。
    if (target.getRootNode() !== document) return;
    // 未知の構造は明示的な DM コンテキストに限定。通常投稿の操作には介入しない。
    if (event.defaultPrevented || target.closest('video[controls]')) return;
    const strong = panel(target);
    if (!strong || target.closest(dialog) || (target.closest(tweet) && !target.closest(dm) && !dmRoute())) return;
    const preview = findPreview(target);
    if (!preview) return;
    clicks++; dmClicks++; previews++;
    arm(target, true);
    const url = findTweet(preview);
    last = 'DM操作検出・投稿URL未特定';
    if (!url) return;
    event.preventDefault(); event.stopImmediatePropagation();
    openPost(url);
  }
  function overlay(video) {
    if (video.closest(tweet) || !visible(video)) return null;
    const vr = video.getBoundingClientRect();
    if (vr.width < 160 || vr.height < 90) return null;
    const modal = video.closest(dialog);
    if (modal) { const r = modal.getBoundingClientRect(); if (r.width >= innerWidth * .65 && r.height >= innerHeight * .65) return modal; }
    // role や data-testid を持たない固定オーバーレイも対象にする。
    for (let n = video.parentElement, i = 0; n && i < 16 && !n.matches('html, body'); n = n.parentElement, i++) {
      const r = n.getBoundingClientRect();
      if (getComputedStyle(n).position === 'fixed' && r.width >= innerWidth * .65 && r.height >= innerHeight * .65) return n;
    }
    return null;
  }
  function identify(video) {
    if (!pending || performance.now() > pending.until || pending.videos.has(video)) return null;
    if (location.href !== pending.url && /\/status\/\d+/.test(location.pathname)) return null;
    const host = overlay(video);
    // DM が判別できなかった場合は標準 controls を持つ大型ビューアーだけ。
    if (!host || (!pending.strong && !video.controls)) return null;
    return host;
  }
  function guard(video) {
    if (guarded.has(video)) return;
    const host = identify(video);
    if (!host) return;
    guarded.set(video, {host, autoplay: video.hasAttribute('autoplay'), allowed: false});
    viewers++; last = 'ビューアー検出・自動再生抑制';
    video.removeAttribute('autoplay');
    if (!video.paused) { video.pause(); paused++; }
  }
  function onPlay(event) {
    const v = event.composedPath().find(node => node instanceof HTMLVideoElement) || event.target;
    if (!(v instanceof HTMLVideoElement)) return;
    if (sharedVideo(v)) { stopPreview(v); return; }
    if (v.getRootNode() !== document) return;
    guard(v);
    const state = guarded.get(v);
    if (state && !state.allowed && !v.paused) { v.pause(); paused++; }
  }
  function onIntent(event) {
    if (!event.isTrusted || (event.type === 'keydown' && ![' ', 'Enter', 'k', 'K'].includes(event.key))) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest(edit)) return;
    for (const [v, s] of guarded) {
      const button = target.closest('button,[role="button"]');
      if (target === v || (s.host.contains(target) && button && /再生|play/i.test(button.getAttribute('aria-label') || ''))) {
        s.allowed = true; last = '手動再生を許可';
      }
    }
  }
  function scanPreviews(root) {
    for (const v of root.querySelectorAll(`${embedMedia} video`)) {
      if (sharedVideo(v)) stopPreview(v);
    }
  }
  function unwatch(root, observer) {
    observer.disconnect();
    root.removeEventListener('play', onPlay, true);
    // 通常のユーザークリックは window capture の composedPath で処理される。
    // root 内だけに届く click にも対応する。
    root.removeEventListener('click', onClick, true);
    roots.delete(root);
  }
  function scheduleRootScan() {
    if (!enabled || rootScanTimer !== null) return;
    rootScanTimer = setTimeout(() => {
      rootScanTimer = null;
      if (!enabled) return;
      discoverRoots();
      scanAllPreviews();
    }, 60);
  }
  function watch(root) {
    if (roots.has(root)) return;
    const observer = new MutationObserver(scheduleRootScan);
    roots.set(root, observer);
    root.addEventListener('play', onPlay, true);
    root.addEventListener('click', onClick, true);
    observer.observe(root, {childList: true, subtree: true, attributes: true,
      attributeFilter: ['autoplay', 'src', 'poster', 'id', 'href', 'data-testid', 'aria-label']});
    scanPreviews(root);
  }
  function discoverRoots(force = false) {
    const now = performance.now();
    if (!force && now - lastDiscovery < 750) return;
    lastDiscovery = now;
    for (const [root, observer] of roots) if (!root.host.isConnected) unwatch(root, observer);
    // attachShadow は外側の document observer に通知されないため定期的にも探索する。
    // 入れ子の open root を含む。URLやパネルの位置では限定しない。
    const queue = [document];
    for (let i = 0; i < queue.length; i++) {
      for (const node of queue[i].querySelectorAll('*')) {
        const root = node.shadowRoot;
        if (!root) continue;
        watch(root);
        queue.push(root);
      }
    }
  }
  function scanAllPreviews() {
    for (const [v, state] of blockedPreviews) if (!v.isConnected || !sharedVideo(v)) releasePreview(v, state);
    scanPreviews(document);
    for (const root of roots.keys()) if (root.host.isConnected) scanPreviews(root);
  }
  function scan() {
    if (!enabled) return;
    discoverRoots();
    scanAllPreviews();
    for (const [v, s] of guarded) if (!v.isConnected || !s.host.isConnected || !visible(v)) guarded.delete(v);
    if (pending && performance.now() > pending.until) pending = null;
    if (pending) for (const v of document.querySelectorAll('video')) guard(v);
  }
  const listeners = [['click', onClick], ['play', onPlay], ['pointerdown', onIntent], ['keydown', onIntent]];
  app.register({id: 'dmVideo',
    enable() {
      enabled = true;
      lastDiscovery = -Infinity;
      for (const [e, f] of listeners) window.addEventListener(e, f, true);
      scan();
      discoveryTimer = setInterval(() => { if (!document.hidden) scan(); }, 1000);
    }, scan,
    stats() { return {opened, paused, clicks, dmClicks, previews, viewers, blockedPreviews: blockedPreviews.size,
      shadowRoots: roots.size, shadowPreviews: [...blockedPreviews.keys()].filter(v => v.getRootNode() instanceof ShadowRoot).length, last}; },
    onNavigate(newUrl) { if (/\/status\/\d+/.test(new URL(newUrl).pathname)) pending = null; lastDiscovery = -Infinity; },
    disable() {
      enabled = false;
      clearInterval(discoveryTimer); discoveryTimer = null;
      clearTimeout(rootScanTimer); rootScanTimer = null;
      for (const [e, f] of listeners) window.removeEventListener(e, f, true);
      for (const [root, observer] of roots) unwatch(root, observer);
      for (const [v,s] of guarded) if (v.isConnected && s.autoplay) v.setAttribute('autoplay', '');
      guarded.clear();
      for (const [v, state] of blockedPreviews) releasePreview(v, state);
      pending = null;
    }
  });
})();
