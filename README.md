# NIIMBOT Labeler

A label designer that runs in your browser and prints to NIIMBOT label printers over Bluetooth, including the D11, D101 and D110, which [NIIMBOT's own desktop app for Windows and macOS](https://www.niimbot.com/us/downloadCenter) does not list as supported (checked December 2026).

[![CI](https://github.com/JeffSteinbok/niimbot-labeler/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JeffSteinbok/niimbot-labeler/actions/workflows/ci.yml)
[![GitHub Pages](https://github.com/JeffSteinbok/niimbot-labeler/actions/workflows/pages.yml/badge.svg?branch=main)](https://jeffsteinbok.github.io/niimbot-labeler/)
[![Open the labeler](https://img.shields.io/badge/Open%20the-labeler-2f5bea)](https://jeffsteinbok.github.io/niimbot-labeler/)

## Start it

Open **https://jeffsteinbok.github.io/niimbot-labeler/**, or run it locally by double-clicking `start.command` on a Mac.

The D101 checks its roll when you connect and before printing. Use **Label → Detect roll** after a swap. A mismatch pauses printing until you load the matching roll or choose **Use this roll** and review the layout. The standard 12 × 40 mm and 12.5 × 74+35 mm cable rolls work offline. Online product lookup is optional.

Under **Printer → Print Calibration**, choose **Test Pattern** to compare margins before adjusting X and Y in 0.125 mm steps. **Print Preview** works without a connection. The D101 starts at X +0.375 mm and Y −0.25 mm. The D11 / D110 starts at zero. Offsets apply to all rolls. Connect a printer to save its own adjustments in this browser.

## Tested printers

| Printer | Prints up to | Status |
|---|---|---|
| NIIMBOT D101 | 24 mm wide | Tested on real hardware by Jeff Steinbok with 12 × 40 mm and 12.5 × 74+35 mm cable labels |
| NIIMBOT D11 | 12 mm wide | Supported, untested on hardware |
| NIIMBOT D110 | 12 mm wide | Supported, untested on hardware |
| Virtual printer | Acts as either of the above | Built in, for trying the app without a printer |

## Links

- [The labeler](https://jeffsteinbok.github.io/niimbot-labeler/)
- [Help](https://jeffsteinbok.github.io/niimbot-labeler/help.html)
- [Development](DEVELOPMENT.md)
- [License](LICENSE)
- [Issues](https://github.com/JeffSteinbok/niimbot-labeler/issues)
