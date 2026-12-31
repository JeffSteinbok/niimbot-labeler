# Development

The app is plain HTML and JavaScript with no build step and no dependencies.

## Running locally

Double-click `start.command` on a Mac. It serves this folder on `http://localhost:8765/` (this machine only) and opens it in Google Chrome. Any static file server works.

Web Bluetooth only exists in a secure context, so printing needs the page to come from `localhost` or HTTPS. A plain `http://` address on another host can design labels but not print them.

## Files

| File | Contents |
|---|---|
| `index.html` | The whole app: styles, markup, printer protocol, virtual printer, design canvas |
| `help.html` | Usage instructions, linked from the app header. Update it when a feature changes |
| `labels.js` | Printer and label catalog |
| `qrcode.js` | QR Code Generator for JavaScript by Kazuhiko Arase (MIT; its notice is kept in the file) |
| `check.html` | Print checks that run in the browser |
| `.github/` | CI workflow and the script that runs `check.html` headlessly |
| `favicon.ico`, `assets/` | Icons |
| `start.command` | Local server launcher |

## How printing works

[niimbluelib](https://github.com/MultiMote/niimbluelib) (MIT) is the protocol reference.

The printer is a Bluetooth LE device with one characteristic for commands and notifications. A packet is `55 55`, command, length, data, XOR checksum, `AA AA`.

A job sets density and label type, starts the print and a page, sends the page size, sends the rows, ends the page, polls status until every copy is out, and ends the print. The two protocols differ in the start, page size and copy count commands: **v2** (B1-style, D101) puts the copy count in the 7-byte start and in the page size; **v1** (classic, D11/D110) sets it with a separate command. Each command waits for its response code; `DB` is a printer error and `00` an unsupported command.

The design is drawn lengthwise, so `printBitmap()` rotates it a quarter turn to run along the feed (clockwise or counter-clockwise, under Troubleshooting). Only the label's width is sent, in whole bytes and centred, not the whole head. Rows are packed one bit per dot, identical neighbouring rows share a packet (`84` for blank, `85` otherwise), and writes are paced 10 ms apart because they are unacknowledged and faster sending can lose rows.

The app has no handshake, model detection or battery query: the model and protocol are the ones picked in the page.

## Virtual printer and checks

`virtualDevice()` looks like the browser's Web Bluetooth API, so the real connect and print code runs against it. It decodes the packets back into an image, which is what the preview shows, and can simulate failures. Its error codes follow niimbluelib.

With a server running, open `http://localhost:8765/check.html`. It drives the app against the virtual printer and checks that the cable label matches the design on both faces, that warnings and simulated failures are reported, and that the sample texts fit their boxes. It uses in-memory storage, so your saved templates are not touched.

## CI

`.github/workflows/ci.yml` runs `check.html` in headless Chrome on pull requests and on pushes to `main`. The `gate` job passes only if every other job did.

## Label catalog

`LABELS` in `labels.js` is the list of label types; the comments there describe each field. To add one you own, add a row, for example a 19 × 35 mm rectangle:

```js
{ id: '19x35', len: 35, h: 19 },
```

`h` is the width across the print head (the first number on NIIMBOT listings) and `len` is the length along the feed. It appears under every printer whose rolls can be that wide. Templates save the `id`, so don't rename one once used.

## Deployment

GitHub Pages serves the root of `main`; merging a pull request deploys it. Keep asset paths relative, because the site lives under `/niimbot-labeler/`.
