/* 新年祝福 · 跨年转盘 PWA Service Worker
   只缓存 lottery 外壳；/api/ 绝不缓存（实时状态/鉴权）；其余页面/资源一律透传，对全站零影响。
   cache 名随资源指纹 __V__ keyed：发版重启 ASSET_VER 变 → 换新缓存清旧，杜绝陈旧外壳。 */
const VER = "__V__";
const CACHE = "ny-lottery-" + VER;
const SHELL = [
  "/lottery",
  "/lottery.js?v=" + VER,
  "/style.css?v=" + VER,
  "/qrcode.js?v=" + VER,
  "/jsqr.js?v=" + VER,
  "/lottery.webmanifest",
  "/icon-192.png",
  "/icon-512.png"
];
self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting())
  );
});
self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(k => k.startsWith("ny-lottery-") && k !== CACHE).map(k => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;
  if (p.startsWith("/api/")) return;                 // API 绝不缓存
  const shell = p === "/lottery" || p === "/lottery.js" || p === "/style.css"
    || p === "/qrcode.js" || p === "/jsqr.js" || p === "/lottery.webmanifest"
    || p.startsWith("/icon-") || p === "/apple-touch-icon.png";
  if (!shell) return;                                // 其余透传，零影响
  if (req.mode === "navigate" && p === "/lottery") {
    e.respondWith(
      fetch(req).then(res => {
        const cp = res.clone();
        caches.open(CACHE).then(c => c.put("/lottery", cp)).catch(() => {});
        return res;
      }).catch(() => caches.match("/lottery").then(r => r || Response.error()))
    );
    return;
  }
  e.respondWith(
    caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res && res.ok) {
        const cp = res.clone();
        caches.open(CACHE).then(c => c.put(req, cp)).catch(() => {});
      }
      return res;
    }))
  );
});