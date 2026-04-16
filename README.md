# Twitter/X Fixup Share Button

A [Violentmonkey](https://violentmonkey.github.io/) / [Tampermonkey](https://www.tampermonkey.net/) userscript that adds a share button to every Twitter/X post. Clicking it copies a "fixup" version of the tweet URL to your clipboard so links embed properly on Discord, Telegram, and other platforms that don't render the original x.com / twitter.com previews.

- `x.com/...` → `fixupx.com/...`
- `twitter.com/...` → `fxtwitter.com/...`

## Installation

1. Install a userscript manager:
   - [Violentmonkey](https://violentmonkey.github.io/) (recommended)
   - [Tampermonkey](https://www.tampermonkey.net/)
2. Open [`fixup-share-button.user.js`](./fixup-share-button.user.js) in raw view (click that link and look for "RAW" on the right and click.)
3. Your userscript manager will prompt you to install it. Confirm.
4. Reload any open Twitter/X tabs.

## Usage

Each tweet's action bar will have a new upload-arrow icon next to the existing share button. Click it to copy the fixup link for that tweet to your clipboard. A short `"Copied fixup link!"` confirmation appears via the button's tooltip.

## How it works

- Matches `twitter.com`, `x.com`, and their mobile subdomains.
- Uses a `MutationObserver` to detect tweets as Twitter's SPA renders them.
- Extracts the tweet's permalink from the `<time>` anchor inside each `article[data-testid="tweet"]`.
- Rewrites the hostname, strips query/hash, and writes the result to the clipboard using `GM_setClipboard` with `navigator.clipboard` and `execCommand('copy')` fallbacks.

## License

MIT
