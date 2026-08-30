# Twitter/X Fixup Share Button

A [Violentmonkey](https://violentmonkey.github.io/) / [Tampermonkey](https://www.tampermonkey.net/) userscript that adds a share dropdown to every Twitter/X post with three actions:

- **Copy fixup link** — puts a `fixupx.com` / `fxtwitter.com` version of the tweet URL on your clipboard so it embeds cleanly on Discord, Telegram, and similar platforms.
- **Download as video** — saves the tweet's MP4 straight to disk.
- **Convert to GIF** — opens [ezgif.com](https://ezgif.com/video-to-gif) with the tweet's MP4 pre-loaded so you can trim and export a GIF.

Hostname rewrites used for the fixup link:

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

Each tweet's action bar gets a new chain-link icon next to the existing share button. Click it to open a small dropdown with:

| Item | What it does |
|---|---|
| **Copy fixup link** | Copies the fixup URL to your clipboard. |
| **Download as video** | Saves the tweet's MP4 as `twitter-<user>-<id>.mp4`. Falls back to opening the video in a new tab if the userscript manager can't trigger a download. |
| **Convert to GIF** | Opens ezgif.com's video-to-GIF tool with the tweet's MP4 URL already filled in. |

The dropdown closes on outside-click, scroll, resize, or `Esc`. Video and GIF items show inline status text (e.g. `Finding video…`, `No video in tweet`) while they run.

## How it works

- Matches `twitter.com`, `x.com`, and their mobile subdomains.
- Uses a `MutationObserver` to detect tweets as Twitter's SPA renders them.
- Extracts the tweet's permalink from the `<time>` anchor inside each `article[data-testid="tweet"]`.
- **Copy fixup link:** rewrites the hostname, strips query/hash, and writes the result to the clipboard using `GM_setClipboard` with `navigator.clipboard` and `execCommand('copy')` fallbacks.
- **Download / GIF:** calls `https://api.fxtwitter.com/<user>/status/<id>` via `GM_xmlhttpRequest` to resolve the tweet's direct MP4 URL, then uses `GM_download` for the video and `GM_openInTab` to hand the MP4 URL to `ezgif.com/video-to-gif` for the GIF conversion.

Because of the download/API features, v1.2 requires these additional grants in the userscript header (your userscript manager will re-prompt on upgrade): `GM_xmlhttpRequest`, `GM_download`, `GM_openInTab`, plus `@connect api.fxtwitter.com` and `@connect *.twimg.com`.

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
