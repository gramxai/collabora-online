# Custom icons

Drop SVG files here to replace Collabora's stock icons — the Dockerfile copies
them over `browser/dist/images/` at build time. **Same filename = replaced.**

To find a filename: open DevTools on the running editor, inspect the icon's
`<img>` element, and read the file name from its `src` (e.g. `lc_bold.svg`).
Stock icons live in `vendor/online/browser/images/` — full list there.

Common ones:

| Icon | File |
|---|---|
| Bold / Italic / Underline / Strikeout | `lc_bold.svg`, `lc_italic.svg`, `lc_underline.svg`, `lc_strikeout.svg` |
| Undo / Redo (compact toolbar) | `compact_undo.svg`, `compact_redo.svg` |
| Font / highlight color | `lc_fontcolor.svg`, `lc_backcolor.svg` |
| Align left/center/right/justify | `lc_leftpara.svg`, `lc_centerpara.svg`, `lc_rightpara.svg`, `lc_justifypara.svg` |
| Bullets / numbering | `lc_defaultbullet.svg`, `lc_defaultnumbering.svg` |
| Indent +/- | `lc_incrementindent.svg`, `lc_decrementindent.svg` |
| Line spacing | `lc_linespacing.svg` |
| Insert table / image / link | `lc_inserttable.svg`, `lc_insertgraphic.svg`, `lc_inserthyperlink.svg` |

Tips: keep the viewBox of the original (usually 24x24), use `currentColor` or
a single dark gray (`#3f4a5a`) for strokes/fills so hover/toggle CSS tinting
still reads well. Rebuild after adding: `docker compose build collabora && docker compose up -d`.
