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
  const visible = node => node.isConnected && node.getClientRects().length > 0 && !node.closest('[hidden],[aria-hidden="true"]') && getComputedStyle(node).visibility !== 'hidden';
  let enabled = false, timer = null, lastDiscovery = -Infinity, scanning = false, queued = false;
  let selected = 0, last = 'チャット一覧待機中';
  const sessions = new Map(), observers = new Map();
  // Opacity を使い、判定やレイアウトを維持したまま切替のちらつきを抑える。
  // 元のインライン値と優先度を個別に保存し、完了・失敗・無効化時に復元する。
  function mask(s, node) {
    if (!node || s.masked.has(node)) return;
    s.masked.set(node, [node.style.getPropertyValue('opacity'),node.style.getPropertyPriority('opacity')]);
    node.style.setProperty('opacity','0','important');
  }
  function restore(s) {
    for (const [node,[value,priority]] of s.masked || []) {
      if (node.style.getPropertyValue('opacity') === '0' && node.style.getPropertyPriority('opacity') === 'important') {
        if (value) node.style.setProperty('opacity',value,priority); else node.style.removeProperty('opacity');
      }
    }
    s.masked?.clear();
  }
  function done(s, message) { s.phase='done'; restore(s); last=message; }
  function queueScan() {
    if (!enabled || queued) return;
    queued=true;
    queueMicrotask(() => {queued=false; if (enabled) scan();});
  }
  function discoverNode(node) {
    if (node instanceof Element && node.shadowRoot) observe(node.shadowRoot);
    if (!node.querySelectorAll) return;
    for (const el of node.querySelectorAll('*')) if (el.shadowRoot) observe(el.shadowRoot);
  }
  function observe(root) {
    if (observers.has(root)) return;
    const observer = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) discoverNode(node);
      queueScan();
    });
    observers.set(root,observer);
    observer.observe(root,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['aria-expanded','aria-controls','aria-hidden','hidden','role','class','data-state']});
    discoverNode(root);
  }
  function discover() {
    // attachShadow() 自体は document の MutationObserver で通知されないため補助探索を残す。
    if (performance.now()-lastDiscovery < 500) return;
    lastDiscovery=performance.now();
    for (const root of observers.keys()) if (root === document || root.host.isConnected) discoverNode(root);
  }
  function findHeader(root) {
    for (const trigger of root.querySelectorAll(triggerSelector)) {
      if (!all.has(label(trigger)) && !direct.has(label(trigger))) continue;
      if (!visible(trigger)) continue;
      for (let p=trigger.parentElement, i=0;p && i<6 && !p.matches('body,html,main,article,[data-testid="primaryColumn"]');p=p.parentElement,i++) {
        const title = [...p.querySelectorAll('h1,h2,h3,[role="heading"],span,div')].find(n => n !== p && !n.contains(trigger) && titles.has(text(n)) && visible(n));
        if (title) return {trigger, header:p};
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
    s.phase = 'verify'; s.until = performance.now()+1000;
    candidates[0].click();
    last = '直接を選択・反映待ち';
    return true;
  }
  function scan() {
    if (!enabled || scanning) return;
    scanning=true;
    try {
      const now=performance.now();
      for (const [root,observer] of observers) if (root !== document && !root.host.isConnected) {
        observer.disconnect(); observers.delete(root);
        const s=sessions.get(root); if (s) restore(s); sessions.delete(root);
      }
      // 非表示タブでも期限切れ時は必ずマスクを解除する。
      for (const s of sessions.values()) if ((s.phase==='opening'||s.phase==='verify') && now>s.until) done(s,'切替タイムアウト・表示復元');
      if (document.hidden) return;
      discover();
      for (const root of observers.keys()) {
        if (root !== document && !root.host.isConnected) continue;
        const found=findHeader(root);
        if (!found) {
          const absent=sessions.get(root);
          if (absent) {restore(absent); absent.missingSince ??= now; if (now-absent.missingSince>1800) sessions.delete(root);}
          continue;
        }
        const {trigger}=found;
        let s=sessions.get(root);
        if (!s) {s={phase:'initial',seen:now,masked:new Map()};sessions.set(root,s);}
        s.seen=now;s.missingSince=null;
        if (s.phase==='done') continue;
        if (direct.has(label(trigger))) {
          if (s.phase==='verify'||s.phase==='opening') selected++;
          done(s,'直接が選択済み');continue;
        }
        if (s.phase==='initial') {
          if (trigger.getAttribute('aria-expanded')==='true') {done(s,'手動操作を優先');continue;}
          s.before=new Set([...options(root),...options(document)]);
          s.phase='opening';s.until=now+1000;
          mask(s,trigger);
          trigger.click();last='チャットフィルターを開く';
          // 同期生成されるメニューは同一タスクで選ぶ。
          if (s.phase==='opening') selectOption(root,s,trigger);
          queueScan();
        } else if (s.phase==='opening') {
          mask(s,trigger);selectOption(root,s,trigger);
        } else if (s.phase==='verify') mask(s,trigger);
      }
    } catch (error) {
      for (const s of sessions.values()) if (s.phase!=='done') done(s,'エラー・表示復元');
      console.warn('[Twitter Mod] DMフィルター',error);
    } finally {scanning=false;}
  }
  function manual(event) {
    if (!event.isTrusted) return;
    for (const node of event.composedPath()) {
      if (!(node instanceof Element)||!node.matches(triggerSelector+','+optionSelector)) continue;
      if (!all.has(label(node))&&!direct.has(label(node))) continue;
      const root=node.getRootNode(), found=findHeader(root);
      if (found?.trigger===node||found?.trigger.contains(node)) {
        const s=sessions.get(root);if(s) done(s,'手動操作を優先');
        else sessions.set(root,{phase:'done',seen:performance.now(),masked:new Map()});
        last='手動操作を優先';
      } else if (sessions.get(root)?.phase==='opening') done(sessions.get(root),'手動操作を優先');
      break;
    }
  }
  app.register({id:'dmDefaultFilter',enable(){
    enabled=true;lastDiscovery=-Infinity;
    window.addEventListener('pointerdown',manual,true);window.addEventListener('click',manual,true);
    document.addEventListener('visibilitychange',queueScan);
    observe(document);scan();timer=setInterval(scan,150);
  },scan,stats(){return {selected,last};},onNavigate(){lastDiscovery=-Infinity;queueScan();},disable(){
    enabled=false;clearInterval(timer);timer=null;
    for(const observer of observers.values()) observer.disconnect();observers.clear();
    for(const s of sessions.values()) restore(s);sessions.clear();
    document.removeEventListener('visibilitychange',queueScan);
    window.removeEventListener('pointerdown',manual,true);window.removeEventListener('click',manual,true);
  }});
})();
