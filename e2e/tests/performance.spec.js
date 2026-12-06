const { expect, test } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const source = path.resolve(process.env.TWM_TEST_SOURCE || path.join(__dirname, '../..'));
const manifest = JSON.parse(readFileSync(path.join(source, 'manifest.json'), 'utf8'));
const scripts = manifest.content_scripts[0].js.map(file => readFileSync(path.join(source, file), 'utf8'));
const origin = 'https://x.com';

async function install(context) {
  await context.route(/^https?:\/\//, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><main></main>' }));
  await context.addInitScript(() => {
    const metrics = window.metrics = { filters: 0, trees: 0, videos: 0, observers: 0, shadowObservers: 0, intervals: 0, writes: 0, notifications: 0 };
    const filter = 'button,[role="button"],[role="combobox"]';
    for (const Type of [Document, DocumentFragment, Element]) {
      const query = Type.prototype.querySelectorAll;
      Type.prototype.querySelectorAll = function (selector) {
        if (selector === filter) metrics.filters++;
        if (selector === '*') metrics.trees++;
        if (selector === 'video' && this === document) metrics.videos++;
        return query.call(this, selector);
      };
    }
    const Observer = window.MutationObserver;
    window.MutationObserver = class extends Observer {
      observe(...args) {
        if (!this.active) metrics.observers++;
        this.active = true;
        if (args[0] instanceof ShadowRoot && !this.observingShadow) {
          this.observingShadow = true;
          metrics.shadowObservers++;
        }
        return super.observe(...args);
      }
      disconnect() {
        if (this.active) metrics.observers--;
        this.active = false;
        if (this.observingShadow) metrics.shadowObservers--;
        this.observingShadow = false;
        return super.disconnect();
      }
    };
    const activeIntervals = new Set();
    const set = window.setInterval;
    const clear = window.clearInterval;
    window.setInterval = (...args) => {
      const id = set(...args);
      activeIntervals.add(id);
      metrics.intervals = activeIntervals.size;
      return id;
    };
    window.clearInterval = id => {
      activeIntervals.delete(id);
      metrics.intervals = activeIntervals.size;
      clear(id);
    };
    const listeners = [];
    const storage = new BroadcastChannel('twitter-mod-test-storage');
    const storageKey = 'twitter-mod-test-storage';
    const read = () => JSON.parse(localStorage.getItem(storageKey) || '{}');
    const notify = changes => {
      if ('videoVolume' in changes) metrics.notifications++;
      for (const listener of listeners) listener(changes, 'local');
    };
    storage.onmessage = ({ data }) => notify(data);
    globalThis.chrome = {
      runtime: {
        id: 'twitter-mod-test', getManifest: () => ({ version: 'test' }),
        onMessage: { addListener(listener) { window.getStatus = () => { let result; listener({ type: 'twm-status' }, { id: 'twitter-mod-test' }, value => { result = value; }); return result; }; } },
        async sendMessage() { return { ok: true }; }
      },
      storage: {
        onChanged: { addListener: listener => listeners.push(listener) },
        local: {
          async get(defaults) { return { ...defaults, ...read() }; },
          async set(patch) {
            const previous = read();
            const changes = {};
            if ('videoVolume' in patch) metrics.writes++;
            for (const [key, newValue] of Object.entries(patch)) {
              if (previous[key] !== newValue) changes[key] = { oldValue: previous[key], newValue };
            }
            if (!Object.keys(changes).length) return;
            localStorage.setItem(storageKey, JSON.stringify({ ...previous, ...patch }));
            storage.postMessage(changes);
            setTimeout(() => notify(changes), 0);
          }
        }
      }
    };
  });
}

async function pageWithApp(context, pathname, setup) {
  const page = await context.newPage();
  await page.goto(origin + pathname);
  if (setup) await page.evaluate(setup);
  for (const content of scripts) await page.addScriptTag({ content });
  await expect.poll(() => page.evaluate(() => getStatus().initialized)).toBe(true);
  return page;
}

function performanceLog(label, data) {
  console.log('PERF ' + label + ' ' + JSON.stringify(data));
}

test.beforeEach(async ({ context }) => {
  await install(context);
  const errors = [];
  const watch = page => {
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (['error', 'warning'].includes(message.type()) && message.text().includes('[Twitter Mod]')) errors.push(message.text());
    });
  };
  context.pages().forEach(watch);
  context.on('page', watch);
  context.testErrors = errors;
});

test.afterEach(async ({ context }) => {
  expect(context.testErrors).toEqual([]);
});

test('PERF-TWM-01 完了後も有効なまま切り離した選択肢を回収する', async ({ context }) => {
  const page = await pageWithApp(context, '/messages', () => {
    document.body.innerHTML = '<section><h1>チャット</h1><button id="filter">すべて</button></section><hr>';
    const old = document.createElement('section');
    old.innerHTML = '<button>直接</button>' + '<i></i>'.repeat(500);
    document.body.append(old);
    window.oldOption = new WeakRef(old.firstChild);
    document.querySelector('#filter').addEventListener('click', () => {
      const menu = document.createElement('div');
      menu.setAttribute('role', 'menu');
      menu.innerHTML = '<button role="menuitem">直接</button>';
      menu.firstChild.onclick = () => {
        document.querySelector('#filter').textContent = '直接';
        menu.remove();
        document.body.lastElementChild.remove();
      };
      document.querySelector('hr').before(menu);
    });
  });
  await expect(page.locator('#filter')).toHaveText('直接');
  const cdp = await context.newCDPSession(page);
  await cdp.send('HeapProfiler.collectGarbage');
  const { nodes } = await cdp.send('Memory.getDOMCounters');
  const { usedSize } = await cdp.send('Runtime.getHeapUsage');
  const alive = await page.evaluate(() => Boolean(oldOption.deref()));
  performanceLog('detachment', { nodes, heapBytes: usedSize, oldOptionAlive: alive });
  expect(alive).toBe(false);
  expect(await page.evaluate(() => getStatus().active)).toContain('dmDefaultFilter');
});

test('PERF-TWM-02 タイムラインと投稿詳細の静止4タブでDMの周期探索を実行しない', async ({ context }) => {
  const pages = await Promise.all(['/home', '/fixture/status/1', '/home', '/fixture/status/2'].map(url =>
    pageWithApp(context, url, () => {
      document.querySelector('main').innerHTML = '<article><div><span>通常投稿</span><button>すべて</button></div></article>'.repeat(250);
    })
  ));
  const sessions = await Promise.all(pages.map(page => context.newCDPSession(page)));
  await Promise.all(sessions.map(session => session.send('Performance.enable')));
  const cpu = session => session.send('Performance.getMetrics').then(({ metrics }) => metrics.find(metric => metric.name === 'TaskDuration').value);
  const before = await Promise.all(pages.map(async (page, index) => ({ ...await page.evaluate(() => metrics), cpu: await cpu(sessions[index]) })));
  await new Promise(resolve => setTimeout(resolve, 4000));
  const after = await Promise.all(pages.map(async (page, index) => ({ ...await page.evaluate(() => metrics), cpu: await cpu(sessions[index]) })));
  const count = key => after.reduce((sum, metric, index) => sum + metric[key] - before[index][key], 0);
  const result = { filters: count('filters'), trees: count('trees'), intervals: after.reduce((sum, metric) => sum + metric.intervals, 0),
    observerInstances: after.reduce((sum, metric) => sum + metric.observers, 0),
    firstPageTaskMs: Math.round((after[0].cpu - before[0].cpu) * 1000) };
  performanceLog('idle', result);
  expect(result.filters).toBe(0);
  expect(result.trees).toBe(0);
});

test('PERF-TWM-01 失敗・手動中断・チャット差し替え・設定変更でマスクと参照を解放する', async ({ context }) => {
  const page = await pageWithApp(context, '/messages', () => {
    window.openList = mode => {
      document.querySelector('#list')?.remove();
      const list = document.createElement('section');
      list.id = 'list';
      list.innerHTML = '<h1>チャット</h1><button id="picker" style="opacity:.8" aria-expanded="false">すべて</button>' +
        '<div role="menu" hidden><button role="menuitem">直接</button></div>';
      const picker = list.querySelector('#picker');
      const menu = list.querySelector('[role=menu]');
      picker.addEventListener('click', () => {
        if (mode === 'fail') return;
        if (mode === 'manual' && picker.dataset.requested !== 'true') {
          picker.dataset.requested = 'true';
          return;
        }
        menu.hidden = !menu.hidden;
        picker.setAttribute('aria-expanded', String(!menu.hidden));
      });
      menu.firstChild.addEventListener('click', () => {
        picker.textContent = '直接';
        picker.setAttribute('aria-expanded', 'false');
        menu.hidden = true;
      });
      document.querySelector('main').append(list);
    };
    window.openList('fail');
  });
  const picker = page.locator('#picker');
  await expect(picker).toHaveCSS('opacity', '0');
  await page.evaluate(() => {
    window.oldFailedList = new WeakRef(document.querySelector('#list'));
  });
  await expect.poll(() => page.evaluate(() => getStatus().dmDefaultFilter.last)).toContain('タイムアウト');
  await expect(picker).toHaveCSS('opacity', '0.8');

  await page.evaluate(() => openList('manual'));
  await expect(picker).toHaveCSS('opacity', '0');
  await picker.click();
  await expect(picker).toHaveCSS('opacity', '0.8');
  await expect(picker).toHaveText('すべて');
  await expect.poll(() => page.evaluate(() => getStatus().dmDefaultFilter.last)).toBe('手動操作を優先');
  await page.getByRole('menuitem', { name: '直接' }).click();
  await expect(picker).toHaveText('直接');

  const cdp = await context.newCDPSession(page);
  await cdp.send('HeapProfiler.collectGarbage');
  expect(await page.evaluate(() => Boolean(oldFailedList.deref()))).toBe(false);
  for (let i = 0; i < 3; i++) {
    await page.evaluate(index => {
      history.pushState({}, '', '/messages/' + index);
      openList('success');
    }, i);
    await expect(picker).toHaveText('直接');
    await expect(picker).toHaveCSS('opacity', '0.8');
    await page.evaluate(() => document.querySelector('#list').remove());
    await expect(picker).toHaveCount(0);
  }

  await page.evaluate(() => openList('fail'));
  await expect(picker).toHaveCSS('opacity', '0');
  await page.evaluate(() => chrome.storage.local.set({ dmDefaultFilter: false }));
  await expect(picker).toHaveCSS('opacity', '0.8');
  await page.evaluate(() => openList('success'));
  await expect(picker).toHaveText('すべて');
  await page.evaluate(() => chrome.storage.local.set({ dmDefaultFilter: true }));
  await expect(picker).toHaveText('直接');
});

test('PERF-TWM-02 ホームのDMと中央チャットで遅延した入れ子のShadow DOMを検出し閉じると監視を解除する', async ({ context }) => {
  const home = await pageWithApp(context, '/home');
  const central = await pageWithApp(context, '/i/chat');
  const pages = [home, central];
  const openPanel = page => page.evaluate(() => {
    document.querySelector('main').innerHTML =
      '<section data-testid="dmDrawer"><h1>チャット</h1><button>直接</button><div id="host"></div></section>';
  });
  for (const page of pages) await openPanel(page);
  const attachOuter = page => page.evaluate(() => {
    const outer = document.querySelector('#host').attachShadow({ mode: 'open' });
    outer.innerHTML = '<div id="inner"></div>';
  });
  const attachNested = page => page.evaluate(() => {
    const inner = document.querySelector('#host').shadowRoot.querySelector('#inner').attachShadow({ mode: 'open' });
    inner.innerHTML = '<a href="/fixture/status/123"><span id="_xchat-embed-video"></span>' +
      '<div data-testid="post-single-media"><video autoplay muted width="320" height="180"></video></div></a>' +
      '<a href="/fixture/status/456"><span id="_xchat-embed-image"></span>' +
      '<div data-testid="post-single-media"><img alt="共有画像"></div></a>';
  });
  for (const page of pages) {
    await attachOuter(page);
    await expect.poll(() => page.evaluate(() => getStatus().dmVideo.shadowRoots)).toBe(1);
    // 外側の root を監視し始めた後で、子ホストに attachShadow だけを呼ぶ。
    // MutationObserver が外側で検知できる DOM 変化は発生しない。
    await attachNested(page);
    const video = page.locator('video');
    await expect(video).not.toHaveAttribute('autoplay', '');
    await expect(page.locator('[data-twm-dm-video-marker]')).toHaveCount(1);
    await expect(page.getByAltText('共有画像').locator('..').locator('[data-twm-dm-video-marker]')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => getStatus().dmVideo.shadowRoots)).toBe(2);
    await expect.poll(() => page.evaluate(() => metrics.shadowObservers)).toBe(2);
    await video.evaluate(async element => {
      const canvas = document.createElement('canvas');
      const stream = canvas.captureStream(0);
      element.srcObject = stream;
      const playing = element.play();
      stream.getVideoTracks()[0].requestFrame();
      canvas.getContext('2d').fillRect(0, 0, 10, 10);
      // ブラウザが再生前に pause を受けた場合は play() の中断が正常。
      try { await playing; } catch (error) { if (error.name !== 'AbortError') throw error; }
    });
    await expect(video).toHaveJSProperty('paused', true);
  }

  await home.evaluate(() => chrome.storage.local.set({ dmVideo: false, dmDefaultFilter: false }));
  for (const page of pages) {
    await expect(page.locator('video')).toHaveAttribute('autoplay', '');
    await expect(page.locator('[data-twm-dm-video-marker]')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => metrics.shadowObservers)).toBe(0);
  }
  await home.evaluate(() => chrome.storage.local.set({ dmVideo: true, dmDefaultFilter: true }));
  for (const page of pages) {
    await expect(page.locator('[data-twm-dm-video-marker]')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => getStatus().dmVideo.shadowRoots)).toBe(2);
    await page.evaluate(() => {
      document.querySelector('main').replaceChildren();
      history.pushState({}, '', '/fixture/status/999');
    });
    await expect.poll(() => page.evaluate(() => getStatus().dmVideo.shadowRoots)).toBe(0);
    await expect.poll(() => page.evaluate(() => metrics.shadowObservers)).toBe(0);
  }
});
