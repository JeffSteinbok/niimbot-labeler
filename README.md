# NIIMBOT Labeler

A label designer that runs in your browser and prints to NIIMBOT label printers over Bluetooth, including the D11, D101 and D110, which [NIIMBOT's own desktop app for Windows and macOS](https://www.niimbot.com/us/downloadCenter) does not list as supported (checked December 2026).

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/JeffSteinbok/niimbot-labeler/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JeffSteinbok/niimbot-labeler/actions/workflows/ci.yml)
[![GitHub Pages](https://github.com/JeffSteinbok/niimbot-labeler/actions/workflows/pages/pages-build-deployment/badge.svg)](https://jeffsteinbok.github.io/niimbot-labeler/)
[![Open the labeler](https://img.shields.io/badge/Open%20the-labeler-2f5bea)](https://jeffsteinbok.github.io/niimbot-labeler/)

## Use it

**Open https://jeffsteinbok.github.io/niimbot-labeler/** in Chrome or Edge on desktop or Android. Printing uses Web Bluetooth, which Safari and iOS don't have.

## Printers

| Printer | Prints up to | Status |
|---|---|---|
| NIIMBOT D101 | 24 mm wide | Tested on real hardware by Jeff Steinbok with 12 × 40 mm and 12.5 × 74+35 mm cable labels |
| NIIMBOT D11 | 12 mm wide | Supported, untested on hardware |
| NIIMBOT D110 | 12 mm wide | Supported, untested on hardware |
| Virtual printer | Acts as either of the above | Built in, for trying the app without a printer |

The protocol follows the printer (newer/B1-style for D101, classic for D11/D110) until you pick one under Troubleshooting.

## Features

- Label types grouped by printer (rectangle, round, cable flag, transparent) plus custom sizes in millimetres, normal or flipped 180°. New labels start at 12 × 40 mm. The preview shows the label's outline, including the cable tail, and shades anything the head can't print. Stock with a known NIIMBOT app name and ID shows them under the picker.
- Cable labels (74 mm of face plus a 35 mm tail) have **Same on both faces**: type text once and it prints on both sides of the fold.
- Text, QR codes, lines, icons and images, with move, duplicate and layering. Each text block has its own size and weight. Images are converted to black and white with an adjustable threshold.
- Starters for a cable flag, a two-line name and phone label, and an appliance info label, all with placeholder text.
- Templates: save the current design under a name, then load or delete it later.
- Copies and print darkness.

## Virtual printer

Press **Virtual printer** instead of Connect printer to use the app with no printer and no labels. It is a stand-in Bluetooth device for the model you picked, so connecting, printing, copies and errors run through the same code as a real D101 or D11. A striped bar marks that nothing is printed, and lets you simulate a disconnect, no paper, wrong label, open lid, low battery, slow or dropped replies and a dropped row packet.

After each virtual print it shows the label rebuilt from the packets, enlarged and at actual size, with the printable area, label faces, gap or tail, and warnings about anything that would be cut off. You can download the 1-bit image as a PNG. **Preview print** shows the same without connecting anything.

It can't tell you what paper does, and its error replies follow [niimbluelib](https://github.com/MultiMote/niimbluelib), not captures from a printer.

## Privacy

There is no account and no server. Your designs, printer settings and templates are stored in your browser's local storage, and printing goes directly from the browser to the printer. Each site address has its own storage, so templates saved on one copy of the app don't appear on another. Clearing the browser's site data deletes them.

## Development

To run, test or change the app, see [DEVELOPMENT.md](DEVELOPMENT.md).

## Credits

- [`qrcode.js`](qrcode.js) is the QR Code Generator for JavaScript by Kazuhiko Arase, MIT licensed; its notice is kept in the file.
- [niimbluelib](https://github.com/MultiMote/niimbluelib) (MIT) was the reference for the printer protocol.

Not affiliated with or endorsed by NIIMBOT. NIIMBOT is a trademark of its owner.

## License

[MIT](LICENSE) © 2026 Jeff Steinbok
