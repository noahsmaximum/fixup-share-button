// ==UserScript==
// @name         Twitter/X Fixup Share Button
// @namespace    https://github.com/games906/fixup-share-button
// @version      1.2.0
// @description  Adds a dropdown share button to Twitter/X posts: copy a fixupx.com/fxtwitter.com link, download the tweet's video, or convert it to a GIF.
// @author       games906
// @match        https://twitter.com/*
// @match        https://x.com/*
// @match        https://mobile.twitter.com/*
// @match        https://mobile.x.com/*
// @grant        GM_setClipboard
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        GM_openInTab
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

    // ---------- Actions ----------

    async function actionCopyLink(tweetUrl, setStatus) {
        setStatus('Copying…');
        const ok = await copyToClipboard(toFixupUrl(tweetUrl));
        setStatus(ok ? 'Copied!' : 'Copy failed');
    }

    async function actionDownloadVideo(tweetUrl, setStatus) {
        setStatus('Finding video…');
        const tweet = await fetchTweet(tweetUrl);
        const video = pickVideo(tweet);
        if (!video || !video.url) throw new Error('No video in tweet');
        const info = parseTweetInfo(tweetUrl);
        const name = `twitter-${info.user}-${info.id}.mp4`;
        if (typeof GM_download === 'function') {
            setStatus('Downloading…');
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

    async function actionConvertToGif(tweetUrl, setStatus) {
        setStatus('Finding video…');
        const tweet = await fetchTweet(tweetUrl);
        const video = pickVideo(tweet);
        if (!video || !video.url) throw new Error('No video in tweet');
        const target = `https://ezgif.com/video-to-gif?url=${encodeURIComponent(video.url)}`;
        if (typeof GM_openInTab === 'function') {
            GM_openInTab(target, { active: true, insert: true });
        } else {
            window.open(target, '_blank');
        }
        setStatus('Opened ezgif');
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
        window.removeEventListener('scroll', closeMenu, true);
    }

    function onDocumentClick(e) {
        const menu = document.getElementById(MENU_ID);
        if (menu && menu.contains(e.target)) return;
        closeMenu();
    }

    function onDocumentKey(e) {
        if (e.key === 'Escape') closeMenu();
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
            { label: 'Convert to GIF',     icon: ICONS.gif,      run: actionConvertToGif },
        ];

        items.forEach(({ label, icon, run }) => {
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
            labelEl.dataset.label = '1';

            item.appendChild(iconEl);
            item.appendChild(labelEl);

            const hoverBg = dark ? 'rgba(239,243,244,0.06)' : 'rgba(15,20,25,0.06)';
            item.addEventListener('mouseenter', () => { item.style.backgroundColor = hoverBg; });
            item.addEventListener('mouseleave', () => { item.style.backgroundColor = 'transparent'; });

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

            menu.appendChild(item);
        });

        document.body.appendChild(menu);

        // Keep the menu inside the viewport horizontally.
        const menuRect = menu.getBoundingClientRect();
        if (menuRect.right > window.innerWidth - 8) {
            menu.style.left = `${Math.round(window.innerWidth - menuRect.width - 8)}px`;
        }

        // Register outside-close handlers after this click has finished bubbling.
        setTimeout(() => {
            document.addEventListener('click', onDocumentClick, true);
            document.addEventListener('keydown', onDocumentKey, true);
            window.addEventListener('resize', closeMenu, true);
            window.addEventListener('scroll', closeMenu, true);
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

            // Toggle: if the menu is already anchored to this button, close it.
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
