# Niimbot Labeler

A small label designer that prints to Niimbot label printers over Bluetooth, straight from Chrome.

## Use it

**Open https://jeffsteinbok.github.io/niimbot-labeler/** in Chrome or Edge on desktop or Android. Printing uses Web Bluetooth, which Safari and iOS don't have.

### Offline

Double-click `start.command`. It serves this folder on `http://localhost:8765/` (this Mac only) and opens it in Google Chrome.

## Features

- Printers: D101 (prints up to 24 mm wide, the default) and D11 / D110 (prints up to 12 mm wide). The protocol follows the printer (newer/B1-style for D101, classic for D11/D110) until you pick one under Troubleshooting.
- Label types grouped by printer (rectangle, round, cable flag, transparent) plus custom sizes in millimetres, normal or flipped 180°. New labels start at 12 × 40 mm. The preview shows the label's outline, including the cable tail, and shades anything the head can't print.
- Text, QR codes, icons and images, with move, duplicate and layering. Images are converted to black and white with an adjustable threshold.
- Copies and print darkness.

## Print check

With the server running, open `http://localhost:8765/check.html`. It prints the sample cable label to a fake printer, decodes what would have been sent over Bluetooth, and checks that all of it lands on the two flag faces. It can't tell you what paper does.

## Adding a label you own

Add a row to `LABELS` in `labels.js`; the comments there describe each field. For example, a 19 × 35 mm rectangle:

```js
{ id: '19x35', len: 35, h: 19 },
```

`h` is the width across the print head (the first number on Niimbot listings) and `len` is the length along the feed. It appears under every printer whose rolls can be that wide.

## Saved data

The current label, printer settings and templates are stored in the browser's local storage, not in this folder, and each site has its own. Templates saved at `localhost:8765` don't appear on the GitHub Pages site, or the other way round. The same goes for another local port. Clearing the browser's site data deletes them.

## Credits

`qrcode.js` is the QR Code Generator for JavaScript by Kazuhiko Arase, MIT licensed.
