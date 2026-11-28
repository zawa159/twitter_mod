(() => {
  'use strict';
  const app = globalThis.TwitterMod;
  const keys = ['windowFullscreen', 'originalImage', 'rememberVolume', 'volumeWheel', 'hideAds', 'playbackSpeed', 'dmVideo', 'dmDefaultFilter'];
  const volume = document.getElementById('videoVolume');
  const output = document.getElementById('volumeValue');
  const status = document.getElementById('status');
  document.getElementById('version').textContent = `v${chrome.runtime.getManifest().version}`;
  function render() {
    for (const key of keys) document.getElementById(key).checked = app.settings[key];
    volume.value = Math.round(app.settings.videoVolume * 100);
    output.textContent = `${volume.value}%`;
    volume.disabled = !app.settings.rememberVolume;
  }
  async function save(key, value) {
    try { await app.setSetting(key, value); render(); status.textContent = '設定を保存しました'; }
    catch (error) { status.textContent = '設定の保存に失敗しました'; console.error(error); }
  }
  async function initialize() {
    try { await app.loadSettings(); }
    catch (error) { status.textContent = '設定の読み込みに失敗しました'; console.error(error); }
    render();
    for (const key of keys) document.getElementById(key).addEventListener('change', event => save(key, event.target.checked));
    volume.addEventListener('input', () => { output.textContent = `${volume.value}%`; });
    volume.addEventListener('change', () => save('videoVolume', Number(volume.value) / 100));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const key of Object.keys(app.defaults)) if (key in changes) app.settings[key] = app.normalize(key, changes[key].newValue);
      render();
    });
  }
  const diagnostic = document.getElementById('diagnostic');
  async function activeTab() { return (await chrome.tabs.query({active: true, currentWindow: true}))[0]; }
  async function checkPage() {
    diagnostic.textContent = '確認中…';
    try {
      const tab = await activeTab();
      if (!tab?.id || !/^https:\/\/(?:www\.)?(?:x|twitter)\.com(?:\/|$)/.test(tab.url || '')) {
        diagnostic.textContent = '対象外のページです。Xのタブを開いてください。'; return;
      }
      const info = await chrome.tabs.sendMessage(tab.id, {type: 'twm-status'});
      if (!info?.initialized) { diagnostic.textContent = 'ページ側の初期化未完了。再確認してください。' + (info?.errors ? '\n' + JSON.stringify(info.errors) : ''); return; }
      diagnostic.textContent = `接続済み v${info.version} / 有効 ${info.active.length} 機能\n画像 ${info.images} 枚 / 原寸ボタン ${info.originalButtons} 個\n動画 ${info.videos} 本 / プレイヤー ${info.players} 個\n標準全画面ボタン ${info.fullscreenButtons} 個\n倍速操作 ${info.speedControls ?? 0} 組 / 再生速度: ${(info.rates ?? []).join('x, ') || '動画なし'}${info.rates?.length ? 'x' : ''}\n広告 ${info.totalAds ?? 0} 件 / 折りたたみ ${info.collapsedAds ?? 0} 件\nDM 元投稿 ${info.dmVideo?.opened ?? 0} 件 / 自動再生停止 ${info.dmVideo?.paused ?? 0} 回\nDM 操作 ${info.dmVideo?.dmClicks ?? 0} / 候補操作 ${info.dmVideo?.clicks ?? 0} / プレビュー ${info.dmVideo?.previews ?? 0} / ビューアー ${info.dmVideo?.viewers ?? 0}\nDM プレビュー自動再生抑制 ${info.dmVideo?.blockedPreviews ?? 0} 本\nDM Shadow DOM ${info.dmVideo?.shadowRoots ?? 0} 個 / 対象動画 ${info.dmVideo?.shadowPreviews ?? 0} 本\nDM 判定: ${info.dmVideo?.last ?? "未起動"}\nDM 初期フィルター: ${info.dmDefaultFilter?.last ?? "未起動"} / 適用 ${info.dmDefaultFilter?.selected ?? 0} 回\nホイール音量変更 ${info.volumeWheelOperations ?? 0} 回\n実際の音量: ${info.volumes.length ? info.volumes.join('%, ') + '%' : '動画なし'}`;
      if (info.version !== chrome.runtime.getManifest().version) diagnostic.textContent += '\n旧版のページ処理です。ページを再読み込みしてください。';
      if (Object.keys(info.errors).length) diagnostic.textContent += '\nエラー: ' + JSON.stringify(info.errors);
    } catch (error) {
      diagnostic.textContent = 'ページ側に接続できません。ページの再読み込みと拡張機能のサイトアクセスを確認してください。';
    }
  }
  document.getElementById('checkPage').addEventListener('click', checkPage);
  document.getElementById('reloadPage').addEventListener('click', async () => {
    const tab = await activeTab();
    if (tab?.id && /^https:\/\/(?:www\.)?(?:x|twitter)\.com(?:\/|$)/.test(tab.url || '')) { await chrome.tabs.reload(tab.id); window.close(); }
  });
  initialize();
  checkPage();
})();
