const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { expect, test: base } = require('@playwright/test');
const { launchExtension, getExtensionWorker, popupUrl } = require('../extension');

const home = 'https://x.com/home';
const messages = 'https://x.com/messages';
const mockPost = 'https://x.com/i/web/status/123';
const photos = ['fixture-one', 'fixture-two'].map(name => 'https://pbs.twimg.com/media/' + name);
const fixtures = new Map([[home, 'home.html'], [messages, 'messages.html']]);

const test = base.extend({
  extension: async ({}, use, testInfo) => {
    const profile = await mkdtemp(path.join(tmpdir(), 'twitter-mod-e2e-'));
    const logs = [];
    const errors = [];
    let context;
    async function open() {
      context = await launchExtension(profile, true, ['--host-resolver-rules=MAP * ~NOTFOUND']);
      context.on('console', message => {
        logs.push('[' + message.type() + '] ' + message.text());
        if (['error', 'warning'].includes(message.type()) && message.text().includes('[Twitter Mod]')) errors.push(message.text());
      });
      context.on('weberror', error => { errors.push(error.error().message); logs.push(error.error().stack); });
      await context.route(/^https?:\/\//, route => {
        const url = route.request().url();
        const fixture = fixtures.get(url);
        if (fixture) {
          return route.fulfill({ path: path.join(__dirname, 'fixtures', fixture), contentType: 'text/html; charset=utf-8' });
        }
        return route.abort();
      });
      const worker = await getExtensionWorker(context);
      return { context, worker };
    }
    async function restart() {
      await context.close();
      return open();
    }
    try {
      await use({ ...await open(), restart });
      expect(errors).toEqual([]);
    } finally {
      try {
        try {
          if (testInfo.status !== testInfo.expectedStatus && logs.length) {
            await testInfo.attach('browser-log', { body: logs.join('\n'), contentType: 'text/plain' });
          }
        } finally {
          await context?.close();
        }
      } finally {
        await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
    }
  },
});

async function observeTabCreation(worker) {
  await worker.evaluate(() => {
    const create = chrome.tabs.create.bind(chrome.tabs);
    globalThis.testTabCreations = [];
    chrome.tabs.create = async options => {
      // 新規タブの初回ナビゲーションは route で捕捉できない場合がある。
      const tab = await create({ ...options, url: 'about:blank' });
      globalThis.testTabCreations.push({ url: options.url, active: tab.active, index: tab.index });
      return tab;
    };
  });
}

test('設定画面の初期値と広告設定の即時反映・保存', async ({ extension: { context, worker } }) => {
  const page = await context.newPage();
  await page.goto(home);
  await expect(page.locator('#ad')).toHaveClass(/twm-ad-collapsed/);
  const popup = await context.newPage();
  await popup.goto(popupUrl(worker));
  const hideAds = popup.locator('#hideAds');
  await expect(hideAds).toBeChecked();
  await expect(popup.locator('#videoVolume')).toHaveValue('30');
  await hideAds.uncheck();
  await expect(page.locator('#ad')).not.toHaveClass(/twm-ad-collapsed/);
  await popup.reload();
  await expect(popup.locator('#volumeValue')).toHaveText('30%');
  await expect(hideAds).not.toBeChecked();
});

test('広告を展開・再折りたたみし、通常投稿は維持する', async ({ extension: { context } }) => {
  const page = await context.newPage();
  await page.goto(home);
  const ad = page.locator('#ad');
  await expect(ad).toHaveClass(/twm-ad-collapsed/);
  const toggle = page.locator('.twm-ad-toggle');
  await expect(toggle).toHaveCount(1);
  await toggle.click();
  await expect(ad).not.toHaveClass(/twm-ad-collapsed/);
  await toggle.click();
  await expect(ad).toHaveClass(/twm-ad-collapsed/);
  await expect(page.locator('#normal [data-testid="tweetText"]')).toBeVisible();
});

test('原寸画像を元の順序でバックグラウンドタブに開く', async ({ extension: { context, worker } }) => {
  const page = await context.newPage();
  await page.goto(home);
  await observeTabCreation(worker);
  await page.getByRole('button', { name: 'Original (2)', exact: true }).click();
  await expect.poll(() => worker.evaluate(() => globalThis.testTabCreations
    .slice().sort((a, b) => a.index - b.index).map(({ url, active }) => ({ url, active }))
  )).toEqual(photos.map(photo => ({ url: photo + '?format=jpg&name=orig', active: false })));
});

test('全画面ボタンと Esc で同じプレイヤーを最大化・復元する', async ({ extension: { context } }) => {
  const page = await context.newPage();
  await page.goto(home);
  await expect(page.locator('.twm-ad-toggle')).toBeVisible();
  const player = page.getByTestId('videoPlayer');
  await player.getByRole('button', { name: '全画面' }).click();
  await expect(player).toHaveClass(/twm-window-fullscreen/);
  await expect(page.locator('.twm-fullscreen-placeholder')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(player).not.toHaveClass(/twm-window-fullscreen/);
  await expect(page.locator('.twm-fullscreen-placeholder')).toHaveCount(0);
  await player.hover();
  await page.keyboard.press('f');
  await expect(player).toHaveClass(/twm-window-fullscreen/);
  await page.keyboard.press('f');
  await expect(player).not.toHaveClass(/twm-window-fullscreen/);
});

test('倍速ボタンが動画と選択表示を更新する', async ({ extension: { context } }) => {
  const page = await context.newPage();
  await page.goto(home);
  const faster = page.getByRole('group', { name: '再生速度' }).locator('[data-rate="1.5"]');
  await faster.click();
  await expect(page.locator('video')).toHaveJSProperty('playbackRate', 1.5);
  await expect(faster).toHaveAttribute('aria-pressed', 'true');
});

test('停止中はホイールを奪わず、再生中は音量を変更して保存する', async ({ extension: { context, worker } }) => {
  const page = await context.newPage();
  await page.goto(home);
  const video = page.locator('video');
  await expect(video).toHaveJSProperty('volume', 0.3);

  async function wheelOnVideo() {
    return video.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return element.dispatchEvent(new WheelEvent('wheel', {
        bubbles: true, cancelable: true, deltaY: -100,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
      }));
    });
  }

  expect(await wheelOnVideo()).toBe(true);
  await expect(video).toHaveJSProperty('volume', 0.3);
  // ローカルの Canvas を映像ソースにして、Chromium 自身の再生状態を使う。
  await video.evaluate(async element => {
    const canvas = document.createElement('canvas');
    const frame = canvas.getContext('2d');
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    element.muted = true;
    element.srcObject = stream;
    const playing = element.play();
    track.requestFrame();
    frame.fillRect(0, 0, 10, 10);
    await playing;
  });
  await expect(video).toHaveJSProperty('paused', false);
  expect(await wheelOnVideo()).toBe(false);
  await expect(video).toHaveJSProperty('volume', 0.35);
  await expect.poll(() => worker.evaluate(async () => (await chrome.storage.local.get('videoVolume')).videoVolume)).toBe(0.35);
  await page.reload();
  await expect(video).toHaveJSProperty('volume', 0.35);
});

test('DM の初期フィルターを直接に変更し、手動変更を尊重する', async ({ extension: { context } }) => {
  const page = await context.newPage();
  await page.goto(messages);
  const filter = page.locator('#filter');
  await expect(filter).toHaveText('直接');
  await filter.click();
  await page.getByRole('menuitem', { name: 'すべて' }).click();
  await expect(filter).toHaveText('すべて');
  // 自動選択が走る同一ページで DOM の再走査が起きるきっかけを作る。
  await page.locator('#chat').evaluate(node => node.append(document.createElement('span')));
  await expect(filter).toHaveAttribute('aria-expanded', 'false');
  await expect(filter).toHaveText('すべて');
});

test('DM 共有動画の自動再生を抑え、クリックで元の投稿を開く', async ({ extension: { context, worker } }) => {
  const page = await context.newPage();
  await page.goto(messages);
  const video = page.locator('#chat video');
  await expect(video).toBeVisible();
  await expect(video).not.toHaveAttribute('autoplay', '');
  await expect(page.locator('[data-twm-dm-video-marker]')).toBeVisible();
  await observeTabCreation(worker);
  await video.click();
  await expect.poll(() => worker.evaluate(() => globalThis.testTabCreations
    .map(({ url, active }) => ({ url, active }))
  )).toEqual([{ url: mockPost, active: true }]);
});


test('PERF-TWM-03 複数タブ・ページ再読み込み・Chromium 再起動で最後の音量を復元する', async ({ extension: { context, worker, restart } }) => {
  const source = await context.newPage();
  const receiver = await context.newPage();
  await Promise.all([source.goto(home), receiver.goto(home)]);
  const sourceVideo = source.locator('video');
  const receiverVideo = receiver.locator('video');
  await expect(sourceVideo).toHaveJSProperty('volume', 0.3);
  await expect(receiverVideo).toHaveJSProperty('volume', 0.3);
  const volume = await sourceVideo.evaluate(async video => {
    const canvas = document.createElement('canvas');
    const frame = canvas.getContext('2d');
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    video.muted = true;
    video.srcObject = stream;
    const playing = video.play();
    track.requestFrame();
    frame.fillRect(0, 0, 10, 10);
    await playing;
    const rect = video.getBoundingClientRect();
    for (const deltaY of [-100, 100, -100, 100, -100]) {
      video.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }));
    }
    return video.volume;
  });
  expect(volume).toBe(0.35);
  await expect.poll(() => worker.evaluate(async () => (await chrome.storage.local.get('videoVolume')).videoVolume)).toBe(0.35);
  await expect(receiverVideo).toHaveJSProperty('volume', 0.35);
  await receiver.reload();
  await expect(receiverVideo).toHaveJSProperty('volume', 0.35);

  const restarted = await restart();
  const page = await restarted.context.newPage();
  await page.goto(home);
  await expect(page.locator('video')).toHaveJSProperty('volume', 0.35);
  const popup = await restarted.context.newPage();
  await popup.goto(popupUrl(restarted.worker));
  await expect(popup.locator('#volumeValue')).toHaveText('35%');
});
