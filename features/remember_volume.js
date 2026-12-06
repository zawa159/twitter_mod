(() => {
  'use strict';
  const app = globalThis.TwitterMod;
  let state = new WeakMap();
  let intent = new WeakMap();
  let dragVideo = null;
  const videos = new Set();
  const tolerance = 0.001;
  function getState(video) {
    if (!state.has(video)) state.set(video, { expected: null, resets: [] });
    return state.get(video);
  }
  function apply(video, force = false) {
    const current = getState(video);
    const target = app.settings.videoVolume;
    if (Math.abs(video.volume - target) < tolerance) return;
    const now = performance.now();
    current.resets = current.resets.filter(time => now - time < 1000);
    // サイト側が volumechange に反応して値を戻す場合の無限ループ防止。
    if (!force && current.resets.length >= 4) return;
    current.resets.push(now);
    current.expected = target;
    video.volume = target;
    // ミュート状態は変更しない（自動再生で突然音が鳴ることを防ぐ）。
  }
  function volumeControl(target) {
    if (!(target instanceof Element)) return null;
    const player = app.getPlayer(target);
    if (!player) return null;
    for (let node = target; node && node !== player; node = node.parentElement) {
      const testId = node.getAttribute('data-testid') || '';
      const label = [node.getAttribute('aria-label'), node.getAttribute('title')].filter(Boolean).join(' ');
      const slider = node.matches('input[type="range"], [role="slider"]');
      if (/volume.*(?:slider|range|level)|(?:slider|range|level).*volume/i.test(testId) || (slider && /volume|音量|ボリューム/i.test(`${testId} ${label}`))) return player.querySelector('video');
      if (slider) {
        // スライダー自身に名前がなく、音量コントロールの親要素に名前がある場合。
        const parent = node.parentElement?.closest('[data-testid*="volume" i], [aria-label*="volume" i], [aria-label*="音量"]');
        if (parent && player.contains(parent) && !/mute|ミュート/i.test(parent.getAttribute('aria-label') || '')) return player.querySelector('video');
      }
    }
    return null;
  }
  function mark(video) { if (video) intent.set(video, performance.now() + 900); }
  function onPointerDown(event) { dragVideo = volumeControl(event.target); mark(dragVideo); }
  function onPointerMove() { if (dragVideo) mark(dragVideo); }
  function onPointerUp() { mark(dragVideo); dragVideo = null; }
  function onControl(event) { mark(volumeControl(event.target)); }
  function onKey(event) { if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) onControl(event); }
  function onVolumeChange(event) {
    const video = event.target;
    if (!(video instanceof HTMLVideoElement)) return;
    const current = getState(video);
    const actual = video.volume;
    if (current.expected !== null && Math.abs(actual - current.expected) < tolerance) { current.expected = null; return; }
    current.expected = null;
    if (Math.abs(actual - app.settings.videoVolume) < tolerance) return;
    if (video === dragVideo || (intent.get(video) ?? -1) >= performance.now()) {
      app.queueVideoVolume(actual);
      return;
    }
    apply(video);
  }
  function onMediaReady(event) {
    const video = event.target;
    if (video instanceof HTMLVideoElement ) {
      if (video !== dragVideo && (intent.get(video) ?? -1) < performance.now()) apply(video, true);
    }
  }
  const listeners = [ ['pointerdown', onPointerDown], ['pointermove', onPointerMove], ['pointerup', onPointerUp], ['pointercancel', onPointerUp], ['click', onControl], ['input', onControl], ['keydown', onKey], ['volumechange', onVolumeChange], ['play', onMediaReady], ['loadedmetadata', onMediaReady] ];
  app.register({
    id: 'rememberVolume',
    enable() { for (const [name, callback] of listeners) window.addEventListener(name, callback, true); },
    scan() {
      for (const video of videos) if (!document.contains(video)) videos.delete(video);
      if (dragVideo && !document.contains(dragVideo)) dragVideo = null;
      for (const video of document.querySelectorAll('video')) {
        videos.add(video);
        if (!state.has(video)) apply(video, true);
      }
    },
    onSettingsChanged(changes) {
      if (!('videoVolume' in changes)) return;
      for (const video of videos) {
        if (!document.contains(video)) videos.delete(video);
        else if (video !== dragVideo && (intent.get(video) ?? -1) < performance.now()) apply(video, true);
      }
    },
    onNavigate() { dragVideo = null; intent = new WeakMap(); },
    disable() {
      for (const [name, callback] of listeners) window.removeEventListener(name, callback, true);
      app.flushVideoVolume();
      videos.clear();
      state = new WeakMap(); intent = new WeakMap(); dragVideo = null;
    }
  });
})();
