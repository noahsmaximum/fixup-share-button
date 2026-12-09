// ==UserScript==
// @name         Twitter/X Fixup Share Button
// @namespace    https://github.com/noahsmaximum/fixup-share-button
// @version      1.5.0
// @description  Adds a dropdown share button to Twitter/X posts: copy a fixupx.com/fxtwitter.com link, download the tweet's video, or convert it to a GIF right in the browser.
// @author       noahsmaximum
// @match        https://twitter.com/*
// @match        https://x.com/*
// @match        https://mobile.twitter.com/*
// @match        https://mobile.x.com/*
// @grant        GM_setClipboard
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      api.fxtwitter.com
// @connect      twimg.com
// @connect      *.twimg.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    const BUTTON_MARKER = 'data-fixup-share-button';
    const MENU_ID = 'fixup-share-menu';
    const TOASTS_ID = 'fixup-gif-toasts';

    // GIF limits (keeps memory/time sane on long videos)
    const MAX_GIF_SECONDS = 60;
    const MAX_GIF_FRAMES = 900;
    const PALETTE_SAMPLES = 16;

    const ICONS = {
        share: `
            <svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="currentColor">
                <path d="M16.5 8H14v2h2.5a3 3 0 0 1 0 6H14v2h2.5a5 5 0 0 0 0-10zm-9 8H10v-2H7.5a3 3 0 0 1 0-6H10V6H7.5a5 5 0 0 0 0 10zM8 13h8v-2H8v2z"></path>
                <path d="M19.5 2.2l.55 1.65 1.65.55-1.65.55-.55 1.65-.55-1.65L17.3 4.4l1.65-.55z"></path>
                <path d="M4.5 17.2l.4 1.2 1.2.4-1.2.4-.4 1.2-.4-1.2-1.2-.4 1.2-.4z"></path>
            </svg>
        `,
        link: `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M16.5 8H14v2h2.5a3 3 0 0 1 0 6H14v2h2.5a5 5 0 0 0 0-10zm-9 8H10v-2H7.5a3 3 0 0 1 0-6H10V6H7.5a5 5 0 0 0 0 10zM8 13h8v-2H8v2z"></path></svg>`,
        download: `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 3h-2v10.59L7.7 11.3l-1.41 1.41L11 17.41l4.71-4.7-1.41-1.41L12 13.59V3zM5 20h14v-2H5v2z"></path></svg>`,
        gif: `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5zm4.5 3.5v7h1.75v-2.25H10V11.5H9.25v-1H11V9H8a.5.5 0 0 0-.5.5zm5 0v7h1.75v-7H12.5zm3 0v7h1.75v-2.25h1.25v-1.5h-1.25v-1.5h1.5V9h-2.75a.5.5 0 0 0-.5.5z"></path></svg>`,
    };

    // ---------- URL helpers ----------

    function parseTweetInfo(url) {
        try {
            const u = new URL(url, location.origin);
            const m = u.pathname.match(/^\/([^/]+)\/status\/(\d+)/);
            if (m) return { user: m[1], id: m[2] };
        } catch (e) { /* noop */ }
        return null;
    }

    function toFixupUrl(url) {
        try {
            const u = new URL(url, location.origin);
            if (u.hostname === 'x.com' || u.hostname === 'www.x.com' || u.hostname === 'mobile.x.com') {
                u.hostname = 'fixupx.com';
            } else if (u.hostname === 'twitter.com' || u.hostname === 'www.twitter.com' || u.hostname === 'mobile.twitter.com') {
                u.hostname = 'fxtwitter.com';
            }
            u.search = '';
            u.hash = '';
            return u.toString();
        } catch (e) {
            return url;
        }
    }

    function getTweetStatusUrl(article) {
        const links = article.querySelectorAll('a[href*="/status/"]');
        for (const link of links) {
            if (link.querySelector('time')) return link.href;
        }
        if (links.length > 0) return links[0].href;
        return null;
    }

    // ---------- Settings ----------

    const SETTINGS_KEY = 'fixupGifSettings';
    const DEFAULT_SETTINGS = { size: 640, fps: 15, quality: 'balanced' };

    // colors: palette size (incl. transparent slot). threshold: how different a
    // pixel must be from what's already shown before it gets redrawn.

    // dither: strength of ordered (Bayer) dithering, which smooths gradients and
    // stays stable from frame to frame.
    const QUALITY = {
        small:    { colors: 256, threshold: 5, dither: 10 },
        balanced: { colors: 256, threshold: 3, dither: 12 },
        high:     { colors: 256, threshold: 1.5, dither: 14 },
    };

    function loadSettings() {
        try {
            const raw = typeof GM_getValue === 'function'
                ? GM_getValue(SETTINGS_KEY, null)
                : localStorage.getItem(SETTINGS_KEY);
            const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
            return Object.assign({}, DEFAULT_SETTINGS, obj || {});
        } catch (e) {
            return Object.assign({}, DEFAULT_SETTINGS);
        }
    }

    function saveSettings(s) {
        try {
            const str = JSON.stringify(s);
            if (typeof GM_setValue === 'function') GM_setValue(SETTINGS_KEY, str);
            else localStorage.setItem(SETTINGS_KEY, str);
        } catch (e) { /* noop */ }
    }

    // ---------- Clipboard ----------

    async function copyToClipboard(text) {
        if (typeof GM_setClipboard === 'function') {
            GM_setClipboard(text, 'text');
            return true;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            try {
                await navigator.clipboard.writeText(text);
                return true;
            } catch (e) { /* fall through */ }
        }
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(ta);
        return ok;
    }

    // ---------- fxtwitter API ----------

    function fetchTweet(tweetUrl) {
        return new Promise((resolve, reject) => {
            const info = parseTweetInfo(tweetUrl);
            if (!info) return reject(new Error('Bad tweet URL'));
            if (typeof GM_xmlhttpRequest !== 'function') {
                return reject(new Error('GM_xmlhttpRequest unavailable'));
            }
            GM_xmlhttpRequest({
                method: 'GET',
                url: `https://api.fxtwitter.com/${encodeURIComponent(info.user)}/status/${info.id}`,
                responseType: 'json',
                headers: { Accept: 'application/json' },
                timeout: 15000,
                onload: (res) => {
                    try {
                        const data = res.response || JSON.parse(res.responseText || '{}');
                        if (!data || data.code !== 200 || !data.tweet) {
                            return reject(new Error(data && data.message ? data.message : 'Tweet not found'));
                        }
                        resolve(data.tweet);
                    } catch (e) { reject(e); }
                },
                onerror: () => reject(new Error('Network error')),
                ontimeout: () => reject(new Error('Timed out')),
            });
        });
    }

    const tweetCache = new Map();
    function getTweetCached(tweetUrl) {
        const info = parseTweetInfo(tweetUrl);
        const key = info ? info.id : tweetUrl;
        if (!tweetCache.has(key)) {
            const p = fetchTweet(tweetUrl);
            p.catch(() => tweetCache.delete(key));
            tweetCache.set(key, p);
        }
        return tweetCache.get(key);
    }

    function pickVideo(tweet) {
        const media = tweet && tweet.media;
        if (!media) return null;
        if (Array.isArray(media.videos) && media.videos.length) return media.videos[0];
        if (Array.isArray(media.all)) {
            const v = media.all.find((m) => m && (m.type === 'video' || m.type === 'gif'));
            if (v) return v;
        }
        return null;
    }

    // Twitter MP4 URLs embed their resolution (/vid/avc1/1280x720/...). Use the
    // smallest variant that still covers the GIF size, so the download is light.
    function pickVariantFor(video, maxSide) {
        const list = [];
        const add = (url, bitrate) => {
            if (!url || !/\.mp4(\?|$)/i.test(url) || list.some((c) => c.url === url)) return;
            const m = url.match(/\/(\d+)x(\d+)\//);
            list.push({ url, bitrate: bitrate || 0, side: m ? Math.max(+m[1], +m[2]) : 0 });
        };
        add(video.url, video.bitrate);
        [video.variants, video.formats].forEach((arr) => {
            if (Array.isArray(arr)) arr.forEach((v) => v && add(v.url || v.src, v.bitrate));
        });
        if (!list.length) return video.url;
        const known = list.filter((c) => c.side);
        if (!known.length || !maxSide) return video.url;
        const enough = known.filter((c) => c.side >= maxSide).sort((a, b) => a.side - b.side);
        if (enough.length) return enough[0].url;
        return known.sort((a, b) => b.side - a.side)[0].url;
    }

    function fetchBinary(url, onProgress, token) {
        return new Promise((resolve, reject) => {
            const req = GM_xmlhttpRequest({
                method: 'GET',
                url,
                responseType: 'arraybuffer',
                timeout: 180000,
                onprogress: (e) => {
                    if (e.lengthComputable && e.total) onProgress(e.loaded / e.total, e.loaded);
                    else onProgress(-1, e.loaded || 0);
                },
                onload: (res) => {
                    if (res.status >= 200 && res.status < 300 && res.response) resolve(res.response);
                    else reject(new Error(`Video download failed (HTTP ${res.status})`));
                },
                onerror: () => reject(new Error('Video download failed')),
                ontimeout: () => reject(new Error('Video download timed out')),
            });
            token.onAbort = () => {
                try { if (req && req.abort) req.abort(); } catch (e) { /* noop */ }
                reject(new Error('Cancelled'));
            };
        });
    }

    // ---------- GIF encoder (self-contained) ----------
    //
    // Speed:  frames are captured by *playing* the video (2-4x) with
    //         requestVideoFrameCallback instead of seeking frame by frame, and
    //         LZW compression runs in parallel Web Workers.
    // Size:   one shared palette, inter-frame transparency (unchanged pixels
    //         become transparent), a lossy "close enough" threshold that
    //         also kills video noise, cropping each frame to the changed area,
    //         merging duplicate frames, and smaller palettes on lower quality.

    class ByteWriter {
        constructor(size) { this.buf = new Uint8Array(size || 1 << 20); this.len = 0; }
        ensure(n) {
            if (this.len + n <= this.buf.length) return;
            let size = this.buf.length * 2;
            while (size < this.len + n) size *= 2;
            const next = new Uint8Array(size);
            next.set(this.buf.subarray(0, this.len));
            this.buf = next;
        }
        byte(b) { this.ensure(1); this.buf[this.len++] = b; }
        u16(v) { this.byte(v & 255); this.byte((v >> 8) & 255); }
        bytes(arr) { this.ensure(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
        str(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
        result() { return this.buf.subarray(0, this.len); }
    }

    const HSIZE = 5003;
    const htab = new Int32Array(HSIZE);
    const codetab = new Int32Array(HSIZE);

    function writeLzw(out, indices, minCodeSize) {
        out.byte(minCodeSize);
        const block = new Uint8Array(255);
        let blen = 0;
        const flushBlock = () => {
            if (!blen) return;
            out.byte(blen);
            out.bytes(blen === 255 ? block : block.subarray(0, blen));
            blen = 0;
        };
        let cur = 0;
        let curBits = 0;
        const emit = (code, size) => {
            cur |= code << curBits;
            curBits += size;
            while (curBits >= 8) {
                block[blen++] = cur & 255;
                if (blen === 255) flushBlock();
                cur >>>= 8;
                curBits -= 8;
            }
        };

        const clearCode = 1 << minCodeSize;
        const eoi = clearCode + 1;
        let codeSize = minCodeSize + 1;
        let nextCode = eoi + 1;
        htab.fill(-1);
        emit(clearCode, codeSize);

        let ent = indices[0];
        const n = indices.length;
        outer: for (let p = 1; p < n; p++) {
            const c = indices[p];
            const fcode = (c << 12) + ent;
            let i = (c << 4) ^ ent;
            if (htab[i] === fcode) { ent = codetab[i]; continue; }
            if (htab[i] >= 0) {
                const disp = i === 0 ? 1 : HSIZE - i;
                do {
                    i -= disp;
                    if (i < 0) i += HSIZE;
                    if (htab[i] === fcode) { ent = codetab[i]; continue outer; }
                } while (htab[i] >= 0);
            }
            emit(ent, codeSize);
            ent = c;
            if (nextCode === 4096) {
                emit(clearCode, codeSize);
                htab.fill(-1);
                nextCode = eoi + 1;
                codeSize = minCodeSize + 1;
            } else {
                if (nextCode >= (1 << codeSize)) codeSize++;
                codetab[i] = nextCode++;
                htab[i] = fcode;
            }
        }
        emit(ent, codeSize);
        emit(eoi, codeSize);
        if (curBits > 0) {
            block[blen++] = cur & 255;
            if (blen === 255) flushBlock();
        }
        flushBlock();
        out.byte(0);
    }

    function encodeLzwSync(indices, min) {
        const w = new ByteWriter(indices.length + 1024);
        writeLzw(w, indices, min);
        return w.result().slice();
    }

    // Pool of LZW workers built from the functions above. Falls back to the
    // main thread if the page's CSP blocks blob: workers.
    async function createEncoderPool() {
        const fallback = {
            parallel: false,
            encode: (indices, min) => new Promise((r) => setTimeout(() => r(encodeLzwSync(indices, min)), 0)),
            close() {},
        };
        const count = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
        const workers = [];
        let url = null;
        try {
            const src = [
                "'use strict';",
                ByteWriter.toString(),
                `const HSIZE = ${HSIZE}; const htab = new Int32Array(HSIZE); const codetab = new Int32Array(HSIZE);`,
                writeLzw.toString(),
                encodeLzwSync.toString(),
                'onmessage = (e) => { const d = e.data; if (d.id < 0) { postMessage({ id: d.id }); return; }',
                '  const out = encodeLzwSync(d.indices, d.min); postMessage({ id: d.id, out }, [out.buffer]); };',
            ].join('\n');
            url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
            for (let i = 0; i < count; i++) workers.push(new Worker(url));
            await Promise.race([
                Promise.all(workers.map((w) => new Promise((res, rej) => {
                    w.onmessage = () => res();
                    w.onerror = (e) => { if (e.preventDefault) e.preventDefault(); rej(new Error('worker failed')); };
                    w.postMessage({ id: -1 });
                }))),
                new Promise((_, rej) => setTimeout(() => rej(new Error('worker timeout')), 2000)),
            ]);
        } catch (e) {
            workers.forEach((w) => w.terminate());
            if (url) URL.revokeObjectURL(url);
            return fallback;
        }
        URL.revokeObjectURL(url);

        const pending = new Map();
        let nextId = 0;
        let rr = 0;
        workers.forEach((w) => {
            w.onmessage = (e) => {
                const p = pending.get(e.data.id);
                if (!p) return;
                pending.delete(e.data.id);
                p.resolve(e.data.out);
            };
            w.onerror = (e) => {
                if (e.preventDefault) e.preventDefault();
                pending.forEach((p) => p.reject(new Error('Encoder crashed')));
                pending.clear();
            };
        });
        return {
            parallel: true,
            encode(indices, min) {
                const id = nextId++;
                return new Promise((resolve, reject) => {
                    pending.set(id, { resolve, reject });
                    workers[rr++ % workers.length].postMessage({ id, indices, min }, [indices.buffer]);
                });
            },
            close() {
                workers.forEach((w) => w.terminate());
                pending.clear();
            },
        };
    }

    // Colors are bucketed to 18-bit (6 bits per channel) for histogram + lookup.
    const BINS = 1 << 18;
    const BIN = (r, g, b) => ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);

    function accumulateHistogram(data, hist, sums) {
        for (let j = 0; j < data.length; j += 4) {
            const k = BIN(data[j], data[j + 1], data[j + 2]);
            hist[k]++;
            sums[k * 3] += data[j];
            sums[k * 3 + 1] += data[j + 1];
            sums[k * 3 + 2] += data[j + 2];
        }
    }

    // Median cut over the histogram bins -> up to maxColors colors.
    function buildPalette(hist, sums, maxColors) {
        const comp = (b, ch) => (ch === 0 ? (b >> 12) & 63 : ch === 1 ? (b >> 6) & 63 : b & 63);
        const bins = [];
        for (let i = 0; i < hist.length; i++) if (hist[i]) bins.push(i);
        if (!bins.length) bins.push(0);

        const makeBox = (arr) => {
            const mins = [63, 63, 63];
            const maxs = [0, 0, 0];
            let count = 0;
            for (const b of arr) {
                for (let ch = 0; ch < 3; ch++) {
                    const v = comp(b, ch);
                    if (v < mins[ch]) mins[ch] = v;
                    if (v > maxs[ch]) maxs[ch] = v;
                }
                count += hist[b];
            }
            const ranges = [maxs[0] - mins[0], maxs[1] - mins[1], maxs[2] - mins[2]];
            const axis = ranges.indexOf(Math.max(...ranges));
            return { arr, count, axis, range: ranges[axis] };
        };

        const boxes = [makeBox(bins)];
        while (boxes.length < maxColors) {
            let best = -1;
            let bestScore = 0;
            for (let i = 0; i < boxes.length; i++) {
                const bx = boxes[i];
                if (bx.arr.length < 2 || bx.range === 0) continue;
                const score = bx.count * bx.range;
                if (score > bestScore) { bestScore = score; best = i; }
            }
            if (best < 0) break;
            const box = boxes[best];
            const ax = box.axis;
            box.arr.sort((a, b) => comp(a, ax) - comp(b, ax));
            const half = box.count / 2;
            let acc = 0;
            let cut = 1;
            for (let i = 0; i < box.arr.length - 1; i++) {
                acc += hist[box.arr[i]];
                cut = i + 1;
                if (acc >= half) break;
            }
            boxes.splice(best, 1, makeBox(box.arr.slice(0, cut)), makeBox(box.arr.slice(cut)));
        }

        const palette = new Uint8Array(256 * 3);
        boxes.forEach((bx, i) => {
            let r = 0, g = 0, b = 0, c = 0;
            for (const k of bx.arr) {
                r += sums[k * 3]; g += sums[k * 3 + 1]; b += sums[k * 3 + 2]; c += hist[k];
            }
            if (!c) c = 1;
            palette[i * 3] = Math.round(r / c);
            palette[i * 3 + 1] = Math.round(g / c);
            palette[i * 3 + 2] = Math.round(b / c);
        });
        return { palette, colors: boxes.length };
    }

    // Nearest palette entry per 18-bit bin, filled lazily (-1 = not yet known).
    function buildLookup(palette, colors) {
        const lut = new Int16Array(BINS).fill(-1);
        const nearest = (k) => {
            const r = (((k >> 12) & 63) << 2) | 2;
            const g = (((k >> 6) & 63) << 2) | 2;
            const b = ((k & 63) << 2) | 2;
            let best = 0;
            let bestD = Infinity;
            for (let i = 0; i < colors; i++) {
                const dr = r - palette[i * 3];
                const dg = g - palette[i * 3 + 1];
                const db = b - palette[i * 3 + 2];
                const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
                if (d < bestD) { bestD = d; best = i; if (d === 0) break; }
            }
            lut[k] = best;
            return best;
        };
        return (r, g, b) => {
            const k = BIN(r, g, b);
            const v = lut[k];
            return v >= 0 ? v : nearest(k);
        };
    }

    // ---------- Video frame grabbing ----------

    function loadVideo(src) {
        return new Promise((resolve, reject) => {
            const v = document.createElement('video');
            v.muted = true;
            v.playsInline = true;
            v.preload = 'auto';
            // Must be in the DOM (and not display:none) for requestVideoFrameCallback.
            v.style.cssText = 'position:fixed;right:0;bottom:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1';
            const fail = (msg) => { clearTimeout(timer); v.remove(); reject(new Error(msg)); };
            const timer = setTimeout(() => fail('Video took too long to load'), 30000);
            v.addEventListener('loadeddata', () => { clearTimeout(timer); resolve(v); }, { once: true });
            v.addEventListener('error', () => fail('Browser could not decode this video'), { once: true });
            v.src = src;
            document.body.appendChild(v);
        });
    }

    function seekTo(v, t) {
        return new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                v.removeEventListener('seeked', finish);
                clearTimeout(timer);
                resolve();
            };
            v.addEventListener('seeked', finish);
            const timer = setTimeout(finish, 4000);
            v.currentTime = t;
        });
    }

    // Calls onFrame(i) with the video showing (approximately) times[i].
    // Fast path: play at `rate` and grab frames as they are presented.
    // Anything the fast path misses (hidden tab, stall, end of file) is
    // finished by exact seeking.
    async function grabFrames(video, times, onFrame, check, rate) {
        let next = 0;
        const canPlayGrab = typeof video.requestVideoFrameCallback === 'function' && !document.hidden && rate > 0;
        if (canPlayGrab && times.length > 2) {
            await seekTo(video, times[0]);
            check();
            next = await new Promise((resolve, reject) => {
                let n = 0;
                let finished = false;
                let lastProgress = performance.now();
                const end = (err) => {
                    if (finished) return;
                    finished = true;
                    clearInterval(watchdog);
                    video.removeEventListener('ended', onEnded);
                    try { video.pause(); } catch (e) { /* noop */ }
                    if (err) reject(err); else resolve(n);
                };
                const onEnded = () => end();
                const cb = (now, meta) => {
                    if (finished) return;
                    try {
                        check();
                        const m = meta.mediaTime;
                        while (n < times.length && times[n] <= m + 0.02) {
                            onFrame(n);
                            n++;
                            lastProgress = performance.now();
                        }
                    } catch (e) { end(e); return; }
                    if (n >= times.length) { end(); return; }
                    video.requestVideoFrameCallback(cb);
                };
                const watchdog = setInterval(() => {
                    if (token_cancelled(check)) end(new Error('Cancelled'));
                    else if (performance.now() - lastProgress > 1500) end();
                }, 300);
                video.addEventListener('ended', onEnded);
                video.requestVideoFrameCallback(cb);
                video.playbackRate = rate;
                const p = video.play();
                if (p && p.catch) p.catch(() => end());
            });
        }
        for (; next < times.length; next++) {
            check();
            await seekTo(video, times[next]);
            onFrame(next);
        }
    }

    function token_cancelled(check) {
        try { check(); return false; } catch (e) { return true; }
    }

    // ---------- Fast path: WebCodecs decode straight from the MP4 ----------
    // Decodes far faster than real time and works in background tabs.

    function demuxMp4(buf) {
        const dv = new DataView(buf);
        const u8 = new Uint8Array(buf);
        const type4 = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
        const children = (s, e) => {
            const out = [];
            let o = s;
            while (o + 8 <= e) {
                let size = dv.getUint32(o);
                let h = 8;
                if (size === 1) { size = dv.getUint32(o + 8) * 4294967296 + dv.getUint32(o + 12); h = 16; }
                else if (size === 0) size = e - o;
                if (size < h || o + size > e) break;
                out.push({ t: type4(o + 4), s: o + h, e: o + size });
                o += size;
            }
            return out;
        };
        const find = (list, t) => list.find((b) => b.t === t);
        const need = (b, what) => { if (!b) throw new Error(`mp4: missing ${what}`); return b; };

        const moov = need(find(children(0, u8.length), 'moov'), 'moov');
        for (const trak of children(moov.s, moov.e).filter((b) => b.t === 'trak')) {
            const tk = children(trak.s, trak.e);
            const mdia = find(tk, 'mdia');
            if (!mdia) continue;
            const md = children(mdia.s, mdia.e);
            const hdlr = find(md, 'hdlr');
            if (!hdlr || type4(hdlr.s + 8) !== 'vide') continue;

            const mdhd = need(find(md, 'mdhd'), 'mdhd');
            const timescale = dv.getUint32(mdhd.s + (u8[mdhd.s] === 1 ? 20 : 12));
            const minf = need(find(md, 'minf'), 'minf');
            const stbl = need(find(children(minf.s, minf.e), 'stbl'), 'stbl');
            const st = children(stbl.s, stbl.e);

            const stsd = need(find(st, 'stsd'), 'stsd');
            const entry = need(children(stsd.s + 8, stsd.e)[0], 'sample entry');
            if (entry.t !== 'avc1' && entry.t !== 'avc3') throw new Error(`mp4: codec ${entry.t}`);
            const avcC = need(find(children(entry.s + 78, entry.e), 'avcC'), 'avcC');
            const desc = u8.slice(avcC.s, avcC.e);
            const hex = (x) => x.toString(16).padStart(2, '0');
            const codec = `avc1.${hex(desc[1])}${hex(desc[2])}${hex(desc[3])}`;
            const width = dv.getUint16(entry.s + 24);
            const height = dv.getUint16(entry.s + 26);

            const stsz = need(find(st, 'stsz'), 'stsz');
            const fixed = dv.getUint32(stsz.s + 4);
            const count = dv.getUint32(stsz.s + 8);
            const sizes = new Uint32Array(count);
            for (let i = 0; i < count; i++) sizes[i] = fixed || dv.getUint32(stsz.s + 12 + i * 4);

            const chunkOffs = [];
            const stco = find(st, 'stco');
            const co64 = find(st, 'co64');
            if (stco) {
                const n = dv.getUint32(stco.s + 4);
                for (let i = 0; i < n; i++) chunkOffs.push(dv.getUint32(stco.s + 8 + i * 4));
            } else {
                need(co64, 'stco');
                const n = dv.getUint32(co64.s + 4);
                for (let i = 0; i < n; i++) chunkOffs.push(dv.getUint32(co64.s + 8 + i * 8) * 4294967296 + dv.getUint32(co64.s + 12 + i * 8));
            }

            const offsets = new Float64Array(count);
            const stsc = need(find(st, 'stsc'), 'stsc');
            const nsc = dv.getUint32(stsc.s + 4);
            let si = 0;
            for (let k = 0; k < nsc; k++) {
                const o = stsc.s + 8 + k * 12;
                const firstChunk = dv.getUint32(o) - 1;
                const perChunk = dv.getUint32(o + 4);
                const endChunk = k + 1 < nsc ? dv.getUint32(o + 12) - 1 : chunkOffs.length;
                for (let c = firstChunk; c < endChunk && si < count; c++) {
                    let off = chunkOffs[c];
                    for (let j = 0; j < perChunk && si < count; j++) { offsets[si] = off; off += sizes[si]; si++; }
                }
            }

            const dts = new Float64Array(count);
            const durs = new Float64Array(count);
            const stts = need(find(st, 'stts'), 'stts');
            let t = 0;
            si = 0;
            for (let k = 0, n = dv.getUint32(stts.s + 4); k < n; k++) {
                const c = dv.getUint32(stts.s + 8 + k * 8);
                const d = dv.getUint32(stts.s + 12 + k * 8);
                for (let j = 0; j < c && si < count; j++) { dts[si] = t; durs[si] = d; t += d; si++; }
            }

            const cts = new Float64Array(count);
            const ctts = find(st, 'ctts');
            if (ctts) {
                si = 0;
                for (let k = 0, n = dv.getUint32(ctts.s + 4); k < n; k++) {
                    const c = dv.getUint32(ctts.s + 8 + k * 8);
                    const off = dv.getInt32(ctts.s + 12 + k * 8);
                    for (let j = 0; j < c && si < count; j++) cts[si++] = off;
                }
            }

            const stss = find(st, 'stss');
            const key = new Uint8Array(count).fill(stss ? 0 : 1);
            if (stss) {
                for (let k = 0, n = dv.getUint32(stss.s + 4); k < n; k++) key[dv.getUint32(stss.s + 8 + k * 4) - 1] = 1;
            }

            let shift = 0; // edit list: where presentation time 0 starts in media time
            const edts = find(tk, 'edts');
            const elst = edts && find(children(edts.s, edts.e), 'elst');
            if (elst) {
                const v1 = u8[elst.s] === 1;
                let o = elst.s + 8;
                for (let k = 0, n = dv.getUint32(elst.s + 4); k < n; k++) {
                    const mt = v1 ? dv.getInt32(o + 8) * 4294967296 + dv.getUint32(o + 12) : dv.getInt32(o + 4);
                    o += v1 ? 20 : 12;
                    if (mt >= 0) { shift = mt; break; }
                }
            }

            const us = 1e6 / timescale;
            const samples = [];
            for (let i = 0; i < count; i++) {
                samples.push({
                    offset: offsets[i], size: sizes[i], key: key[i] === 1,
                    pts: Math.round((dts[i] + cts[i] - shift) * us), dur: Math.round(durs[i] * us),
                });
            }
            return { codec, desc, width, height, samples, u8 };
        }
        throw new Error('mp4: no video track');
    }

    // Calls onFrame(i, frame) for each target time; throws before the first
    // onFrame if this browser/file can't take the fast path.
    async function decodeGrab(buf, times, onFrame, check) {
        if (typeof VideoDecoder !== 'function' || typeof EncodedVideoChunk !== 'function') throw new Error('no WebCodecs');
        const mp4 = demuxMp4(buf);
        const config = { codec: mp4.codec, description: mp4.desc, codedWidth: mp4.width, codedHeight: mp4.height };
        const sup = await VideoDecoder.isConfigSupported(config);
        if (!sup || !sup.supported) throw new Error(`decoder does not support ${mp4.codec}`);

        const S = mp4.samples;
        const N = times.length;
        const startUs = times[0] * 1e6;
        const endUs = times[N - 1] * 1e6;
        let first = 0;
        for (let i = 0; i < S.length; i++) if (S[i].key && S[i].pts <= startUs + 1000) first = i;
        const halfUs = (S[first] && S[first].dur ? S[first].dur : 33333) / 2;

        let n = 0;
        let held = null;
        let err = null;
        const dec = new VideoDecoder({
            output: (frame) => {
                try {
                    while (!err && n < N && times[n] * 1e6 < frame.timestamp + halfUs) { onFrame(n, frame); n++; }
                } catch (e) { err = err || e; }
                if (held) held.close();
                held = frame;
            },
            error: (e) => { err = err || e; },
        });
        try {
            dec.configure(config);
            for (let i = first; i < S.length && n < N; i++) {
                const s = S[i];
                if (i > first && s.key && s.pts > endUs + halfUs) break;
                if (err) throw err;
                check();
                dec.decode(new EncodedVideoChunk({
                    type: s.key ? 'key' : 'delta', timestamp: s.pts, duration: s.dur,
                    data: mp4.u8.subarray(s.offset, s.offset + s.size),
                }));
                if (dec.decodeQueueSize > 12) {
                    await new Promise((r) => {
                        dec.addEventListener('dequeue', r, { once: true });
                        setTimeout(r, 30);
                    });
                }
            }
            await dec.flush();
            if (err) throw err;
            while (n < N && held) { check(); onFrame(n, held); n++; }
            if (n < N) throw new Error('decode produced no frames');
        } finally {
            if (held) held.close();
            try { dec.close(); } catch (e) { /* noop */ }
        }
    }

    // Turns a loaded <video> (and optionally its MP4 bytes) into GIF bytes.
    async function makeGif(video, opts, hooks) {
        const { start, end, fps, size } = opts;
        const q = QUALITY[opts.quality] || QUALITY.balanced;
        const { check, progress } = hooks;
        const pool = await (hooks.pool || createEncoderPool());
        try {
            const dur = video.duration;
            const frameCount = Math.min(MAX_GIF_FRAMES, Math.max(1, Math.floor((end - start) * fps + 1e-6)));
            const vw = video.videoWidth;
            const vh = video.videoHeight;
            if (!vw || !vh) throw new Error('Video has no picture');
            const scale = size ? Math.min(1, size / Math.max(vw, vh)) : 1;
            const w = Math.max(2, Math.round(vw * scale));
            const h = Math.max(2, Math.round(vh * scale));

            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high'; // proper downscaling, less aliasing
            const lastT = Math.max(0, (isFinite(dur) ? dur : end) - 0.001);
            const times = [];
            for (let i = 0; i < frameCount; i++) times.push(Math.min(start + i / fps, lastT));

            // Pass 1: sample frames for one shared palette (no flicker).
            const hist = new Uint32Array(BINS);
            const sums = new Float64Array(BINS * 3);
            const samples = Math.min(PALETTE_SAMPLES, frameCount);
            for (let s = 0; s < samples; s++) {
                check();
                const i = samples === 1 ? 0 : Math.round((s * (frameCount - 1)) / (samples - 1));
                await seekTo(video, times[i]);
                ctx.drawImage(video, 0, 0, w, h);
                accumulateHistogram(ctx.getImageData(0, 0, w, h).data, hist, sums);
                progress('Building palette…', 0.3 + (0.06 * (s + 1)) / samples);
            }
            const { palette, colors } = buildPalette(hist, sums, q.colors - 1); // last slot = transparent
            const lookup = buildLookup(palette, colors);
            let palBits = 1;
            while ((1 << palBits) < colors + 1) palBits++;
            const palSize = 1 << palBits;
            const trans = palSize - 1;
            const minCode = Math.max(2, palBits);
            const thrSq = q.threshold * q.threshold * 9;

            // Pass 2: capture, diff against what's already on screen, crop, encode.
            const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
            const dith = new Int8Array(w * h);
            if (q.dither) {
                for (let y = 0, p = 0; y < h; y++) {
                    for (let x = 0; x < w; x++, p++) dith[p] = Math.round(((BAYER[(y & 3) * 4 + (x & 3)] - 7.5) / 16) * q.dither);
                }
            }
            const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
            const mapPx = (r, g, b, p) => {
                const o = dith[p];
                return o ? lookup(clamp(r + o), clamp(g + o), clamp(b + o)) : lookup(r, g, b);
            };
            const shown = new Uint8Array(w * h); // palette index currently displayed per pixel
            const cur = new Uint8Array(w * h);
            const frames = [];
            let last = null;
            const delayOf = (i) => Math.round(((i + 1) * 100) / fps) - Math.round((i * 100) / fps);

            const onFrame = (i, src) => {
                ctx.drawImage(src || video, 0, 0, w, h);
                const d = ctx.getImageData(0, 0, w, h).data;
                let minX = w, minY = h, maxX = -1, maxY = -1;
                if (!last) {
                    for (let p = 0, j = 0; p < cur.length; p++, j += 4) cur[p] = mapPx(d[j], d[j + 1], d[j + 2], p);
                    shown.set(cur);
                    minX = 0; minY = 0; maxX = w - 1; maxY = h - 1;
                } else {
                    for (let y = 0, p = 0, j = 0; y < h; y++) {
                        let rowHit = false;
                        for (let x = 0; x < w; x++, p++, j += 4) {
                            const r = d[j], g = d[j + 1], b = d[j + 2];
                            const s = shown[p] * 3;
                            const dr = r - palette[s], dg = g - palette[s + 1], db = b - palette[s + 2];
                            if (2 * dr * dr + 4 * dg * dg + 3 * db * db <= thrSq) { cur[p] = trans; continue; }
                            const ni = mapPx(r, g, b, p);
                            if (ni === shown[p]) { cur[p] = trans; continue; }
                            cur[p] = ni;
                            shown[p] = ni;
                            if (x < minX) minX = x;
                            if (x > maxX) maxX = x;
                            rowHit = true;
                        }
                        if (rowHit) { if (y < minY) minY = y; maxY = y; }
                    }
                }
                progress(`Capturing frame ${i + 1}/${frameCount}`, 0.36 + (0.5 * (i + 1)) / frameCount);
                if (maxX < 0) { last.delay += delayOf(i); return; } // nothing changed: extend previous frame
                const fw = maxX - minX + 1;
                const fh = maxY - minY + 1;
                const sub = new Uint8Array(fw * fh);
                for (let y = 0; y < fh; y++) {
                    const o = (minY + y) * w + minX;
                    sub.set(cur.subarray(o, o + fw), y * fw);
                }
                last = { x: minX, y: minY, w: fw, h: fh, delay: delayOf(i), data: pool.encode(sub, minCode) };
                frames.push(last);
            };

            let method = 'webcodecs';
            try {
                if (!opts.buffer) throw new Error('no buffer');
                await decodeGrab(opts.buffer, times, onFrame, check);
            } catch (e) {
                if (e && e.message === 'Cancelled') throw e;
                frames.length = 0; // start over with the <video> element
                last = null;
                const rate = pool.parallel ? Math.max(1, Math.min(4, Math.floor(48 / fps))) : 1;
                method = rate > 1 && typeof video.requestVideoFrameCallback === 'function' && !document.hidden ? 'playback' : 'seek';
                if (hooks.onFallback) hooks.onFallback(e);
                await grabFrames(video, times, onFrame, check, rate);
            }

            let doneCount = 0;
            const datas = await Promise.all(frames.map((f) => f.data.then((d) => {
                doneCount++;
                progress(`Compressing ${doneCount}/${frames.length}…`, 0.86 + (0.13 * doneCount) / frames.length);
                return d;
            })));
            check();

            let total = 1024 + palSize * 3;
            datas.forEach((d) => { total += d.length + 20; });
            const out = new ByteWriter(total);
            out.str('GIF89a');
            out.u16(w);
            out.u16(h);
            out.byte(0xF0 | (palBits - 1)); // global color table
            out.byte(0);
            out.byte(0);
            out.bytes(palette.subarray(0, palSize * 3));
            out.bytes([0x21, 0xFF, 0x0B]);
            out.str('NETSCAPE2.0');
            out.bytes([0x03, 0x01, 0x00, 0x00, 0x00]); // loop forever
            frames.forEach((f, k) => {
                out.bytes([0x21, 0xF9, 0x04, 0x05]); // disposal: keep, transparency on
                out.u16(Math.max(2, f.delay));
                out.byte(trans);
                out.byte(0);
                out.byte(0x2C);
                out.u16(f.x);
                out.u16(f.y);
                out.u16(f.w);
                out.u16(f.h);
                out.byte(0);
                out.bytes(datas[k]);
            });
            out.byte(0x3B);
            return { blob: new Blob([out.result()], { type: 'image/gif' }), w, h, frames: frameCount, stored: frames.length, parallel: pool.parallel, method };
        } finally {
            pool.close();
        }
    }

    function resolveTrim(trim, dur) {
        let start = 0;
        let end = dur;
        if (trim.kind === 'first') end = Math.min(dur, trim.secs);
        else if (trim.kind === 'last') start = Math.max(0, dur - trim.secs);
        else if (trim.kind === 'range') {
            start = Math.max(0, Math.min(trim.start, dur));
            end = Math.max(start, Math.min(trim.end, dur));
        }
        if (end - start > MAX_GIF_SECONDS) end = start + MAX_GIF_SECONDS;
        if (end - start < 0.1) throw new Error('Trim range is empty');
        return [start, end];
    }

    function formatBytes(n) {
        if (n < 1024) return `${n} B`;
        if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`;
        return `${(n / 1048576).toFixed(1)} MB`;
    }

    function fmtSec(s) {
        return `${(Math.round(s * 10) / 10).toString()}s`;
    }

    function saveBlob(blob, name) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    // Plain fetch streams fastest; GM_xmlhttpRequest is the fallback if CORS/CSP refuses.
    async function fetchVideoBlob(url, onProgress, token) {
        try {
            const ctrl = new AbortController();
            token.onAbort = () => ctrl.abort();
            const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit' });
            if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
            const total = +res.headers.get('content-length') || 0;
            const reader = res.body.getReader();
            const chunks = [];
            let loaded = 0;
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                chunks.push(value);
                loaded += value.length;
                onProgress(total ? loaded / total : -1, loaded);
            }
            token.onAbort = null;
            return new Blob(chunks, { type: 'video/mp4' });
        } catch (e) {
            token.onAbort = null;
            if (token.cancelled) throw new Error('Cancelled');
            const buf = await fetchBinary(url, onProgress, token);
            token.onAbort = null;
            return new Blob([buf], { type: 'video/mp4' });
        }
    }

    // ---------- Progress toast ----------

    function createToast(title, onCancel) {
        let host = document.getElementById(TOASTS_ID);
        if (!host) {
            host = document.createElement('div');
            host.id = TOASTS_ID;
            Object.assign(host.style, {
                position: 'fixed', left: '20px', bottom: '20px', zIndex: '2147483647',
                display: 'flex', flexDirection: 'column', gap: '8px', pointerEvents: 'none',
            });
            document.body.appendChild(host);
        }
        const dark = isDarkTheme();
        const el = document.createElement('div');
        Object.assign(el.style, {
            pointerEvents: 'auto', width: '300px', padding: '12px 14px', borderRadius: '12px',
            background: dark ? 'rgb(21, 32, 43)' : 'rgb(255, 255, 255)',
            color: dark ? 'rgb(231, 233, 234)' : 'rgb(15, 20, 25)',
            border: dark ? '1px solid rgb(47, 51, 54)' : '1px solid rgb(207, 217, 222)',
            boxShadow: '0 8px 28px rgba(0,0,0,0.35)',
            fontFamily: 'TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            fontSize: '14px',
        });

        const head = document.createElement('div');
        head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:700';
        const titleEl = document.createElement('span');
        titleEl.textContent = title;
        titleEl.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Cancel';
        btn.style.cssText = 'background:transparent;border:none;color:rgb(29,155,240);cursor:pointer;font:inherit;font-weight:600;padding:0';
        head.append(titleEl, btn);

        const msg = document.createElement('div');
        msg.style.cssText = `margin-top:6px;font-size:13px;color:${dark ? 'rgb(139,152,165)' : 'rgb(83,100,113)'}`;

        const bar = document.createElement('div');
        bar.style.cssText = `margin-top:8px;height:4px;border-radius:2px;overflow:hidden;background:${dark ? 'rgb(47,51,54)' : 'rgb(239,243,244)'}`;
        const fill = document.createElement('div');
        fill.style.cssText = 'height:100%;width:0%;background:rgb(29,155,240);transition:width 0.15s';
        bar.appendChild(fill);

        el.append(head, msg, bar);
        host.appendChild(el);

        let closed = false;
        const dismiss = (delay) => setTimeout(() => { closed = true; el.remove(); }, delay);
        btn.addEventListener('click', () => {
            if (btn.textContent === 'Close') { dismiss(0); return; }
            onCancel();
        });

        return {
            set(text, frac) {
                if (closed) return;
                msg.textContent = text;
                if (frac >= 0) fill.style.width = `${Math.min(100, Math.round(frac * 100))}%`;
            },
            done(text) {
                msg.textContent = text;
                fill.style.width = '100%';
                fill.style.background = 'rgb(0,186,124)';
                btn.textContent = 'Close';
                dismiss(6000);
            },
            fail(text) {
                msg.textContent = text;
                fill.style.background = 'rgb(244,33,46)';
                btn.textContent = 'Close';
                dismiss(8000);
            },
        };
    }

    // ---------- GIF job ----------

    async function runGifJob(tweetUrl, trim) {
        const settings = loadSettings();
        const info = parseTweetInfo(tweetUrl) || { user: 'tweet', id: Date.now() };
        const token = { cancelled: false, onAbort: null };
        const toast = createToast(`GIF · @${info.user}`, () => {
            token.cancelled = true;
            if (token.onAbort) token.onAbort();
        });
        const check = () => { if (token.cancelled) throw new Error('Cancelled'); };
        const started = performance.now();

        let blobUrl = null;
        let video = null;
        let poolReady = null;
        try {
            toast.set('Finding video…', 0.02);
            const tweet = await getTweetCached(tweetUrl);
            const vinfo = pickVideo(tweet);
            if (!vinfo || !vinfo.url) throw new Error('No video in this post');
            check();

            poolReady = createEncoderPool(); // spin up workers while downloading
            const src = pickVariantFor(vinfo, settings.size);
            const blob = await fetchVideoBlob(src, (f, loaded) => {
                if (f >= 0) toast.set(`Downloading video… ${Math.round(f * 100)}%`, 0.02 + f * 0.22);
                else toast.set(`Downloading video… ${formatBytes(loaded)}`, -1);
            }, token);
            check();

            const buffer = await blob.arrayBuffer();
            blobUrl = URL.createObjectURL(blob);
            toast.set('Loading video…', 0.26);
            video = await loadVideo(blobUrl);
            check();

            const dur = isFinite(video.duration) && video.duration > 0 ? video.duration : (vinfo.duration || 0);
            if (!dur) throw new Error('Could not read video length');
            const [start, end] = resolveTrim(trim, dur);

            const res = await makeGif(video, {
                start, end, fps: settings.fps, size: settings.size, quality: settings.quality, buffer,
            }, { check, progress: (t, f) => toast.set(t, f), pool: poolReady });
            poolReady = null;

            const name = `twitter-${info.user}-${info.id}-${start.toFixed(1)}-${end.toFixed(1)}s.gif`;
            saveBlob(res.blob, name);
            const secs = ((performance.now() - started) / 1000).toFixed(1);
            toast.done(`Saved ${res.w}×${res.h} · ${fmtSec(end - start)} · ${formatBytes(res.blob.size)} · took ${secs}s`);
        } catch (e) {
            toast.fail(e && e.message ? e.message : 'GIF failed');
        } finally {
            if (poolReady) poolReady.then((p) => p.close());
            if (video) {
                try { video.pause(); video.removeAttribute('src'); video.load(); } catch (e) { /* noop */ }
                video.remove();
            }
            if (blobUrl) URL.revokeObjectURL(blobUrl);
        }
    }

    // ---------- Actions ----------

    async function actionCopyLink(tweetUrl, setStatus) {
        setStatus('Copying…');
        const ok = await copyToClipboard(toFixupUrl(tweetUrl));
        setStatus(ok ? 'Copied!' : 'Copy failed');
    }

    async function actionDownloadVideo(tweetUrl, setStatus) {
        setStatus('Finding video…');
        const tweet = await getTweetCached(tweetUrl);
        const video = pickVideo(tweet);
        if (!video || !video.url) throw new Error('No video in tweet');
        const info = parseTweetInfo(tweetUrl);
        const name = `twitter-${info.user}-${info.id}.mp4`;
        if (typeof GM_download === 'function') {
            GM_download({
                url: video.url,
                name,
                saveAs: true,
                onerror: () => window.open(video.url, '_blank'),
            });
        } else {
            window.open(video.url, '_blank');
        }
        setStatus('Downloading…');
    }

    // ---------- Menu ----------

    function isDarkTheme() {
        try {
            const bg = getComputedStyle(document.body).backgroundColor || '';
            const m = bg.match(/\d+/g);
            if (!m || m.length < 3) return true;
            const [r, g, b] = m.map(Number);
            const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            return luma < 0.5;
        } catch (e) {
            return true;
        }
    }

    function closeMenu() {
        const existing = document.getElementById(MENU_ID);
        if (existing) existing.remove();
        document.removeEventListener('click', onDocumentClick, true);
        document.removeEventListener('keydown', onDocumentKey, true);
        window.removeEventListener('resize', closeMenu, true);
        window.removeEventListener('scroll', onWindowScroll, true);
    }

    function onDocumentClick(e) {
        const menu = document.getElementById(MENU_ID);
        if (menu && menu.contains(e.target)) return;
        closeMenu();
    }

    function onDocumentKey(e) {
        if (e.key === 'Escape') closeMenu();
    }

    function onWindowScroll(e) {
        const menu = document.getElementById(MENU_ID);
        if (menu && e.target instanceof Node && menu.contains(e.target)) return;
        closeMenu();
    }

    function keepMenuInViewport(menu) {
        const r = menu.getBoundingClientRect();
        if (r.right > window.innerWidth - 8) {
            menu.style.left = `${Math.round(Math.max(8, window.innerWidth - r.width - 8))}px`;
        }
        if (r.bottom > window.innerHeight - 8) {
            menu.style.top = `${Math.round(Math.max(8, window.innerHeight - r.height - 8))}px`;
        }
    }

    function buildGifPanel(tweetUrl, dark, menu) {
        const settings = loadSettings();
        const accent = 'rgb(29, 155, 240)';
        const muted = dark ? 'rgb(139, 152, 165)' : 'rgb(83, 100, 113)';
        const chipBorder = dark ? 'rgb(61, 65, 69)' : 'rgb(207, 217, 222)';

        const panel = document.createElement('div');
        Object.assign(panel.style, {
            padding: '2px 16px 12px 30px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px',
        });
        panel.addEventListener('click', (e) => e.stopPropagation());
        panel.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });

        const setActive = (b, on) => {
            b.style.background = on ? accent : 'transparent';
            b.style.color = on ? '#fff' : 'inherit';
            b.style.borderColor = on ? accent : chipBorder;
        };
        const chip = (label, onClick, title) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = label;
            if (title) b.title = title;
            b.style.cssText = `font:inherit;font-weight:600;padding:5px 10px;border-radius:9999px;border:1px solid ${chipBorder};background:transparent;color:inherit;cursor:pointer;transition:background-color 0.1s,opacity 0.1s`;
            b.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!b.disabled) onClick(b);
            });
            return b;
        };
        const disable = (b, off) => {
            b.disabled = off;
            b.style.opacity = off ? '0.35' : '1';
            b.style.cursor = off ? 'default' : 'pointer';
        };
        const row = (labelText, children) => {
            const r = document.createElement('div');
            r.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px';
            if (labelText) {
                const l = document.createElement('span');
                l.textContent = labelText;
                l.style.cssText = `width:50px;color:${muted};font-size:12px`;
                r.appendChild(l);
            }
            children.forEach((c) => r.appendChild(c));
            return r;
        };

        const infoEl = document.createElement('div');
        infoEl.style.cssText = `color:${muted};font-size:12px`;
        infoEl.textContent = 'Checking video…';

        const go = (trim) => {
            closeMenu();
            runGifJob(tweetUrl, trim);
        };

        // Quick trims: one click converts + downloads.
        const trims = [
            { label: 'First 3s', trim: { kind: 'first', secs: 3 }, need: 3 },
            { label: 'First 5s', trim: { kind: 'first', secs: 5 }, need: 5 },
            { label: 'First 10s', trim: { kind: 'first', secs: 10 }, need: 10 },
            { label: 'Last 5s', trim: { kind: 'last', secs: 5 }, need: 5 },
            { label: 'Full', trim: { kind: 'full' }, need: 0, title: `Whole video (max ${MAX_GIF_SECONDS}s)` },
        ];
        const trimChips = trims.map((t) => {
            const b = chip(t.label, () => go(t.trim), t.title || 'Convert and download');
            b.style.borderColor = accent;
            b.style.color = accent;
            return b;
        });

        // Custom range
        const numInput = (ph) => {
            const i = document.createElement('input');
            i.type = 'number';
            i.min = '0';
            i.step = '0.1';
            i.placeholder = ph;
            i.style.cssText = `width:52px;font:inherit;padding:4px 6px;border-radius:8px;border:1px solid ${chipBorder};background:transparent;color:inherit`;
            return i;
        };
        const startIn = numInput('start');
        const endIn = numInput('end');
        const dash = document.createElement('span');
        dash.textContent = '–';
        const goCustom = () => {
            const s = parseFloat(startIn.value || '0');
            const e = parseFloat(endIn.value);
            if (!isFinite(s) || !isFinite(e) || e <= s) {
                endIn.style.borderColor = 'rgb(244, 33, 46)';
                return;
            }
            go({ kind: 'range', start: s, end: e });
        };
        const customBtn = chip('Make GIF', goCustom);
        setActive(customBtn, true);
        [startIn, endIn].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') goCustom(); }));

        // Size + FPS toggles (remembered)
        const sizes = [[320, '320'], [480, '480'], [640, '640'], [0, 'Max']];
        const sizeChips = sizes.map(([val, label]) => {
            const b = chip(label, () => {
                settings.size = val;
                saveSettings(settings);
                sizeChips.forEach((c, i) => setActive(c, sizes[i][0] === val));
            }, val ? `Longest side ${val}px` : 'Original resolution (large files)');
            setActive(b, settings.size === val);
            return b;
        });
        const fpsList = [10, 15, 24];
        const fpsChips = fpsList.map((val) => {
            const b = chip(String(val), () => {
                settings.fps = val;
                saveSettings(settings);
                fpsChips.forEach((c, i) => setActive(c, fpsList[i] === val));
            }, `${val} frames per second`);
            setActive(b, settings.fps === val);
            return b;
        });

        const qList = [
            ['small', 'Small', '256 colors, dithered, reuses near-identical pixels'],
            ['balanced', 'Balanced', '256 colors, dithered gradients, good size/quality trade-off'],
            ['high', 'High', '256 colors, redraws subtle changes (biggest file)'],
        ];
        const qChips = qList.map(([val, label, tip]) => {
            const b = chip(label, () => {
                settings.quality = val;
                saveSettings(settings);
                qChips.forEach((c, i) => setActive(c, qList[i][0] === val));
            }, tip);
            setActive(b, settings.quality === val);
            return b;
        });

        panel.append(
            infoEl,
            row('', trimChips),
            row('Trim', [startIn, dash, endIn, customBtn]),
            row('Size', sizeChips),
            row('FPS', fpsChips),
            row('Quality', qChips),
        );

        getTweetCached(tweetUrl).then((tweet) => {
            const v = pickVideo(tweet);
            if (!v || !v.url) {
                infoEl.textContent = 'No video in this post';
                trimChips.concat([customBtn]).forEach((b) => disable(b, true));
                return;
            }
            const dur = v.duration || 0;
            if (dur) {
                infoEl.textContent = `Video ${fmtSec(dur)} · pick a trim to convert & download`;
                endIn.placeholder = fmtSec(dur).replace('s', '');
                trims.forEach((t, i) => {
                    // "First 10s" on a 6s clip is just "Full" - hide the duplicates.
                    if (t.need && t.need >= dur) disable(trimChips[i], true);
                });
            } else {
                infoEl.textContent = 'Pick a trim to convert & download';
            }
        }).catch((e) => {
            infoEl.textContent = `Couldn't load post: ${e && e.message ? e.message : 'error'}`;
        }).finally(() => keepMenuInViewport(menu));

        return panel;
    }

    function openMenu(anchor, tweetUrl) {
        closeMenu();

        const dark = isDarkTheme();
        const rect = anchor.getBoundingClientRect();
        const menu = document.createElement('div');
        menu.id = MENU_ID;
        menu.setAttribute('role', 'menu');
        Object.assign(menu.style, {
            position: 'fixed',
            top: `${Math.round(rect.bottom + 6)}px`,
            left: `${Math.round(Math.max(8, rect.left - 100))}px`,
            zIndex: '2147483647',
            minWidth: '220px',
            maxWidth: '340px',
            padding: '6px 0',
            borderRadius: '12px',
            boxShadow: '0 8px 28px rgba(0,0,0,0.35)',
            background: dark ? 'rgb(21, 32, 43)' : 'rgb(255, 255, 255)',
            color: dark ? 'rgb(231, 233, 234)' : 'rgb(15, 20, 25)',
            border: dark ? '1px solid rgb(47, 51, 54)' : '1px solid rgb(207, 217, 222)',
            fontFamily: 'TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
            fontSize: '15px',
            lineHeight: '1.2',
        });

        const items = [
            { label: 'Copy fixup link',    icon: ICONS.link,     run: actionCopyLink },
            { label: 'Download as video',  icon: ICONS.download, run: actionDownloadVideo },
            { label: 'Convert to GIF',     icon: ICONS.gif,      panel: buildGifPanel },
        ];

        items.forEach(({ label, icon, run, panel }) => {
            const item = document.createElement('div');
            item.setAttribute('role', 'menuitem');
            item.tabIndex = 0;
            Object.assign(item.style, {
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                padding: '10px 16px',
                cursor: 'pointer',
                userSelect: 'none',
                transition: 'background-color 0.1s',
            });

            const iconEl = document.createElement('span');
            iconEl.style.cssText = 'display:inline-flex;align-items:center;color:currentColor;flex:none';
            iconEl.innerHTML = icon;

            const labelEl = document.createElement('span');
            labelEl.textContent = label;
            labelEl.style.flex = '1';

            item.appendChild(iconEl);
            item.appendChild(labelEl);

            const hoverBg = dark ? 'rgba(239,243,244,0.06)' : 'rgba(15,20,25,0.06)';
            item.addEventListener('mouseenter', () => { item.style.backgroundColor = hoverBg; });
            item.addEventListener('mouseleave', () => { item.style.backgroundColor = 'transparent'; });

            menu.appendChild(item);

            if (panel) {
                const caret = document.createElement('span');
                caret.textContent = '▾';
                caret.style.cssText = 'opacity:0.6;font-size:12px';
                item.appendChild(caret);
                let panelEl = null;
                const toggle = () => {
                    if (panelEl) {
                        panelEl.remove();
                        panelEl = null;
                        caret.textContent = '▾';
                        return;
                    }
                    panelEl = panel(tweetUrl, dark, menu);
                    item.after(panelEl);
                    caret.textContent = '▴';
                    menu.style.width = '320px';
                    keepMenuInViewport(menu);
                };
                item.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    toggle();
                });
                item.addEventListener('keydown', (ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); }
                });
                return;
            }

            const setStatus = (msg) => { labelEl.textContent = msg; };
            const restore = () => { labelEl.textContent = label; };

            item.addEventListener('click', async (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                if (item.dataset.busy === '1') return;
                item.dataset.busy = '1';
                item.style.opacity = '0.75';
                try {
                    await run(tweetUrl, setStatus);
                    setTimeout(closeMenu, 700);
                } catch (e) {
                    setStatus(e && e.message ? e.message : 'Failed');
                    setTimeout(() => {
                        restore();
                        item.style.opacity = '1';
                        delete item.dataset.busy;
                    }, 1800);
                }
            });
        });

        document.body.appendChild(menu);
        keepMenuInViewport(menu);

        // Register outside-close handlers after this click has finished bubbling.
        setTimeout(() => {
            document.addEventListener('click', onDocumentClick, true);
            document.addEventListener('keydown', onDocumentKey, true);
            window.addEventListener('resize', closeMenu, true);
            window.addEventListener('scroll', onWindowScroll, true);
        }, 0);
    }

    // ---------- Button ----------

    function createShareButton() {
        const wrapper = document.createElement('div');
        wrapper.setAttribute(BUTTON_MARKER, '');
        wrapper.style.display = 'inline-flex';
        wrapper.style.alignItems = 'center';
        wrapper.style.marginLeft = '4px';

        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-haspopup', 'true');
        button.setAttribute('aria-label', 'Fixup share menu');
        button.title = 'Fixup: copy link, download video, or convert to GIF';
        button.style.cssText = [
            'background: transparent',
            'border: none',
            'cursor: pointer',
            'color: rgb(113, 118, 123)',
            'padding: 6px',
            'border-radius: 9999px',
            'display: inline-flex',
            'align-items: center',
            'justify-content: center',
            'transition: background-color 0.15s, color 0.15s',
        ].join(';');
        button.innerHTML = ICONS.share;

        button.addEventListener('mouseenter', () => {
            button.style.color = 'rgb(29, 155, 240)';
            button.style.backgroundColor = 'rgba(29, 155, 240, 0.1)';
        });
        button.addEventListener('mouseleave', () => {
            button.style.color = 'rgb(113, 118, 123)';
            button.style.backgroundColor = 'transparent';
        });

        wrapper.appendChild(button);
        return { wrapper, button };
    }

    function addButtonToTweet(article) {
        if (article.querySelector(`[${BUTTON_MARKER}]`)) return;

        const actionBar = article.querySelector('div[role="group"][id^="id__"]')
            || article.querySelector('div[role="group"]');
        if (!actionBar) return;

        const url = getTweetStatusUrl(article);
        if (!url) return;

        const { wrapper, button } = createShareButton();

        button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();

            const open = document.getElementById(MENU_ID);
            if (open && open.dataset.owner === button.dataset.owner) {
                closeMenu();
                return;
            }

            const owner = `owner-${Math.random().toString(36).slice(2)}`;
            button.dataset.owner = owner;
            openMenu(button, url);
            const menu = document.getElementById(MENU_ID);
            if (menu) menu.dataset.owner = owner;
        });

        actionBar.appendChild(wrapper);
    }

    // ---------- Scanning ----------

    function scan(root) {
        const scope = root && root.querySelectorAll ? root : document;
        const articles = scope.querySelectorAll('article[data-testid="tweet"]');
        articles.forEach(addButtonToTweet);
        if (root instanceof Element && root.matches && root.matches('article[data-testid="tweet"]')) {
            addButtonToTweet(root);
        }
    }

    const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            for (const node of mutation.addedNodes) {
                if (node.nodeType === 1) scan(node);
            }
        }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    scan(document);
})();
