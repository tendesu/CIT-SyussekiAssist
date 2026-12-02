// ファイルを更新したらVERSIONを上げる
const VERSION = "v23";
const CACHE = "cit-syusseki-" + VERSION;

const ASSETS = [
    "./",
    "./history.html",
    "./history-core.js",
    "./manifest.json",
    "./icon-192.png",
    "./qr.js",
    "./link/icon/lite/cit_portal.png",
    "./link/icon/lite/manaba.png",
    "./link/icon/lite/gohan.png",
    "./link/icon/lite/bus.png",
    "./link/icon/lite/siryou.png",
];
const ROOT = new URL("./", location).href;

self.addEventListener("install", (e) => {
    e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
    self.skipWaiting();
});

// 古いバージョンのキャッシュを削除
self.addEventListener("activate", (e) => {
    e.waitUntil(
        caches
            .keys()
            .then((keys) =>
                Promise.all(
                    keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
                ),
            )
            .then(() => self.clients.claim()),
    );
});

// キャッシュから即返し、裏で最新版を取得してキャッシュを更新
// 画像はほとんど変わらないので、キャッシュにあれば取り直さない (更新時はVERSIONを上げる)
self.addEventListener("fetch", (e) => {
    if (e.request.method !== "GET") return;
    const url = new URL(e.request.url);
    if (url.origin !== location.origin) return;

    // ?以降を除き、index.html は "./" として扱う
    const key = url.pathname.endsWith("/index.html") ? ROOT : url.origin + url.pathname;

    e.respondWith(
        caches.open(CACHE).then((cache) =>
            cache.match(key).then((cached) => {
                if (cached && e.request.destination === "image") return cached;
                const network = fetch(e.request)
                    .then((res) => {
                        if (res.ok) cache.put(key, res.clone());
                        return res;
                    })
                    .catch(() => cached);
                if (cached) {
                    e.waitUntil(network);
                    return cached;
                }
                return network;
            }),
        ),
    );
});
