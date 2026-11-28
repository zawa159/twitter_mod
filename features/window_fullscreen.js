(() => {
  'use strict';
  const app = globalThis.TwitterMod;
  const fullClass = 'twm-window-fullscreen';
  let current = null;
  let restoreFrame = 0;
  let lastPlayer = null;
  const controls = 'button, [role="button"]';
  function isNativeFullscreen(button) {
    if (!button) return false;
    const testId = button.getAttribute('data-testid') || '';
    const label = ['aria-label', 'title', 'data-tooltip'].map(key => button.getAttribute(key) || '').join(' ');
    return /fullscreen/i.test(testId) || /full[\s-]?screen|全画面|フルスクリーン/i.test(label);
  }
  function captureScroll(player) {
    const nested = [];
    for (let node = player.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      if (node === document.scrollingElement) continue;
      const style = getComputedStyle(node);
      if (/(auto|scroll|hidden)/.test(style.overflowX + ' ' + style.overflowY)) {
        nested.push({ node, x: node.scrollLeft, y: node.scrollTop });
      }
    }
    return { x: window.scrollX, y: window.scrollY, nested, url: location.href };
  }
  function restoreScroll(state) {
    if (state.url !== location.href) return;
    for (const { node, x, y } of state.nested) {
      if (node.isConnected && (node.scrollLeft !== x || node.scrollTop !== y)) node.scrollTo({ left: x, top: y, behavior: 'instant' });
    }
    if (window.scrollX !== state.x || window.scrollY !== state.y) window.scrollTo({ left: state.x, top: state.y, behavior: 'instant' });
  }
  function exit(restore = true) {
    if (!current) return;
    const { player, placeholder, focus, scroll, onToggle } = current;
    current = null;
    player.removeEventListener('toggle', onToggle);
    if (player.matches(':popover-open')) player.hidePopover();
    player.classList.remove(fullClass);
    player.removeAttribute('popover');
    placeholder.remove();
    if (restore && scroll.url === location.href) {
      if (focus?.isConnected && focus !== document.body) focus.focus({ preventScroll: true });
      restoreScroll(scroll);
      // 解除に伴うレイアウト更新のみ補正。継続的なスクロール固定はしない。
      restoreFrame = requestAnimationFrame(() => { restoreFrame = 0; if (!current) restoreScroll(scroll); });
    }
  }
  function toggle(player) {
    if (!player?.querySelector('video')) return;
    if (current?.player === player) { exit(); return; }
    if (typeof player.showPopover !== 'function' || player.hasAttribute('popover')) return;
    exit(false);
    if (restoreFrame) cancelAnimationFrame(restoreFrame);
    const scroll = captureScroll(player);
    const focus = document.activeElement;
    const style = getComputedStyle(player);
    const placeholder = document.createElement('div');
    placeholder.className = 'twm-fullscreen-placeholder';
    placeholder.setAttribute('aria-hidden', 'true');
    // 元のレイアウト上の寸法を保持する。transform 後の画面座標ではなく CSS の寸法を使用。
    Object.assign(placeholder.style, {
      boxSizing: style.boxSizing, width: style.width, height: style.height,
      minWidth: style.minWidth, minHeight: style.minHeight, maxWidth: style.maxWidth, maxHeight: style.maxHeight,
      padding: style.padding, border: style.border, margin: style.margin,
      display: style.display, flex: style.flex, alignSelf: style.alignSelf, order: style.order,
      gridArea: style.gridArea, position: style.position, inset: style.inset,
      visibility: 'hidden', pointerEvents: 'none'
    });
    const onToggle = () => { if (current?.player === player && !player.matches(':popover-open')) exit(); };
    current = { player, placeholder, focus, scroll, onToggle };
    player.before(placeholder);
    player.classList.add(fullClass);
    player.setAttribute('popover', 'manual');
    player.addEventListener('toggle', onToggle);
    try { player.showPopover(); restoreScroll(scroll); }
    catch (error) { exit(); console.warn('[Twitter Mod] 最大化できませんでした', error); }
  }
  function onClick(event) {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest(controls);
    if (!isNativeFullscreen(button)) return;
    const player = app.getPlayer(button);
    if (!player?.querySelector('video')) return;
    if (current?.player !== player && (typeof player.showPopover !== 'function' || player.hasAttribute('popover'))) return;
    event.preventDefault(); event.stopImmediatePropagation();
    toggle(player);
  }
  function visiblePlayers() {
    const players = new Map();
    for (const video of document.querySelectorAll('video')) {
      const player = app.getPlayer(video);
      if (!player || player.closest('.twm-hidden-ad, [hidden], [aria-hidden="true"]')) continue;
      const style = getComputedStyle(video);
      if (style.visibility !== 'visible' || style.display === 'none') continue;
      const r = video.getBoundingClientRect();
      const area = Math.max(0, Math.min(innerWidth, r.right) - Math.max(0, r.left)) *
        Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top));
      if (!area) continue;
      const distance = Math.hypot((r.left + r.right - innerWidth) / 2, (r.top + r.bottom - innerHeight) / 2);
      const playing = !video.paused && !video.ended;
      const previous = players.get(player);
      if (!previous || area > previous.area) players.set(player, { player, area, distance, playing });
    }
    return [...players.values()];
  }
  function choosePlayer() {
    const candidates = visiblePlayers();
    const focused = app.getPlayer(document.activeElement);
    candidates.sort((a, b) => {
      const priority = item => item.player.matches(':hover') ? 4 : item.player === focused ? 3 : item.player === lastPlayer ? 2 : item.playing ? 1 : 0;
      return priority(b) - priority(a) || b.area - a.area || a.distance - b.distance;
    });
    return candidates[0]?.player;
  }
  function onPointerDown(event) {
    cancelRestore();
    const player = app.getPlayer(event.target);
    lastPlayer = player?.querySelector('video') ? player : null;
  }
  function isEditing(event) {
    const selector = 'input, textarea, select, [role="textbox"], [role="searchbox"]';
    return [...event.composedPath(), document.activeElement].some(node =>
      node instanceof Element && (node.isContentEditable || node.closest(selector)));
  }
  function onKey(event) {
    if (current && event.key === 'Escape') {
      event.preventDefault(); event.stopImmediatePropagation(); exit(); return;
    }
    if (event.key.toLowerCase() !== 'f' || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.isComposing || isEditing(event)) return;
    // ネイティブの全画面状態は無理に横取りしない。
    if (document.fullscreenElement) return;
    const player = current?.player || choosePlayer();
    if (!player || (!current && (typeof player.showPopover !== 'function' || player.hasAttribute('popover')))) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (!event.repeat) toggle(player);
  }
  function onWheel(event) {
    if (!current) return;
    // body の overflow やタイムラインの CSS は変更せず、背面へのスクロール連鎖だけ防止。
    event.preventDefault();
  }
  function cancelRestore() { if (restoreFrame) { cancelAnimationFrame(restoreFrame); restoreFrame = 0; } }
  app.register({
    id: 'windowFullscreen',
    isOpen() { return Boolean(current); },
    enable() {
      window.addEventListener('click', onClick, true);
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('wheel', onWheel, { capture: true, passive: false });
      window.addEventListener('pointerdown', onPointerDown, true);
    },
    scan() {
      if (current && (!current.player.isConnected || !current.player.querySelector('video'))) exit(true);
      document.querySelectorAll('video').forEach(app.getPlayer);
    },
    countControls() {
      return [...document.querySelectorAll(controls)].filter(button => isNativeFullscreen(button) && app.getPlayer(button)?.querySelector('video')).length;
    },
    onNavigate() { lastPlayer = null; cancelRestore(); exit(false); },
    disable() {
      exit(true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('wheel', onWheel, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      lastPlayer = null;
    }
  });
})();
