// ファイルを更新したらVERSIONを上げる (index.html 右下の版の表示はここから取得する)
const VERSION = "v50";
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
// ブラウザ内蔵のQR読み取りがない端末 (iPhoneなど) ではjsQRも持っておく
if (!("BarcodeDetector" in self)) ASSETS.push("./lib/jsQR.min.js");
const ROOT = new URL("./", location).href;

self.addEventListener("install", (e) => {
    // ブラウザのHTTPキャッシュを通さず、必ず最新のファイルを取る
    e.waitUntil(
        caches
            .open(CACHE)
            .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: "reload" })))),
    );
    self.skipWaiting();
});

// ページからの問い合わせに版を返す (トップページ右下の表示用)
self.addEventListener("message", (e) => {
    if (e.data === "version") e.source.postMessage({ version: VERSION });
});

// 古いバージョンのキャッシュを削除 (同じ github.io の他のアプリのキャッシュには触らない)
self.addEventListener("activate", (e) => {
    e.waitUntil(
        caches
            .keys()
            .then((keys) =>
                Promise.all(
                    keys
                        .filter((k) => k.startsWith("cit-syusseki-") && k !== CACHE)
                        .map((k) => caches.delete(k)),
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
