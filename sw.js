/** @file @brief アプリ本体だけをオフライン利用可能にする。 */
'use strict';

const CACHE_PREFIX = 'totonou:' + self.registration.scope + ':';
const APP_VERSION = '6.0.0';
const CACHE_NAME = CACHE_PREFIX + APP_VERSION + ':footer-cleanup';
const APP_SHELL = [
  "index.html",
  "tree.js?v=6.0.0",
  "markdown-edit.js?v=6.0.0",
  "preview.js?v=6.0.0",
  "image-export.js?v=6.0.0",
  "recovery.js?v=6.0.0",
  "app.js?v=6.0.0",
  "manifest.webmanifest?v=6.0.0",
  "icons/icon-192.png?v=6.0.0",
  "icons/icon-512.png?v=6.0.0",
  "icons/icon-maskable-512.png?v=6.0.0"
];
const SHELL_URL = new URL('index.html', self.registration.scope).href;
const ASSET_URLS = new Set(APP_SHELL.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  // 新版の全ファイルを取得してから待機を解除する。開いている画面は再読み込みしない。
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL.map(path => new Request(new URL(path, self.registration.scope), {cache:'reload'})));
    const shell = await cache.match(SHELL_URL);
    if (!shell || !(await shell.text()).includes('Ver.' + APP_VERSION)) {
      throw Error('App shell version mismatch');
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  // 他のアプリのキャッシュは削除しない。開いている画面は強制更新しない。
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

// ページ自身の版と制御中のService Workerの版を比較できるようにする。
self.addEventListener('message', event => {
  if (event.data?.type === 'GET_VERSION') {
    event.source?.postMessage({type:'APP_VERSION',version:APP_VERSION});
  }
});

/** @brief 指定のバージョンの静的リソースを優先して取得する。
 * @param [in] key キャッシュのURL
 * @param [in] request ネットワークへのフォールバック
 * @return キャッシュ済みまたはネットワークのレスポンス */
async function cachedResponse(key, request) {
  const cache = await caches.open(CACHE_NAME);
  return await cache.match(key) || fetch(request);
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== new URL(self.registration.scope).origin) return;
  if (request.mode === 'navigate' && (url.pathname === new URL(self.registration.scope).pathname || url.pathname === new URL(SHELL_URL).pathname)) {
    event.respondWith(cachedResponse(SHELL_URL, request));
  } else if (ASSET_URLS.has(url.href)) {
    event.respondWith(cachedResponse(url.href, request));
  }
});
