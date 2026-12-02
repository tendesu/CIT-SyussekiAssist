// QRリーダー (メニューの「教室のQRを読み取る」を押したときに読み込まれる)
(() => {
    const ROOM_HOSTS = ["attendance.is.chibatech.ac.jp", "attendance.is.it-chiba.ac.jp"];
    const ROOM_PATH = /^\/attendance\/class_room\/(\d+)\/?$/;
    const MAX_ZOOM = 10;
    // 枠の外側も少し含めて読み取る
    const FRAME_MARGIN = 1.3;
    // 解析する画像の一辺の上限 (これ以上は縮小して処理を軽くする)
    const MAX_SCAN_SIZE = 1024;

    const dialog = document.getElementById("scanner");
    const video = document.getElementById("scannerVideo");
    const status = document.getElementById("scannerStatus");
    const result = document.getElementById("scannerResult");
    const number = document.getElementById("scannerNumber");
    const frame = dialog.querySelector(".scanner-frame");
    const closeButton = document.getElementById("scannerClose");
    const attendButton = document.getElementById("scannerAttend");
    const GUIDE = "教室のQRコードを枠内に映してください";

    let stream = null;
    let timer = null;
    let statusTimer = null;
    let detect = null;
    // start() を呼ぶたびに増やし、古い呼び出しの続きは捨てる (素早く閉じて開き直したとき用)
    let session = 0;
    let zoom = 1;
    let hardwareZoom = null; // カメラ自体の拡大に対応していれば { min, max }

    // QRの中身から教室番号を取り出す
    function roomNumber(text) {
        try {
            const url = new URL(text);
            if (!ROOM_HOSTS.includes(url.hostname)) return null;
            const m = url.pathname.match(ROOM_PATH);
            return m ? m[1] : null;
        } catch (e) {
            return null;
        }
    }

    // 画面の枠に映っている部分だけを、元の解像度のまま切り出して描く
    // (映像全体を縮小すると、離れたQRコードが小さくなりすぎて読み取れない)
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    function drawFrame() {
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (!w || !h) return false;
        // 映像は画面いっぱいに拡大表示 (object-fit: cover) し、さらにピンチの倍率で拡大している
        const shown = Math.max(dialog.clientWidth / w, dialog.clientHeight / h) * (hardwareZoom ? 1 : zoom);
        const side = (frame.getBoundingClientRect().width * FRAME_MARGIN) / shown;
        const sw = Math.min(w, side);
        const sh = Math.min(h, side);
        const scale = Math.min(1, MAX_SCAN_SIZE / Math.max(sw, sh));
        canvas.width = Math.round(sw * scale);
        canvas.height = Math.round(sh * scale);
        ctx.drawImage(video, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
        return true;
    }

    // 読み取り方法の準備 (対応ブラウザは標準機能、それ以外はjsQR)
    async function getDetector() {
        if ("BarcodeDetector" in window) {
            try {
                const formats = await BarcodeDetector.getSupportedFormats();
                if (formats.includes("qr_code")) {
                    const detector = new BarcodeDetector({ formats: ["qr_code"] });
                    return async () => {
                        if (!drawFrame()) return [];
                        const codes = await detector.detect(canvas);
                        return codes.map((c) => c.rawValue);
                    };
                }
            } catch (e) {
                // jsQRにフォールバック
            }
        }

        await new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = "lib/jsQR.min.js";
            s.onload = resolve;
            s.onerror = reject;
            document.head.appendChild(s);
        });
        return async () => {
            if (!drawFrame()) return [];
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = window.jsQR(img.data, img.width, img.height, {
                inversionAttempts: "dontInvert",
            });
            return code ? [code.data] : [];
        };
    }

    // 拡大: カメラが対応していればカメラで、していなければ映像を拡大して中央を読み取る
    function setZoom(z) {
        zoom = Math.min(MAX_ZOOM, Math.max(1, z));
        const track = stream && stream.getVideoTracks()[0];
        if (hardwareZoom && track) {
            const hz = Math.min(hardwareZoom.max, Math.max(hardwareZoom.min, zoom));
            track.applyConstraints({ advanced: [{ zoom: hz }] }).catch(() => {});
            video.style.transform = "";
        } else {
            video.style.transform = zoom > 1 ? `scale(${zoom})` : "";
        }
    }

    // ピンチ操作
    let pinchStart = null;
    const distance = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    dialog.addEventListener(
        "touchstart",
        (e) => {
            if (e.touches.length === 2) pinchStart = { d: distance(e.touches), zoom };
        },
        { passive: true },
    );
    dialog.addEventListener(
        "touchmove",
        (e) => {
            if (e.touches.length !== 2 || !pinchStart || !result.hidden) return;
            e.preventDefault();
            setZoom((pinchStart.zoom * distance(e.touches)) / pinchStart.d);
        },
        { passive: false },
    );
    dialog.addEventListener("touchend", (e) => {
        if (e.touches.length < 2) pinchStart = null;
    });

    function stopCamera() {
        clearTimeout(timer);
        timer = null;
        if (stream) {
            stream.getTracks().forEach((t) => t.stop());
            stream = null;
        }
        video.srcObject = null;
    }

    async function scanLoop(id) {
        if (id !== session || !stream) return;
        try {
            for (const text of await detect()) {
                const room = roomNumber(text);
                if (room) {
                    stopCamera();
                    number.textContent = room;
                    result.hidden = false;
                    closeButton.hidden = true;
                    dialog.classList.add("done");
                    attendButton.focus();
                    return;
                }
                // 別のQRコードを映したときは知らせ、少ししたら案内に戻す
                status.textContent = "教室のQRコードではありません";
                clearTimeout(statusTimer);
                statusTimer = setTimeout(() => (status.textContent = GUIDE), 2000);
            }
        } catch (e) {
            // 映像の準備中などは無視して続行
        }
        if (id === session) timer = setTimeout(() => scanLoop(id), 150);
    }

    async function start() {
        const id = ++session;
        stopCamera();
        result.hidden = true;
        closeButton.hidden = false;
        dialog.classList.remove("done");
        clearTimeout(statusTimer);
        status.textContent = GUIDE;
        hardwareZoom = null;
        setZoom(1);

        if (!navigator.mediaDevices?.getUserMedia) {
            status.textContent = "この環境ではカメラを使用できません";
            return;
        }
        let s;
        try {
            // 離れたQRコードも読めるよう、高い解像度で受け取る
            s = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: "environment",
                    width: { ideal: 1920 },
                    height: { ideal: 1080 },
                },
                audio: false,
            });
        } catch (e) {
            if (id === session) {
                status.textContent =
                    e && e.name === "NotAllowedError"
                        ? "カメラの使用が許可されていません"
                        : "カメラを起動できませんでした";
            }
            return;
        }
        // 起動中に閉じられた・開き直された場合は、このカメラは使わずに止める
        if (id !== session || !dialog.open) {
            s.getTracks().forEach((t) => t.stop());
            return;
        }
        stream = s;
        const caps = stream.getVideoTracks()[0].getCapabilities?.() || {};
        if (caps.zoom && caps.zoom.max > caps.zoom.min) {
            hardwareZoom = { min: caps.zoom.min, max: Math.min(caps.zoom.max, MAX_ZOOM) };
        }
        try {
            detect ??= await getDetector();
        } catch (e) {
            if (id === session) {
                stopCamera();
                status.textContent = "QRリーダーを読み込めませんでした";
            }
            return;
        }
        if (id !== session || !dialog.open) return;
        video.srcObject = stream;
        await video.play().catch(() => {});
        scanLoop(id);
    }

    function close() {
        dialog.close();
    }

    dialog.addEventListener("close", () => {
        session++;
        stopCamera();
    });
    // アプリを離れたら閉じてカメラを止める
    document.addEventListener("visibilitychange", () => document.hidden && dialog.open && close());
    closeButton.addEventListener("click", close);
    document.getElementById("scannerResultClose").addEventListener("click", close);
    document.getElementById("scannerRetry").addEventListener("click", start);
    attendButton.addEventListener("click", () => {
        const room = number.textContent;
        close();
        window.attendRoom(room);
    });

    window.openScanner = () => {
        dialog.showModal();
        start();
    };
})();
