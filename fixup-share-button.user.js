// ==UserScript==
// @name         Twitter/X Fixup Share Button
// @namespace    https://github.com/games906/fixup-share-button
// @version      1.1.0
// @description  Adds a share button to Twitter/X posts that copies a fixupx.com link to the clipboard for better embeds.
// @author       games906
// @match        https://twitter.com/*
// @match        https://x.com/*
// @match        https://mobile.twitter.com/*
// @match        https://mobile.x.com/*
// @grant        GM_setClipboard
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    const BUTTON_MARKER = 'data-fixup-share-button';
    const ICON_SVG = `
        <svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="currentColor">
            <path d="M16.5 8H14v2h2.5a3 3 0 0 1 0 6H14v2h2.5a5 5 0 0 0 0-10zm-9 8H10v-2H7.5a3 3 0 0 1 0-6H10V6H7.5a5 5 0 0 0 0 10zM8 13h8v-2H8v2z"></path>
            <path d="M19.5 2.2l.55 1.65 1.65.55-1.65.55-.55 1.65-.55-1.65L17.3 4.4l1.65-.55z"></path>
            <path d="M4.5 17.2l.4 1.2 1.2.4-1.2.4-.4 1.2-.4-1.2-1.2-.4 1.2-.4z"></path>
        </svg>
    `;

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
            if (link.querySelector('time')) {
                return link.href;
            }
        }
        if (links.length > 0) {
            return links[0].href;
        }
        return null;
    }

    async function copyToClipboard(text) {
        if (typeof GM_setClipboard === 'function') {
            GM_setClipboard(text, 'text');
            return true;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            try {
                await navigator.clipboard.writeText(text);
                return true;
            } catch (e) {
                // fall through to fallback
            }
        }
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try {
            ok = document.execCommand('copy');
        } catch (e) {
            ok = false;
        }
        document.body.removeChild(ta);
        return ok;
    }

    function showFeedback(button, message) {
        const original = button.getAttribute('aria-label');
        button.setAttribute('aria-label', message);
        button.dataset.feedback = '1';
        setTimeout(() => {
            if (button.dataset.feedback === '1') {
                button.setAttribute('aria-label', original || 'Copy fixup link');
                delete button.dataset.feedback;
            }
        }, 1500);
    }

    function createShareButton() {
        const wrapper = document.createElement('div');
        wrapper.setAttribute(BUTTON_MARKER, '');
        wrapper.style.display = 'inline-flex';
        wrapper.style.alignItems = 'center';
        wrapper.style.marginLeft = '4px';

        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', 'Copy fixup link');
        button.title = 'Copy fixup link';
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
        button.innerHTML = ICON_SVG;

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

        button.addEventListener('click', async (event) => {
            event.preventDefault();
            event.stopPropagation();
            const fixupUrl = toFixupUrl(url);
            const ok = await copyToClipboard(fixupUrl);
            showFeedback(button, ok ? 'Copied fixup link!' : 'Copy failed');
        });

        actionBar.appendChild(wrapper);
    }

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
                if (node.nodeType === 1) {
                    scan(node);
                }
            }
        }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    scan(document);
})();
