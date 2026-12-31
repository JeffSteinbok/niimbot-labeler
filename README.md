# Niimbot Labeler

A small label designer that prints to Niimbot label printers over Bluetooth, straight from Chrome.

## Run it

Double-click `start.command`. It serves this folder on `http://localhost:8765/` (this Mac only) and opens it in Google Chrome. Chrome is required because printing uses Web Bluetooth.

## Features

- Printers: D11 / D110 (12 mm head) and D101 (24 mm head), with the classic and newer (B1-style) protocols.
- Preset and custom label sizes in millimetres, normal or flipped 180°.
- Text, QR codes, icons and images, with move, duplicate and layering. Images are converted to black and white with an adjustable threshold.
- Copies and print darkness.

## Saved data

The current label, printer settings and templates are stored in Chrome's local storage for `localhost:8765`, not in this folder. Clearing Chrome's site data or opening the app on another port loses them.

## Credits

`qrcode.js` is the QR Code Generator for JavaScript by Kazuhiko Arase, MIT licensed.
