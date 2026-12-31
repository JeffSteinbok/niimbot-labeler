# Development

The app runs as plain HTML and JavaScript modules. It needs no build step. The npm dependencies are for development only.

## Running locally

Double-click `start.command` on a Mac. It serves this folder on `http://localhost:8765/` (this machine only) and opens it in Google Chrome. Any static file server works.

Web Bluetooth only exists in a secure context, so printing needs the page to come from `localhost` or HTTPS. A plain `http://` address on another host can design labels but not print them.

## Files

| File | Contents |
|---|---|
| `index.html`, `app.js` | Markup and styles, editor, design canvas, preview and print controls |
| `help.html` | Usage instructions, linked from the app header. Update it when a feature changes |
| `labels.js` | Printer and label catalog |
| `calibration.js` | Offset validation, printer and profile keys, dot translation and face checks |
| `test-pattern.js` | Crosshairs, millimetre ticks and orientation arrows for each safe area |
| `printer.js`, `virtual-printer.js` | Bluetooth transport, packet encoding and a simulated printer |
| `template-file.js` | Versioned JSON import, validation and export |
| `roll-detection.js`, `roll-lookup.js` | Local D101 tag parsing, preset matching and optional NIIMBOT product lookup |
| `qrcode.js` | QR Code Generator for JavaScript by Kazuhiko Arase (MIT notice in the file) |
| `check.html` | Print checks that run in the browser |
| `tests/` | Vitest tests, offline roll fixtures and Playwright browser checks |
| `.github/` | CI and Pages workflows, site staging script and Dependabot settings |
| `favicon.ico`, `assets/` | Icons, NIIMBOT logo and social preview |
| `start.command` | Local server launcher |

## How printing works

[niimbluelib](https://github.com/MultiMote/niimbluelib) (MIT) is the protocol reference.

The printer is a Bluetooth LE device with one characteristic for commands and notifications. A packet is `55 55`, command, length, data, XOR checksum, `AA AA`.

On D101 connection, manual detection and immediately before a real job, the app reads the tag with `0x1a [1]` and waits up to 5.5 seconds for `0x1b`. Only the product barcode and media type leave the parser. Keep tag IDs and serials out of logs, storage, requests and test fixtures. The optional online check validates the returned barcode, material ID, geometry, tail and media against a preset. The verified cable product maps to a different catalog barcode and shares the dimensions of the existing flag preset. Use synthetic bytes from `tests/roll-tag.mjs` for simulated reads.

A job sets density and label type, starts the print and a page, sends the page size, sends the rows, ends the page, polls status until every copy is out, and ends the print. The two protocols differ in the start, page size and copy count commands: **v2** (B1-style, D101) puts the copy count in the 7-byte start and in the page size; **v1** (classic, D11/D110) sets it with a separate command. Each command waits for its response code; `DB` is a printer error and `00` an unsupported command.

The editor keeps the original lengthwise bitmap. Print Calibration translates the complete binary raster once, including borders and mirrored faces, before `printBitmap()` rotates it a quarter turn to run along the feed (clockwise or counter-clockwise, under Troubleshooting). Positive X and Y move right and down in upright coordinates. Dots outside the printable rectangle are counted and discarded. QR checks use the translated dots and quiet zones. Print Preview and the native PNG come from the received rows.

Test Pattern uses temporary stock settings and draws a one-dot border and marks in each safe region before calibration. Its editor view displays the translated dots. A test job always requests one copy. Preview remains available to diagnose clipping and incompatible stock before printing.

Only the label's width is sent, in whole bytes and centred, not the whole head. Rows are packed one bit per dot, identical neighbouring rows share a packet (`84` for blank, `85` otherwise), and writes are paced 10 ms apart because they are unacknowledged and faster sending can lose rows.

Calibration applies across stocks. Offline and virtual printing use `labeler.calibration.profile.<head>` in local storage. An identified Bluetooth printer inherits that profile until a change is saved using its opaque Web Bluetooth ID in a separate local storage key. Leave legacy stock keys untouched. Keep identifiers out of templates, logs and print data.

The editor omits zero calibration from version 1 JSON. Otherwise it adds a top-level `"calibration": {"xMm": 0.125, "yMm": -0.25}` alongside `design`. Both values must be numbers from −5 to 5 in whole dots (8 dots/mm). Extra fields are rejected. Import requires explicit consent to replace the current printer or profile’s offsets. Older files keep local calibration.

After Bluetooth notifications start, `detectPrinterModel` matches a complete D101, D11 or D110 name token, optionally prefixed by NIIMBOT and followed by a separated serial. D11 and D110 share the 96-dot profile. Only the profile width is saved in `labeler.model`. Unknown names retain the current profile with a warning. A manual protocol override survives model changes. Virtual printers and previews skip detection. There is no model handshake or battery query.

## Virtual printer and checks

`virtualDevice()` looks like the browser's Web Bluetooth API, so the real connect and print code runs against it. It decodes the packets back into an image, which is what the preview shows, and can simulate failures. Its error codes follow niimbluelib.

With a server running, open `http://localhost:8765/check.html`. It drives the app against the virtual printer and checks that the cable label matches the design on both faces, that warnings and simulated failures are reported, and that the sample texts fit their boxes. It uses in-memory storage, so your saved templates are not touched.

## Automated checks

Use Node.js 24. Install the locked development dependencies and the matching Chromium browser once, then run the three CI checks from the repository root.

```sh
npm ci
npx playwright install --with-deps chromium
npm run typecheck
npm run coverage
npm run e2e
```

- `npm run typecheck` checks the application JavaScript and JSDoc types with strict TypeScript and writes no output files.
- `npm test` runs Vitest in Node and headless Chromium. `npm run coverage` runs the same tests with V8 coverage and writes `coverage/index.html`. The minimums across the application are 90% for lines, statements and functions, and 85% for branches. The vendored QR library is excluded.
- `npm run e2e` starts a loopback server and runs Playwright in fresh Chromium contexts with Web Bluetooth disabled. It tests editing, saved designs, JSON transfers, virtual prints, simulated failures and the full `check.html` harness. No printer or live roll lookup is needed.

Set `PLAYWRIGHT_BASE_URL` to a deployed app directory to run the same Playwright suite there. A deployed site can omit `check.html`, so only a 404 for that harness on the remote target skips its test. It is required locally and in CI.

The CI workflow runs all three jobs on pull requests targeting `main` and on pushes to `main`. The required `gate` check passes only when all three succeed. Dependabot checks npm packages and GitHub Actions weekly.

## Label catalog

`LABELS` in `labels.js` is the list of label types; the comments there describe each field. To add one you own, add a row, for example a 19 × 35 mm rectangle:

```js
{ id: '19x35', len: 35, h: 19 },
```

`h` is the width across the print head (the first number on NIIMBOT listings) and `len` is the length along the feed. It appears under every printer whose rolls can be that wide. Templates save the `id`, so don't rename one once used.

## Deployment

With GitHub Actions selected as the Pages source, pushes to `main` run `.github/workflows/pages.yml`. The workflow uploads only the files staged by `.github/scripts/stage-pages.mjs`. The deploy job alone has Pages and OIDC write access.

Keep URLs relative to `/niimbot-labeler/`. The staging script copies `index.html`, `help.html`, the linked `theme.css` stylesheet, the favicon, logo images, social preview, scripts with quoted `src` attributes and their relative static JavaScript imports. Add other public assets or dynamically loaded scripts explicitly. Keep tests, tools and configuration out of the artifact.

To preview the artifact locally with Node 24, run these commands from the repository root and open `http://localhost:8765/niimbot-labeler/`.

```sh
preview=$(mktemp -d)
node --experimental-vm-modules .github/scripts/stage-pages.mjs "$preview/niimbot-labeler"
python3 -m http.server 8765 --bind 127.0.0.1 --directory "$preview"
```
