(() => {
  'use strict';
  const app = globalThis.TwitterMod;
  const groupClass = 'twm-original-group';
  function originalUrl(source) {
    try {
      const url = new URL(source);
      if (url.protocol !== 'https:' || url.hostname !== 'pbs.twimg.com' || !url.pathname.startsWith('/media/')) return null;
      // 旧形式 .jpg:large と現行形式 ?format=jpg&name=large の両方に対応。
      url.pathname = url.pathname.replace(/:(?:thumb|small|medium|large|orig|\d+x\d+)$/i, '');
      url.searchParams.set('name', 'orig');
      url.hash = '';
      return url.href;
    } catch { return null; }
  }
  function getImageUrl(image) { return originalUrl(image.currentSrc) || originalUrl(image.src); }
  function makeLink(url, text) {
    const link = document.createElement('a');
    link.className = 'twm-original-link';
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = text;
    link.title = '原寸画像を新しいタブで開く';
    // ツイート本文のクリックによる画面遷移を抑える。リンク既定動作は残す。
    link.addEventListener('click', event => event.stopPropagation());
    link.addEventListener('auxclick', event => event.stopPropagation());
    return link;
  }
  let openGroup = null;
  function closePanel(restoreFocus = false) {
    if (!openGroup) return;
    const group = openGroup;
    openGroup = null;
    const panel = group.querySelector('.twm-original-panel');
    const toggle = group.querySelector('.twm-original-toggle');
    if (panel) panel.hidden = true;
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'false');
      if (restoreFocus && toggle.isConnected) toggle.focus({ preventScroll: true });
    }
  }
  function onOutsideClick(event) {
    if (openGroup && !openGroup.contains(event.target)) closePanel();
  }
  function onKey(event) {
    if (openGroup && event.key === 'Escape') {
      closePanel(true);
      event.preventDefault();
      event.stopPropagation();
    }
  }
  function makeButton(text, className, title) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `twm-original-control ${className}`;
    button.textContent = text;
    button.title = title;
    button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); });
    return button;
  }
  function updateLinks(group, urls) {
    const key = JSON.stringify(urls);
    if (group.dataset.twmUrls === key) return;
    if (openGroup === group) closePanel();
    group.dataset.twmUrls = key;
    const controls = document.createElement('div');
    controls.className = 'twm-original-controls';
    if (urls.length === 1) {
      const link = makeLink(urls[0], 'Original');
      link.classList.add('twm-original-open');
      controls.append(link);
      group.replaceChildren(controls);
      return;
    }
    const all = makeButton(`Original (${urls.length})`, 'twm-original-open', 'すべての原寸画像を新しいタブで開く');
    const toggle = makeButton('▾', 'twm-original-toggle', '個別の画像を選択');
    toggle.setAttribute('aria-label', '個別の画像を選択');
    toggle.setAttribute('aria-expanded', 'false');
    const panel = document.createElement('div');
    panel.className = 'twm-original-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', '原寸画像の個別操作');
    urls.forEach((url, i) => {
      const link = makeLink(url, `画像 ${i + 1}`);
      link.addEventListener('click', () => closePanel());
      panel.append(link);
    });
    all.addEventListener('click', async () => {
      if (all.disabled) return;
      closePanel();
      all.disabled = true;
      try {
        const result = await chrome.runtime.sendMessage({ type: 'twm-open-originals', urls });
        if (!result?.ok) throw new Error(result?.error || 'タブを開けませんでした');
        all.title = 'すべての原寸画像を新しいタブで開く';
      } catch (error) {
        console.warn('[Twitter Mod] 原寸画像の一括表示失敗', error);
        // 再操作できるように個別パネルを表示する。
        closePanel();
        if (group.isConnected) {
          openGroup = group;
          panel.hidden = false;
          toggle.setAttribute('aria-expanded', 'true');
          all.title = '一括表示に失敗しました。個別リンクから開けます。';
        }
      } finally { all.disabled = false; }
    });
    toggle.addEventListener('click', () => {
      if (openGroup === group) { closePanel(); return; }
      closePanel();
      openGroup = group;
      panel.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
    });
    controls.append(all, toggle);
    group.replaceChildren(controls, panel);
  }
  const groups = new Map();
  const action = '[data-testid="reply"], [data-testid="retweet"], [data-testid="unretweet"], [data-testid="like"], [data-testid="unlike"], [data-testid="bookmark"], [data-testid="removeBookmark"], [data-testid="share"], [data-testid="analyticsButton"]';
  const compose = '[data-testid="tweetTextarea_0"], [data-testid="tweetButtonInline"], [contenteditable="true"][role="textbox"], [contenteditable="true"][data-testid^="tweetTextarea"]';
  const bodyContent = '[data-testid="tweetText"], [data-testid="tweetPhoto"], [data-testid="quoteTweet"], [data-testid="User-Name"]';
  const normalized = value => (value || '').replace(/[\u200b-\u200f\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const sortText = /^(?:関連性が高い(?:順)?|関連性順|最新(?:順|の返信)?|いいねが多い(?:順)?|Most relevant|Relevant|Most recent|Latest|Most liked)(?:\s*(?:引用を表示|View quotes))?$/iu;
  const quoteText = /^(?:引用を表示|View quotes)$/iu;
  const actionLabel = /^(?:(?:[\d,.]+|[\d,.]+万)\s*)?(?:返信|リポスト|リツイート|いいね|ブックマーク|共有|Reply|Repost|Retweet|Like|Unlike|Bookmark|Share)(?:$|[\s、,。:：を]|する|しました|済み|の取り消し)/iu;
  function follows(before, after) {
    return Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING);
  }
  function findDetailTweet(tweets, primary) {
    const match = location.pathname.match(/\/status\/(\d+)\/?$/);
    if (!match) return null;
    const candidates = tweets.filter(tweet => primary.contains(tweet) && !tweet.parentElement?.closest(app.selectors.tweet));
    for (const tweet of candidates) {
      for (const link of tweet.querySelectorAll('a[href]')) {
        if (link.closest(app.selectors.tweet) !== tweet || link.closest('[data-testid="quoteTweet"], [data-testid="tweetText"]')) continue;
        if (!link.querySelector('time, img, video') && !/\/(?:photo|video)\/\d+|\/analytics(?:$|\?)/.test(link.href)) continue;
        try { if (new URL(link.href).pathname.match(/\/status\/(\d+)(?:\/|$)/)?.[1] === match[1]) return tweet; } catch {}
      }
    }
    // 時刻リンクのない詳細投稿は返信フォームを含む、またはその直前の投稿を優先。
    const reply = primary.querySelector(compose);
    if (reply) return candidates.filter(tweet => tweet.contains(reply) || follows(tweet, reply)).at(-1) || candidates[0] || null;
    return candidates[0] || null;
  }
  function findActionRow(tweet, scope = tweet, boundary = null) {
    const ownAction = node => {
      const owner = node.closest(app.selectors.tweet);
      return (owner === tweet || (!owner && scope !== tweet && follows(tweet, node))) &&
        (!boundary || (node !== boundary && follows(node, boundary))) &&
        !node.closest(`${bodyContent}, ${compose}, .${groupClass}`);
    };
    const buttons = [...scope.querySelectorAll(`${action}, button[aria-label], [role="button"][aria-label], a[aria-label]`)].filter(node =>
      ownAction(node) && (node.matches(action) || actionLabel.test(normalized(node.getAttribute('aria-label')))));
    // 内側の同じ操作を重複カウントしない。
    const controls = buttons.filter(node => !buttons.some(other => other !== node && other.contains(node)));
    const valid = node => node && node !== scope && node !== tweet && ownAction(node) &&
      !node.matches('button, a, [role="button"]') && !node.querySelector(`${bodyContent}, ${compose}, ${app.selectors.tweet}, img, video`);
    for (const button of controls) {
      for (let node = button.parentElement; node && node !== scope && node !== tweet; node = node.parentElement) {
        if (!valid(node)) break;
        if (controls.filter(control => node.contains(control)).length >= 2) {
          // 行の中に入れず、行全体の直後へ。水平フレックスの祖先だけを必要に応じて上がる。
          while (valid(node.parentElement) && /^(?:row|row-reverse)$/.test(getComputedStyle(node.parentElement).flexDirection) &&
            ['flex','inline-flex'].includes(getComputedStyle(node.parentElement).display) && !node.parentElement.matches('[role="group"]')) node = node.parentElement;
          return node;
        }
      }
    }
    // 単一のテストIDしかない旧タイムライン向け。詳細では返信欄を含む行を避ける。
    return [...scope.querySelectorAll('[role="group"]')].find(node => valid(node) && controls.some(button => node.contains(button))) || null;
  }
  function findDetailSort(primary, tweet, reply) {
    const nodes = [...primary.querySelectorAll('span, div, button, [role="button"], a')];
    const allowed = node => !node.closest(`${bodyContent}, ${compose}, .${groupClass}`) &&
      (!node.closest(app.selectors.tweet) || node.closest(app.selectors.tweet) === tweet) &&
      (tweet.contains(node) || follows(tweet, node)) && (!reply || follows(node, reply));
    const label = nodes.find(node => allowed(node) && node.childElementCount <= 4 &&
      !node.querySelector(`${bodyContent}, ${compose}, ${action}, ${app.selectors.tweet}`) && sortText.test(normalized(node.textContent)));
    if (!label) return null;
    let row = label.closest('button, [role="button"], a') || label;
    for (let i = 0; i < 6; i++) {
      const parent = row.parentElement;
      if (!parent || parent === primary || parent === tweet || parent.matches(app.selectors.tweet) ||
          parent.querySelector(`${bodyContent}, ${compose}, ${action}, ${app.selectors.tweet}, img, video`)) break;
      const value = normalized(parent.textContent);
      if (!sortText.test(value) && ![...parent.querySelectorAll('a, button, [role="button"], span')].some(n => quoteText.test(normalized(n.textContent)))) break;
      if (value.length > 100 || parent.querySelectorAll('button, a, [role="button"]').length > 4) break;
      row = parent;
    }
    return row;
  }
  function before(anchor, group) { if (anchor.previousElementSibling !== group) anchor.before(group); }
  function after(anchor, group) { if (anchor.nextElementSibling !== group) anchor.after(group); }
  function placeGroup(tweet, group, detail, primary) {
    group.classList.toggle('twm-original-detail', detail);
    if (detail) {
      const reply = [...primary.querySelectorAll(compose)].find(node => tweet.contains(node) || follows(tweet, node));
      const actionRow = findActionRow(tweet, tweet, reply) || findActionRow(tweet, primary, reply);
      // 並べ替え行の有無にかかわらず、操作行の直後を最優先にする。
      if (actionRow) { after(actionRow, group); group.dataset.twmPlacement = 'actions'; return; }
      const sort = findDetailSort(primary, tweet, reply);
      if (sort) { before(sort, group); group.dataset.twmPlacement = 'sort'; return; }
      if (reply) {
        let anchor = reply;
        while (anchor.parentElement && anchor.parentElement !== primary && anchor.parentElement !== tweet &&
          !anchor.parentElement.querySelector(`${bodyContent}, ${action}, ${app.selectors.tweet}, video`) &&
          !anchor.parentElement.matches(app.selectors.tweet)) anchor = anchor.parentElement;
        // 返信アバターを含むフォームも境界とする。投稿画像を含む祖先には上がらない。
        if (!anchor.querySelector('[data-testid="tweetPhoto"], img[src*="pbs.twimg.com/media/"]')) {
          before(anchor, group); group.dataset.twmPlacement = 'compose'; return;
        }
      }
      // 最終手段は投稿画像のすぐ後。詳細画面で返信欄の下へ append しない。
      const image = [...tweet.querySelectorAll('img')].filter(node => node.closest(app.selectors.tweet) === tweet && getImageUrl(node)).at(-1);
      const photo = image?.closest('[data-testid="tweetPhoto"], a[href*="/photo/"]') || image;
      if (photo) { after(photo, group); group.dataset.twmPlacement = 'photo'; return; }
      group.remove(); return;
    }
    delete group.dataset.twmPlacement;
    const actionRow = findActionRow(tweet);
    if (actionRow) { before(actionRow, group); return; }
    if (!tweet.contains(group)) tweet.append(group);
  }
  function scanTweets() {
    const tweets = [...document.querySelectorAll(app.selectors.tweet)];
    const primary = document.querySelector('[data-testid="primaryColumn"]') || document.querySelector('main') || document.body;
    const detailTweet = findDetailTweet(tweets, primary);
    const live = new Set(tweets);
    for (const [tweet, group] of groups) if (!live.has(tweet)) { group.remove(); groups.delete(tweet); }
    for (const tweet of tweets) {
      const urls = [...new Set([...tweet.querySelectorAll('img')].filter(image => image.closest(app.selectors.tweet) === tweet).map(getImageUrl).filter(Boolean))];
      let group = groups.get(tweet);
      if (!urls.length) { group?.remove(); groups.delete(tweet); continue; }
      if (!group) {
        group = document.createElement('div');
        group.className = groupClass;
        groups.set(tweet, group);
      }
      placeGroup(tweet, group, tweet === detailTweet, primary);
      updateLinks(group, urls);
    }
  }
  function scanLooseImages() {
    // 画像拡大画面では投稿外の画像にボタンを追加しない。
    if (/\/status\/\d+\/photo\/\d+\/?$/.test(location.pathname)) {
      document.querySelectorAll('.twm-original-loose').forEach(group => group.remove());
      return;
    }
    // ツイートの外側（メディア一覧・DOM構造変更など）の画像も拾う。
    const hosts = new Map();
    for (const image of document.images) {
      if (image.closest(app.selectors.tweet) || image.closest('[role="dialog"], [aria-modal="true"]')) continue;
      const url = getImageUrl(image);
      if (!url) continue;
      const host = image.closest('[data-testid="tweetPhoto"], a[href*="/photo/"], [role="link"]') || image.parentElement;
      if (!host?.parentElement) continue;
      if (!hosts.has(host)) hosts.set(host, []);
      if (!hosts.get(host).includes(url)) hosts.get(host).push(url);
    }
    for (const group of document.querySelectorAll('.twm-original-loose')) {
      if (!hosts.has(group.previousElementSibling)) group.remove();
    }
    for (const [host, urls] of hosts) {
      let group = host.nextElementSibling;
      if (!group?.classList.contains('twm-original-loose')) {
        group = document.createElement('div'); group.className = `${groupClass} twm-original-loose`;
        host.after(group);
      }
      updateLinks(group, urls);
    }
  }
  app.register({
    id: 'originalImage',
    enable() {
      document.addEventListener('click', onOutsideClick, true);
      document.addEventListener('keydown', onKey, true);
    },
    scan() {
      scanTweets(); scanLooseImages();
      if (openGroup && !openGroup.isConnected) closePanel();
    },
    onNavigate() { closePanel(); },
    disable() {
      closePanel();
      groups.clear();
      document.removeEventListener('click', onOutsideClick, true);
      document.removeEventListener('keydown', onKey, true);
      document.querySelectorAll(`.${groupClass}`).forEach(node => node.remove());
    }
  });
})();
