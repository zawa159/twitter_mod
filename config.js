(() => {
  'use strict';
  const defaults = Object.freeze({
    windowFullscreen: true,
    originalImage: true,
    rememberVolume: true,
    volumeWheel: true,
    hideAds: true,
    playbackSpeed: true,
    dmVideo: true,
    dmDefaultFilter: true,
    videoVolume: 0.3
  });
  const features = [];
  const app = {
    defaults,
    settings: { ...defaults },
    features,
    config: Object.freeze({ domCheckMs: 150, navigationCheckMs: 500 }),
    selectors: Object.freeze({ player: '[data-testid="videoPlayer"], [data-testid="videoComponent"]', tweet: '[data-testid="tweet"], article[role="article"], article' }),
    register(feature) {
      if (!feature.id || !(feature.id in defaults) || features.some(item => item.id === feature.id)) {
        throw new Error(`Invalid or duplicate feature: ${feature.id}`);
      }
      features.push(feature);
    },
    async loadSettings() {
      const values = await chrome.storage.local.get(defaults);
      for (const key of Object.keys(defaults)) {
        app.settings[key] = app.normalize(key, values[key]);
      }
    },
    normalize(key, value) {
      if (key === 'videoVolume') return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : defaults[key];
      return typeof value === 'boolean' ? value : defaults[key];
    },
    async setSetting(key, value) {
      if (!(key in defaults)) throw new Error(`Unknown setting: ${key}`);
      value = app.normalize(key, value);
      app.settings[key] = value;
      await chrome.storage.local.set({ [key]: value });
    },
    getPlayer(element) {
      if (!(element instanceof Element)) return null;
      const known = element.closest('[data-testid="videoPlayer"]') || element.closest('[data-testid="videoComponent"]');
      if (known?.querySelector('video')) return known;
      const marked = element.closest('[data-twm-player]');
      if (marked?.querySelector('video')) return marked;
      if (!element.matches('video')) return null;
      // 属性名変更時は動画周辺の単一動画コンテナに限定する。
      let host = element.parentElement;
      if (!host || host.matches('body, html, article, main, [data-testid="tweet"]')) return null;
      let candidate = host;
      for (let node = host, i = 0; node && i < 5; node = node.parentElement, i++) {
        if (node.matches('body, html, article, main, [data-testid="tweet"]') || node.querySelectorAll('video').length !== 1) break;
        if (node.querySelector('button, [role="button"], input[type="range"], [role="slider"]')) { candidate = node; break; }
      }
      candidate.setAttribute('data-twm-player', '');
      return candidate;
    }
  };
  globalThis.TwitterMod = app;
})();
