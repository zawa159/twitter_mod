(() => {
  'use strict';
  const app = globalThis.TwitterMod;
  const triggerSelector = 'button,[role="button"],[role="combobox"]';
  const optionSelector = 'button,[role="button"],[role="option"],[role="menuitem"],[role="menuitemradio"],[role="radio"],[role="menuitemcheckbox"],li';
  const all = new Set(['すべて','All']);
  const direct = new Set(['直接','Direct']);
  const titles = new Set(['チャット','Chat','Chats']);
  const text = node => (node.textContent || '').replace(/\s+/g,' ').trim();
  const label = node => text(node) || (node.getAttribute('aria-label') || '').trim();
  const visible = node => node?.isConnected && node.getClientRects().length > 0 && !node.closest('[hidden],[aria-hidden="true"]') && getComputedStyle(node).visibility !== 'hidden';
  let scanning = false;
  let scopes = new Map();
  let selected = 0, last = 'チャット一覧待機中';
  const sessions = new Map();
  // Opacity を使い、判定やレイアウトを維持したまま切替のちらつきを抑える。
  // 元のインライン値と優先度を個別に保存し、完了・失敗・無効化時に復元する。
  function mask(s, node) {
    if (!node || s.masked.has(node)) return;
    s.masked.set(node, [node.style.getPropertyValue('opacity'),node.style.getPropertyPriority('opacity')]);
    node.style.setProperty('opacity','0','important');
  }
  function restore(s, detachedOnly = false) {
    for (const [node, [value, priority]] of s.masked) {
      if (detachedOnly && node.isConnected) continue;
      if (node.style.getPropertyValue('opacity') === '0' && node.style.getPropertyPriority('opacity') === 'important') {
        if (value) node.style.setProperty('opacity', value, priority);
        else node.style.removeProperty('opacity');
      }
      s.masked.delete(node);
    }
  }
  function cancel(s) {
    clearTimeout(s.timer);
    s.timer = null;
    s.before = null;
    restore(s);
  }
  function done(s, message) {
    s.phase = 'done';
    cancel(s);
    last = message;
  }
  function startPhase(s, phase) {
    clearTimeout(s.timer);
    s.phase = phase;
    s.timer = setTimeout(() => done(s, '切替タイムアウト・表示復元'), 1000);
  }
  function newSession(found) {
    // 完了後も手動設定を尊重するための識別子。切り離された見出しは保持しない。
    return { phase: 'initial', header: new WeakRef(found.header), trigger: new WeakRef(found.trigger), masked: new Map() };
  }
  function findHeader(bases) {
    for (const base of bases) {
      for (const trigger of base.querySelectorAll(triggerSelector)) {
        if (!all.has(label(trigger)) && !direct.has(label(trigger))) continue;
        if (!visible(trigger)) continue;
        for (let p = trigger.parentElement, i = 0; p && i < 6 && !p.matches('body,html,main,article,[data-testid="primaryColumn"]'); p = p.parentElement, i++) {
          const title = [...p.querySelectorAll('h1,h2,h3,[role="heading"],span,div')].find(n => n !== p && !n.contains(trigger) && titles.has(text(n)) && visible(n));
          if (title) return { trigger, header: p };
        }
      }
    }
    return null;
  }
  function options(root) {
    return [...root.querySelectorAll(optionSelector)].filter(n => direct.has(label(n)) && visible(n));
  }
  function selectOption(root, s, trigger) {
    const id = trigger.getAttribute('aria-controls');
    let container = id && root.getElementById?.(id);
    if (!container && id) container = document.getElementById(id);
    let candidates = container ? options(container) : options(root).filter(n => !s.before.has(n));
    if (!container && root !== document) candidates.push(...options(document).filter(n => !s.before.has(n)));
    candidates = [...new Set(candidates)].filter(n => n !== trigger && !trigger.contains(n));
    candidates = candidates.filter(n => !candidates.some(other => n !== other && n.contains(other)));
    if (candidates.length !== 1) return false;
    // 明確に今回開いたメニューのみ隠す。ページ全体やチャット本文には触れない。
    const menu = candidates[0].closest('[role="menu"],[role="listbox"]');
    if (menu && !menu.contains(trigger)) mask(s,menu);
    else if (container && !container.contains(trigger) && container instanceof HTMLElement && container.matches('[role="menu"],[role="listbox"],[data-state="open"]')) mask(s,container);
    s.before = null;
    startPhase(s, 'verify');
    candidates[0].click();
    last = '直接を選択・反映待ち';
    return true;
  }
  function scan() {
    if (scanning) return;
    scanning = true;
    try {
      const now = performance.now();
      for (const [root, s] of sessions) {
        restore(s, true);
        if ((root !== document && !root.host.isConnected) || !s.header.deref()?.isConnected) {
          cancel(s);
          sessions.delete(root);
        } else if (!scopes.has(root)) {
          if (s.phase !== 'done') done(s, 'チャット一覧が閉じたため切替を中止');
          s.missingSince ??= now;
        }
      }
      if (document.hidden) return;
      for (const [root, bases] of scopes) {
        let s = sessions.get(root);
        if (s?.phase === 'done' && !s.missingSince && visible(s.trigger.deref())) continue;
        const found = findHeader(bases);
        if (!found) {
          if (s) {
            if (s.phase !== 'done') done(s, 'チャット一覧が閉じたため切替を中止');
            s.missingSince ??= now;
          }
          continue;
        }
        const { trigger, header } = found;
        if (!s || s.header.deref() !== header || (s.missingSince && now - s.missingSince > 1800)) {
          if (s) cancel(s);
          s = newSession(found);
          sessions.set(root, s);
        }
        s.trigger = new WeakRef(trigger);
        s.missingSince = null;
        if (s.phase === 'done') continue;
        if (direct.has(label(trigger))) {
          if (s.phase === 'verify' || s.phase === 'opening') selected++;
          done(s, '直接が選択済み');
          continue;
        }
        if (s.phase === 'initial') {
          if (trigger.getAttribute('aria-expanded') === 'true') {
            done(s, '手動操作を優先');
            continue;
          }
          s.before = new WeakSet([...options(root), ...options(document)]);
          startPhase(s, 'opening');
          mask(s, trigger);
          last = 'チャットフィルターを開く';
          trigger.click();
          // 同期生成されるメニューは同一タスクで選ぶ。
          selectOption(root, s, trigger);
          if (direct.has(label(trigger))) {
            selected++;
            done(s, '直接が選択済み');
          }
        } else if (s.phase === 'opening') {
          mask(s, trigger);
          selectOption(root, s, trigger);
        } else if (s.phase === 'verify') mask(s, trigger);
      }
    } catch (error) {
      for (const s of sessions.values()) if (s.phase !== 'done') done(s, 'エラー・表示復元');
      console.warn('[Twitter Mod] DMフィルター', error);
    } finally {
      scanning = false;
    }
  }
  function manual(event) {
    if (!event.isTrusted) return;
    for (const node of event.composedPath()) {
      if (!(node instanceof Element)||!node.matches(triggerSelector+','+optionSelector)) continue;
      if (!all.has(label(node))&&!direct.has(label(node))) continue;
      const root = node.getRootNode();
      const bases = scopes.get(root);
      if (!bases) continue;
      const found = findHeader(bases);
      let s = sessions.get(root);
      if (found?.trigger === node || found?.trigger.contains(node)) {
        if (!s) {
          s = newSession(found);
          sessions.set(root, s);
        }
        done(s, '手動操作を優先');
      } else if (s?.phase === 'opening') done(s, '手動操作を優先');
      break;
    }
  }
  app.register({
    id: 'dmDefaultFilter',
    enable() {
      window.addEventListener('pointerdown', manual, true);
      window.addEventListener('click', manual, true);
    },
    onDmUpdate(changes, currentScopes) {
      scopes = currentScopes;
      scan();
    },
    stats() { return { selected, last }; },
    disable() {
      for (const s of sessions.values()) cancel(s);
      sessions.clear();
      scopes = new Map();
      window.removeEventListener('pointerdown', manual, true);
      window.removeEventListener('click', manual, true);
    }
  });
})();
