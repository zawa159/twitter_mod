(() => {
  'use strict';
  const app = globalThis.TwitterMod;
  const collapsedClass = 'twm-ad-collapsed';
  const adClass = 'twm-ad';
  const records = new Map();
  const articleSelector = app.selectors.tweet;
  const cellSelector = '[data-testid="cellInnerDiv"]';
  const excluded = '[data-testid="tweetText"], [data-testid="User-Name"], [data-testid="UserName"], [data-testid="quoteTweet"], [data-testid="UserAvatar-Container"], [contenteditable="true"], .twm-original-group, .twm-ad-toggle';
  const media = '[data-testid="tweetPhoto"], [data-testid="card.wrapper"], [data-testid="videoPlayer"], [data-testid="videoComponent"]';
  const indicator = '[data-testid="promotedIndicator"], [data-testid="adIndicator"], [data-testid="promotedLabel"]';
  const simple = /^(?:広告|プロモーション|スポンサー|Ad|Promoted|Sponsored)$/iu;
  const source = /^(?:.{1,120}(?:からの広告|による広告)|(?:Ad|Promoted|Sponsored)\s+(?:from|by)\s+.{1,120})$/iu;
  const domain = /^(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+[\p{L}\d-]+\s*(?:からの広告|による広告)$/iu;
  const normalize = value => (value || '').replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  function hasAdLabel(root, article) {
    const candidates = root.querySelectorAll(`${indicator}, [aria-label], span, div, a, p, [dir]`);
    for (const node of candidates) {
      if (node.closest(excluded)) continue;
      const owner = node.closest(articleSelector);
      if (owner && owner !== article) continue;
      if (node.matches(indicator)) return true;
      // 動画広告の提供元はカード内の div やリンクにも表示される。
      // カード内ではドメイン付きの明示的な広告ラベルだけを許可する。
      const inMedia = Boolean(node.closest(media));
      const linked = Boolean(node.closest('a'));
      const matches = value => inMedia ? domain.test(value) : source.test(value) || (!linked && simple.test(value));
      const aria = normalize(node.getAttribute('aria-label'));
      if (aria && matches(aria)) return true;
      // 投稿全体の連結テキストでは判定しない。小さいラベルと分割ラベルのみ。
      if (node.querySelector(`${excluded}, ${articleSelector}, video, img, button, [role="button"]`)) continue;
      if (node.childElementCount > 5) continue;
      const value = normalize(node.textContent);
      if (value.length <= 150 && matches(value)) return true;
    }
    return false;
  }
  function identity(article) {
    const link = [...article.querySelectorAll('a[href*="/status/"]')].find(node => node.closest(articleSelector) === article && !node.closest(excluded) && node.querySelector('time'));
    return link?.href || `${article.querySelector('[data-testid="User-Name"], [data-testid="UserName"]')?.textContent || ''}|${article.querySelector('[data-testid="tweetText"]')?.textContent || ''}`;
  }
  function render(root, record) {
    root.classList.add(adClass);
    root.classList.toggle(collapsedClass, !record.expanded);
    record.button.setAttribute('aria-expanded', String(record.expanded));
    const text = record.expanded ? '広告 ▲' : '広告 ▼';
    if (record.button.textContent !== text) record.button.textContent = text;
    record.button.title = record.expanded ? '広告を折りたたむ' : '広告を展開する';
    if (record.button.getAttribute('aria-label') !== record.button.title) record.button.setAttribute('aria-label', record.button.title);
    if (root.firstElementChild !== record.button) root.prepend(record.button);
  }
  function remove(root, record) {
    root.classList.remove(adClass, collapsedClass);
    record.button.remove();
    records.delete(root);
  }
  function scan() {
    if (app.features.find(feature => feature.id === 'windowFullscreen')?.isOpen()) return;
    const targets = new Map();
    for (const article of document.querySelectorAll(articleSelector)) {
      if (article.parentElement?.closest(articleSelector)) continue;
      const cell = article.closest(cellSelector);
      const root = cell && [...cell.querySelectorAll(articleSelector)].filter(node => !node.parentElement?.closest(articleSelector)).length === 1 ? cell : article;
      if (hasAdLabel(root, article)) targets.set(root, article);
    }
    for (const [root, record] of records) if (!targets.has(root)) remove(root, record);
    for (const [root, article] of targets) {
      const key = identity(article);
      let record = records.get(root);
      if (record && (record.article !== article || (key && record.key !== key))) { remove(root, record); record = null; }
      if (!record) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'twm-ad-toggle';
        record = { article, key, button, expanded: false };
        records.set(root, record);
        button.addEventListener('click', event => {
          event.preventDefault(); event.stopPropagation();
          record.expanded = !record.expanded;
          if (!record.expanded) {
            // 閉じた広告の動画が背後で再生を続けないよう停止する。
            root.querySelectorAll('video').forEach(video => { if (!video.paused) video.pause(); });
          }
          render(root, record);
        });
        root.querySelectorAll('video').forEach(video => { if (!video.paused) video.pause(); });
      }
      render(root, record);
    }
  }
  app.register({ id: 'hideAds', scan, disable() {
    for (const [root, record] of records) remove(root, record);
  } });
})();
