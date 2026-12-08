# EverCraft T-shirt: print-ready art

Garment: white short-sleeve T-shirt. 2 spot colors, no white ink needed.

| Location | File | Print size |
|---|---|---|
| Front, left chest | `evercraft-tshirt-FRONT-left-chest-3.5in.*` | 3.5" W x 1.86" H |
| Back, full | `evercraft-tshirt-BACK-11in.*` | 11" W x 10.67" H |

Placement
- Left chest: centered about 3.5–4" left of the shirt's center line (wearer's left), top of the art about 7–8" down from the shoulder seam (HPS).
- Back: centered, top of the art about 3–4" below the collar seam.

Files
- `.pdf` / `.svg`: vector, all text converted to outlines (no fonts needed). Send these to screen printers.
- `-300dpi.png`: transparent background at 300 DPI, actual size. For DTF/DTG.

Colors
| Use | HEX | Suggested Pantone (confirm against a swatch) |
|---|---|---|
| Navy (text) | #1C2255 | PMS 2766 C |
| Purple (roof, window, rule, phone icon) | #5B3CC4 | PMS 2725 C |

The phone handset is a knockout, so the shirt shows through it. Font: Montserrat (Bold / Medium).

`build_tshirt_art.py` regenerates the files. It needs `uharfbuzz`, `fonttools`, `cairosvg`, `pillow` and the Montserrat WOFF files from the `@fontsource/montserrat` npm package.
