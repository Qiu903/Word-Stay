/* 开发阶段的自毁 Service Worker：
 * 一旦浏览器拿到这个文件，就清空所有缓存并注销自己，避免旧页面反复出现。
 * 以后要做离线 PWA 时再恢复正式版本。
 */

self.addEventListener("install", function () {
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.map(function (key) { return caches.delete(key); }));
      })
      .then(function () {
        return self.registration.unregister();
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});
