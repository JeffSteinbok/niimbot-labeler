# NIIMBOT Labeler

A label designer that runs in your browser and prints to NIIMBOT label printers over Bluetooth, including the D11, D101 and D110, which [NIIMBOT's own desktop app for Windows and macOS](https://www.niimbot.com/us/downloadCenter) does not list as supported (checked December 2026).

[![CI](https://github.com/JeffSteinbok/niimbot-labeler/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JeffSteinbok/niimbot-labeler/actions/workflows/ci.yml)
[![GitHub Pages](https://github.com/JeffSteinbok/niimbot-labeler/actions/workflows/pages.yml/badge.svg?branch=main)](https://jeffsteinbok.github.io/niimbot-labeler/)
[![Open the labeler](https://img.shields.io/badge/Open%20the-labeler-2f5bea)](https://jeffsteinbok.github.io/niimbot-labeler/)

## Start it

Open **https://jeffsteinbok.github.io/niimbot-labeler/**, or run it locally by double-clicking `start.command` on a Mac.

For consistently off-centre prints, use **Printer → Print Calibration** to adjust X and Y in 0.125 mm steps. **Print Preview** shows the result without a connection. The browser remembers offsets for each printer profile and label size.

## Tested printers

| Printer | Prints up to | Status |
|---|---|---|
| NIIMBOT D101 | 24 mm wide | Tested on real hardware by Jeff Steinbok with 12 × 40 mm and 12.5 × 74+35 mm cable labels |
| NIIMBOT D11 | 12 mm wide | Supported, untested on hardware |
| NIIMBOT D110 | 12 mm wide | Supported, untested on hardware |
| Virtual printer | Simulates the selected model | Choose **Printer → Troubleshooting → Virtual printer** to test printing on screen |

## Links

- [The labeler](https://jeffsteinbok.github.io/niimbot-labeler/)
- [Help](https://jeffsteinbok.github.io/niimbot-labeler/help.html)
- [Development](DEVELOPMENT.md)
- [License](LICENSE)
- [Issues](https://github.com/JeffSteinbok/niimbot-labeler/issues)
