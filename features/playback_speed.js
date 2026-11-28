(() => {
  'use strict';
  const app = globalThis.TwitterMod;
  const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
  const presets = [1, 1.5, 2];
  const controls = 'button, [role="button"]';
  const groups = new Map();
  let lastVideo = null;
  let feedback = null;
  let feedbackTimer = 0;
  const near = (a, b) => Math.abs(a - b) < 0.001;
  const label = rate => `${Number(rate.toFixed(2))}x`;
  function description(node) {
    return ['data-testid', 'aria-label', 'title', 'data-tooltip'].map(key => node.getAttribute(key) || '').join(' ');
  }
  function isPlay(node) {
    return /(?:^|\s)(?:playButton|pauseButton|videoPlayButton|videoPauseButton|videoReplayButton|play(?: video)?|pause(?: video)?|replay(?: video)?|動画を再生|動画を一時停止|再生|一時停止|再度再生)(?:\s|$)/i.test(description(node));
  }
  function isOtherControl(node) {
    return /fullscreen|full[\s-]?screen|全画面|フルスクリーン|picture[\s-]?in[\s-]?picture|\bpip\b|設定|settings|gear|volume|音量|mute|ミュート/i.test(description(node));
  }
  function isGif(video, player) {
    return Boolean(video.closest('[data-testid="gifPlayer"], [data-testid="animatedGif"]')) ||
      [...player.querySelectorAll('[data-testid="gifLabel"], [data-testid="animatedGifLabel"], [aria-label="GIF"], [data-testid="videoLabel"]')].some(node => /gif/i.test(`${description(node)} ${node.textContent}`));
  }
  // 中央の再生ボタンやメニューではなく、他の標準操作が並ぶ横方向の行のみ採用する。
  function findAnchor(player, video) {
    const candidates = [...player.querySelectorAll(controls)].filter(node => !node.closest('.twm-speed-group'));
    const other = candidates.filter(isOtherControl);
    const vr = video.getBoundingClientRect();
    let best = null;
    for (const play of candidates.filter(isPlay)) {
      const pr = play.getBoundingClientRect();
      // まだ表示されていないコントロールは次の共通走査で再確認する。
      if (!pr.width || !pr.height || pr.top + pr.height / 2 < vr.top + vr.height * 0.55) continue;
      for (let branch = play, row = play.parentElement; row && row !== player; branch = row, row = row.parentElement) {
        const style = getComputedStyle(row);
        if (!['flex', 'inline-flex', 'grid', 'inline-grid'].includes(style.display) || style.flexDirection.startsWith('column')) continue;
        const rr = row.getBoundingClientRect();
        if (!rr.width || !rr.height || rr.height > Math.max(80, pr.height * 2.5)) continue;
        const peers = other.filter(node => row.contains(node) && !branch.contains(node)).filter(node => {
          const r = node.getBoundingClientRect();
          return r.width && r.height && Math.abs((r.top + r.bottom - pr.top - pr.bottom) / 2) <= Math.max(18, pr.height) && r.left >= pr.right - 4;
        });
        // 再生ボタンと時刻が左側のサブグループになっている場合も考慮する。
        const timePeer = [...row.children].some(node => node !== branch && !node.matches('.twm-speed-group') && /\d{1,2}:\d{2}\s*(?:\/\s*\d{1,2}:\d{2})?/.test(node.textContent.trim()) && node.textContent.length < 40);
        const siblingControl = other.some(node => {
          const r = node.getBoundingClientRect();
          return r.width && r.height && Math.abs((r.top + r.bottom - pr.top - pr.bottom) / 2) <= Math.max(18, pr.height) && r.left >= pr.right - 4;
        });
        if (!peers.length && !(timePeer && siblingControl)) continue;
        const score = (timePeer ? 10 : 0) + Math.min(peers.length, 4) + pr.top / Math.max(innerHeight, 1) * 0.1;
        if (!best || score > best.score) best = { row, branch, play, score };
        break;
      }
    }
    return best;
  }
  function update(state) {
    const rate = state.video.playbackRate;
    for (const button of state.group.querySelectorAll('[data-rate]')) {
      const selected = near(rate, Number(button.dataset.rate));
      if (button.getAttribute('aria-pressed') !== String(selected)) button.setAttribute('aria-pressed', String(selected));
    }
    const text = label(rate);
    if (state.select.options[0].textContent !== text) state.select.options[0].textContent = text;
    state.select.value = '';
  }
  function clearFeedback() {
    clearTimeout(feedbackTimer);
    if (!feedback) return;
    feedback.node.remove();
    if (feedback.addedPosition) feedback.player.classList.remove('twm-speed-position');
    feedback = null;
  }
  function showFeedback(video) {
    clearFeedback();
    const player = app.getPlayer(video);
    if (!player) return;
    const node = document.createElement('div');
    node.className = 'twm-speed-feedback';
    node.textContent = label(video.playbackRate);
    node.setAttribute('aria-hidden', 'true');
    const addedPosition = getComputedStyle(player).position === 'static';
    if (addedPosition) player.classList.add('twm-speed-position');
    player.append(node);
    feedback = { player, node, addedPosition };
    feedbackTimer = setTimeout(clearFeedback, 800);
  }
  function setRate(video, rate, keyboard = false) {
    if (!video.isConnected || !speeds.includes(rate)) return;
    try { video.playbackRate = rate; }
    catch (error) { console.warn('[Twitter Mod] 再生速度変更失敗', error); return; }
    lastVideo = video;
    const state = groups.get(video);
    if (state) update(state);
    if (keyboard) showFeedback(video);
  }
  function createGroup(video) {
    const group = document.createElement('div');
    group.className = 'twm-speed-group';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', '再生速度');
    const buttons = document.createElement('div');
    buttons.className = 'twm-speed-presets';
    for (const rate of presets) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.rate = rate;
      button.textContent = label(rate);
      button.title = `再生速度 ${label(rate)}`;
      button.addEventListener('click', event => { event.preventDefault(); setRate(video, rate); });
      buttons.append(button);
    }
    // 横幅不足時、標準ボタンを押し出さないためのコンパクトな代替操作。
    const select = document.createElement('select');
    select.className = 'twm-speed-select';
    select.setAttribute('aria-label', '再生速度を選択');
    const current = new Option(label(video.playbackRate), '', true, true);
    current.disabled = true;
    select.append(current, ...speeds.map(rate => new Option(label(rate), String(rate))));
    select.addEventListener('change', () => { if (select.value) setRate(video, Number(select.value)); });
    group.append(buttons, select);
    for (const name of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'keydown', 'keyup', 'change']) {
      group.addEventListener(name, event => event.stopPropagation());
    }
    const state = { video, group, select, compact: false, compactWidth: 0 };
    update(state);
    return state;
  }
  function remove(video) {
    const state = groups.get(video);
    if (!state) return;
    state.group.remove();
    groups.delete(video);
  }
  function scan() {
    const seen = new Set();
    for (const video of document.querySelectorAll('video')) {
      const player = app.getPlayer(video);
      if (!player || isGif(video, player) || player.closest('.twm-ad-collapsed')) continue;
      seen.add(video);
      let state = groups.get(video);
      const anchor = findAnchor(player, video);
      if (!anchor) {
        // コントロールが一時非表示になっているだけなら既存の位置を維持する。
        if (state && (!state.group.isConnected || !player.contains(state.group))) remove(video);
        continue;
      }
      if (!state) { state = createGroup(video); groups.set(video, state); }
      if (anchor.branch.nextElementSibling !== state.group) anchor.branch.after(state.group);
      // 幅の狭い縦動画では1個の選択欄に切り替える。通常は3ボタン。
      const width = player.getBoundingClientRect().width;
      const overflow = anchor.row.scrollWidth > anchor.row.clientWidth + 2;
      const compact = width < 420 || (!state.compact && overflow) || (state.compact && width < state.compactWidth + 30);
      if (compact !== state.compact) {
        state.compact = compact;
        state.compactWidth = compact ? width : 0;
        state.group.classList.toggle('twm-speed-compact', compact);
      }
      update(state);
    }
    for (const video of groups.keys()) if (!seen.has(video)) remove(video);
  }
  function visibleCandidates() {
    const out = [];
    for (const video of document.querySelectorAll('video')) {
      const player = app.getPlayer(video);
      if (!player || player.closest('.twm-ad-collapsed, [hidden], [aria-hidden="true"]') || isGif(video, player)) continue;
      if (getComputedStyle(video).visibility !== 'visible') continue;
      const r = video.getBoundingClientRect();
      const area = Math.max(0, Math.min(innerWidth, r.right) - Math.max(0, r.left)) * Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top));
      if (area) out.push({ video, player, area });
    }
    return out;
  }
  function chooseVideo() {
    const focused = document.activeElement;
    const priority = ({video, player}) => player.classList.contains('twm-window-fullscreen') || document.fullscreenElement?.contains(video) ? 5 : player.matches(':hover') ? 4 : player.contains(focused) ? 3 : video === lastVideo ? 2 : !video.paused && !video.ended ? 1 : 0;
    return visibleCandidates().sort((a, b) => priority(b) - priority(a) || b.area - a.area)[0]?.video;
  }
  function onKey(event) {
    if (!event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.keyCode === 229) return;
    const increase = event.code === 'Period' || event.key === '>';
    const decrease = event.code === 'Comma' || event.key === '<';
    if (!increase && !decrease) return;
    if ([...event.composedPath(), document.activeElement].some(node => node instanceof Element && (node.isContentEditable || node.closest('input, textarea, select, [role="textbox"], [role="searchbox"]')))) return;
    const video = chooseVideo();
    if (!video) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const rate = video.playbackRate;
    const next = increase ? speeds.find(value => value > rate + 0.001) : [...speeds].reverse().find(value => value < rate - 0.001);
    if (next !== undefined) setRate(video, next, true);
    else showFeedback(video);
  }
  function onPointer(event) {
    const video = app.getPlayer(event.target)?.querySelector('video');
    if (video) lastVideo = video;
  }
  function onRate(event) {
    const state = groups.get(event.target);
    if (state) update(state);
  }
  function onResize() { scan(); }
  const listeners = [['keydown', onKey], ['pointerdown', onPointer], ['ratechange', onRate], ['resize', onResize]];
  app.register({
    id: 'playbackSpeed',
    enable() { for (const [name, callback] of listeners) window.addEventListener(name, callback, true); },
    scan,
    onNavigate() { lastVideo = null; clearFeedback(); },
    disable() {
      for (const [name, callback] of listeners) window.removeEventListener(name, callback, true);
      for (const video of groups.keys()) remove(video);
      clearFeedback(); lastVideo = null;
    }
  });
})();
