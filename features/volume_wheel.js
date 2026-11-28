(() => {
  'use strict';
  const app = globalThis.TwitterMod;
  const step = 5;
  const interval = 70;
  let last = null;
  let feedback = null;
  let timer = 0;
  let operations = 0;

  function clearFeedback() {
    clearTimeout(timer);
    timer = 0;
    if (!feedback) return;
    feedback.node.remove();
    feedback.player.classList.remove('twm-volume-position');
    feedback = null;
  }
  function showFeedback(player, video) {
    if (feedback?.player !== player) {
      clearFeedback();
      const node = document.createElement('div');
      node.className = 'twm-volume-feedback';
      node.setAttribute('aria-hidden', 'true');
      if (getComputedStyle(player).position === 'static' || player.classList.contains('twm-speed-position')) player.classList.add('twm-volume-position');
      player.append(node);
      feedback = { player, node };
    }
    const value = Math.round(video.volume * 100);
    feedback.node.textContent = `${video.muted ? 'ミュート中・' : '音量 '}${value}%`;
    clearTimeout(timer);
    timer = setTimeout(clearFeedback, 800);
  }
  function isGif(video, player) {
    return Boolean(video.closest('[data-testid="gifPlayer"], [data-testid="animatedGif"]')) ||
      [...player.querySelectorAll('[data-testid="gifLabel"], [data-testid="animatedGifLabel"], [aria-label="GIF"], [data-testid="videoLabel"]')].some(node => /gif/i.test(`${node.getAttribute('aria-label') || ''} ${node.textContent}`));
  }
  function findVideo(event) {
    const target = event.target;
    if (!(target instanceof Element) || target.getRootNode() !== document || target.closest('[contenteditable="true"], textarea, select, [role="menu"], [role="listbox"], .twm-speed-group')) return null;
    const slider = target.closest('input, [role="slider"]');
    if (slider && !slider.closest('[data-testid*="volume" i], [aria-label*="volume" i], [aria-label*="音量"]')) return null;
    const player = app.getPlayer(target);
    if (!player || player.closest('.twm-ad-collapsed, [hidden], [aria-hidden="true"]')) return null;
    const videos = player.querySelectorAll('video');
    if (videos.length !== 1) return null;
    const video = videos[0];
    if (video.closest('[data-testid="post-single-media"]') || isGif(video, player)) return null;
    if (getComputedStyle(video).visibility !== 'visible') return null;
    const r = video.getBoundingClientRect();
    // 動画面内に限定し、投稿本文や動画の外側のスクロールは横取りしない。
    if (!r.width || !r.height || event.clientX < r.left || event.clientX >= r.right || event.clientY < r.top || event.clientY >= r.bottom) return null;
    return { player, video };
  }
  function onWheel(event) {
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || !event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const target = findVideo(event);
    if (!target || !event.cancelable) return;
    const { player, video } = target;
    // 再生中の動画だけを対象にし、未再生・一時停止・終了時はスクロールを妨げない。
    if (video.paused || video.ended) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const direction = event.deltaY < 0 ? 1 : -1;
    const now = performance.now();
    if (last?.video === video && last.direction === direction && now - last.time < interval) return;
    last = { video, direction, time: now };
    const next = Math.max(0, Math.min(100, Math.round(video.volume * 100) + direction * step)) / 100;
    if (Math.abs(next - video.volume) > 0.0001) {
      // 保存値を先に同期更新することで、音量記憶側がユーザー操作をリセットしない。
      if (app.settings.rememberVolume) app.setSetting('videoVolume', next).catch(error => console.warn('[Twitter Mod] ホイール音量保存失敗', error));
      video.volume = next;
      operations++;
    }
    showFeedback(player, video);
  }
  app.register({
    id: 'volumeWheel',
    stats() { return operations; },
    enable() { window.addEventListener('wheel', onWheel, { capture: true, passive: false }); },
    onNavigate() { last = null; clearFeedback(); },
    disable() { window.removeEventListener('wheel', onWheel, true); last = null; clearFeedback(); }
  });
})();
