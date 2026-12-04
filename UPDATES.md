# Dev's Tools — Update Notes

## What this update is

A full visual and interaction pass on the local document/media studio. The app is still a
100% client-side, no-build static site (`index.html` + `style.css` + vanilla JS), and every
existing tool, element ID and handler contract was preserved. This was a redesign and
hardening pass, not a rewrite of the tool logic.

The previous UI read as a generic "AI dashboard": purple/indigo gradients, glassmorphism,
glow shadows, emoji icons, uppercase tracked labels and rounded cards. It has been replaced
with a specific point of view.

---

## Design direction: the print workbench

The product is a set of document tools, so the interface is modeled on a print shop / drafting
desk rather than a SaaS dashboard.

- **Paper, not glass.** Warm paper background (`#f3f2ed`), graphite ink (`#1b1d1c`), and a
  single printer's-red accent (`#c8402e`). No gradients, no glows, no blur.
- **One accent, used sparingly.** Red marks the active tool, small labels, focus rings and
  registration details; primary actions are solid ink (the editor's Export button is red on
  the dark shell). Everything else is ink on paper.
- **Hairlines, not shadows.** Cards sit in a 1px grid made from the border color showing
  through the gaps, like a contact sheet.
- **Print artifacts as the signature.** Crop marks and registration marks frame the hero
  specimen; a dark "darkroom" editor shell is kept intentionally for image work.
- **Type does the work.** IBM Plex Sans for UI text, IBM Plex Mono for labels, counts, file
  metadata and specimen captions. Titles are large and tight; body copy is restrained.
- **No emoji.** Every icon is a hand-drawn inline SVG in a single sprite. Emoji were removed
  from markup and from all status/toast strings.

### Palette

| Token | Value | Role |
|---|---|---|
| `--paper` | `#f3f2ed` | Page background |
| `--paper-2` | `#eae9e2` | Inset / specimen paper |
| `--surface` | `#fbfaf6` | Cards, inputs, panels |
| `--surface-2` | `#ffffff` | Hover / raised surface |
| `--ink` | `#1b1d1c` | Primary text |
| `--ink-2` | `#4b4f4d` | Secondary text |
| `--ink-3` | `#7c817e` | Muted text |
| `--line` | `rgba(27, 29, 28, 0.12)` | Hairlines, borders |
| `--line-2` | `rgba(27, 29, 28, 0.24)` | Stronger borders |
| `--accent` | `#c8402e` | Printer's red |
| `--accent-ink` | `#a3321f` | Red text on paper |
| `--ok` | `#2f7d4f` | Success |
| `--danger` | `#b3261e` | Error |

---

## Global markup (`index.html`)

- Rewrote the head: viewport, description, theme color, `preconnect` to Google Fonts,
  IBM Plex Sans + IBM Plex Mono with `display=swap`.
- Added a skip link and a single inline SVG sprite (~48 symbols) for all icons.
- New sticky header with a wordmark, tool-tab navigation (two rows on narrow screens), and
  a Support action. The "local document studio" dot lives in the hero eyebrow.
- New home page: editorial hero with a document specimen (crop marks, registration mark,
  page lines), a spec strip (8 tools / 0 uploads / 100% local), an 8-card tool grid, and a
  privacy section.
- Reworked all tool tabs to the same hairline/paper language, including dropzones, controls,
  result rows and the editor's tool rail.
- All tool IDs used by the JS were kept intact; only classes, wrappers, labels and icons
  changed. `data-tab` attributes were added to every navigation entry.
- Editor swatches no longer contain glyphs; the dots are drawn with CSS `background:
  currentColor`, so no stray text can render.
- Scripts are now `defer`red, with `?v=4` cache-busting on local files.

## Styles (`style.css`)

- Replaced the entire theme with the print-workbench design system above.
- Preserved every legacy class hook used by the JS (`.card`, `.glass-panel`, `.glass-inset`,
  `.btn`, `.btn-neumorphic`, `.nav-btn`, `.dropzone`, `.file-info`, `.badge`, `.status-msg`,
  `.controls-panel`, `.inline-group`, `.action-bar`, `.custom-select`, `.text-input`,
  `.neumorphic-slider`, `.canvas-grid`, `.cropper-wrapper`, `.result-box`, `.slider-container`,
  `.loader-overlay`, `.loader-card`, `.spinner`, `.modal-overlay`, `.modal`, `.toast`,
  `.results-list`, `.result-row`, `.r-ok`, `.r-bad`, `.r-name`, `.r-meta`, `.panel-label`,
  `.sign-grid`, `.page-nav`, `.preview-wrap`, `.canvas-empty`, `.place-marker`,
  `.sig-preview-row`, `.tool-rail`, `.tool-btn`, `.edit-colors`, `.prop-*`, `.swatches`,
  `.sw`, `.thumbs-strip`, `.thumb`, `.thumb-dot`, `.fine-print`, `.label-hint`, `.seg`,
  `.seg-btn`, `.undo-count`, `.live-text-overlay`, `.layer-row`, `.empty-layers`, and all
  `.ps-*` editor classes).
- Removed `backdrop-filter`, glows, purple gradients and gradient text.
- Added focus-visible rings, a skip-link target, `prefers-reduced-motion` handling, and
  responsive breakpoints at 900 / 899 / 720 / 560 px.
- Editor shell stays dark on purpose; the surrounding chrome is light paper.

## Interaction and routing (`main.js`)

- Hash-based routing: `#home`, `#enhancer`, `#converter`, `#compressor`, `#edit`, `#ocr`,
  `#repair`, `#sign`, `#signature`. Back/forward and deep links now work.
- `switchTab()` updates the hash, active tab, `aria-current`, and `document.title`.
- A single delegated click handler on `[data-tab]` replaces scattered inline `onclick`
  navigation. Inline handlers that are real tool actions (convert, compress, download,
  feedback) are intentionally kept.
- Non-tab anchors (the skip link, "See all tools") are ignored by the hash router, so they
  scroll without resetting the active tool.
- Loader and toast helpers are class-based; the toast is `aria-live="polite"`.
- Escape closes any open modal; clicking the overlay closes it too.
- File badges are now built with `textContent` and DOM nodes instead of `innerHTML`, which
  removes a filename-based XSS vector. Badge layering was fixed so the remove button is
  clickable above the transparent file input.
- Paste-to-upload is guarded so it does not hijack input fields.

## Tool-level edits

- `edit.js`: layer icons are now typographic/SVG (`P T ▣ □ ▢ ○ ╱ → ↔ ▮`); eye and delete
  layer buttons use inline SVG; undo/redo labels are plain text.
- `sign.js`: removed emoji from move-mode status, undo/redo labels and the lock toast.
- `compressor.js`, `signature.js`, `repair.js`: removed emoji from status, toast, badge and
  download strings.
- Download helpers now attach the anchor to the DOM before clicking (and revoke blob URLs
  where applicable), which is more reliable in Safari and avoids leaks.
- `converter.js`, `ocr.js`: unchanged; they rely on the preserved classes and IDs.

---

## Accessibility

- Skip link to `#main` (the target is focusable and has no giant focus ring).
- Visible `:focus-visible` rings on buttons, links, inputs and swatches.
- `aria-current="page"` on the active nav item.
- `aria-label` on icon-only buttons, dropzones and swatches.
- `role="dialog"` + `aria-modal="true"` + `aria-labelledby` on dialogs.
- `aria-live` on the toast and status messages.
- Decorative icons are `aria-hidden="true"`; the sprite is `width="0" height="0"`.
- `prefers-reduced-motion` disables animations and transitions.

## Performance

- Removed `backdrop-filter` (expensive on scroll).
- All scripts `defer`red; fonts use `preconnect` and `display=swap`.
- Flat backgrounds instead of decorative gradients; the editor keeps a functional
  checkerboard made from CSS, not an image.
- Hairline grid is CSS-only (no images).

## Security

- Filenames are inserted as text nodes, not HTML (`main.js`).
- Editor search results render the query with `textContent` instead of string-built HTML
  (`edit.js`).
- No new external runtime dependencies; fonts are the only external asset and degrade to
  system fonts if offline.
- Everything still runs locally; no uploads leave the browser.

---

## Verification performed

| Check | Result |
|---|---|
| IDs in `index.html` | 196, 0 duplicates |
| `getElementById` references in JS | 85, 0 missing |
| `data-tab` targets | all exist |
| HTML tag balance (`div`, `section`, `header`, `footer`, `aside`, `nav`, `main`, `svg`, `symbol`, `button`, `label`, `select`) | balanced |
| `node --check` on all 9 JS files | pass |
| CSS brace balance | 341 / 341 |
| Emoji scan (BMP symbols + surrogate pairs) | none found |

## How to run

Open `index.html` directly in a browser. There is no build step and no server requirement.
An internet connection is only needed for the IBM Plex webfonts; the app works offline with
system font fallbacks.

## Notes / follow-ups

- A headless visual regression pass was not run because Playwright/Puppeteer are not
  installed in this environment. A manual smoke test is recommended: tab switching, deep
  links, each dropzone, the editor open/close, and the feedback modal.
- The editor camera modal still uses inline `display` toggling from `sign.js`; this is
  compatible with the new CSS.
