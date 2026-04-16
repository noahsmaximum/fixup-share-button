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

Each tweet's action bar will have a new chain-link icon next to the existing share button. Click it to copy the fixup link for that tweet to your clipboard. A short `"Copied fixup link!"` confirmation appears via the button's tooltip.

## How it works

- Matches `twitter.com`, `x.com`, and their mobile subdomains.
- Uses a `MutationObserver` to detect tweets as Twitter's SPA renders them.
- Extracts the tweet's permalink from the `<time>` anchor inside each `article[data-testid="tweet"]`.
- Rewrites the hostname, strips query/hash, and writes the result to the clipboard using `GM_setClipboard` with `navigator.clipboard` and `execCommand('copy')` fallbacks.

## Apple Shortcuts version (iOS / iPadOS / macOS)

Get the same fixup behavior from the system share sheet on Apple devices.

### Quick install

Download [`Twitter Link Fix.shortcut`](./Twitter%20Link%20Fix.shortcut) and open it on your iPhone, iPad, or Mac. The Shortcuts app will prompt you to add it. Once installed, the shortcut appears in the system share sheet under **Share** → **Twitter Link Fix**.

> If the download opens as text or doesn't trigger Shortcuts, tap the file in the repo's GitHub page and use the **Download raw file** button, then open it from Files / Finder.
>
> You may also need to enable **Settings → Shortcuts → Allow Untrusted Shortcuts** (iOS) before a downloaded shortcut can be added.

### Build it yourself

Prefer to assemble it manually (or customize it)? Recreate it in the Shortcuts app:

1. Open **Shortcuts** → **+** (new shortcut).
2. Tap the shortcut's settings (the **ⓘ** or details button), then:
   - Enable **Use with Share Sheet**.
   - Under **Share Sheet Types**, leave only **URLs** and **Safari web pages** enabled.
3. Add these actions in order:

   | # | Action | Configuration |
   |---|--------|---------------|
   | 1 | **Get URLs from Input** | Input: *Shortcut Input* |
   | 2 | **Replace Text** | Toggle **Regular Expression** on. Find: `https?://(www\.\|mobile\.)?x\.com` → Replace: `https://fixupx.com`. Text: *URLs* (output of step 1). |
   | 3 | **Replace Text** | Toggle **Regular Expression** on. Find: `https?://(www\.\|mobile\.)?twitter\.com` → Replace: `https://fxtwitter.com`. Text: *Updated Text* (output of step 2). |
   | 4 | **Share** | Input: *Updated Text* (output of step 3). |

4. Name it something like **Twitter Link Fix** and save.

### Usage

In Safari, Twitter/X, or anywhere a tweet URL shows up, tap **Share** → **Twitter Link Fix**. The rewritten URL is handed back to the share sheet so you can send it to Messages, Discord, Slack, etc. — the receiving app will then render a proper preview.

### Notes

- The regex approach handles `x.com`, `www.x.com`, `mobile.x.com`, and the `twitter.com` equivalents in two actions. If you'd rather avoid regex, use six plain **Replace Text** actions (one per hostname variant) chained together.
- Want to copy instead of share? Swap the final **Share** action for **Copy to Clipboard** (or add both).

## License

MIT
