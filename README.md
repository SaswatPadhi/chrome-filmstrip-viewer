# Filmstrip Viewer for Local Folders

A small Chrome extension that turns Chrome's local folder pages (`file:///…/`) into a
thumbnail grid and opens images in a viewer with a filmstrip along the bottom,
in the spirit of the classic gThumb browser/viewer. It can also crop, rotate, flip
and resize pictures and save them next to the originals, and the Delete key moves
pictures to the Trash.

Everything happens on your machine. The extension has no network access. It only
changes files when you save, overwrite or delete, and only in folders you allowed
(or through the optional Trash helper you install yourself).

## Install

1. Unzip this folder somewhere permanent, e.g. `~/.local/share/filmstrip-viewer`.
   Chrome loads the extension from that folder, so don't delete it afterwards.
2. Open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and pick the `filmstrip-viewer` folder.
4. Click **Details** on the new extension and switch on **Allow access to file URLs**.
   Without this step the extension can't see local files and does nothing.
5. Optional, for Delete → Trash: open a terminal in this folder and run
   `./install-trash-helper.sh` (see "Deleting" below).

To update to a new version, replace the folder's contents and click the reload
arrow on the extension's card in `chrome://extensions`.

## Use

- Open any folder in Chrome, e.g. `file:///home/you/Pictures/`, and bookmark it.
  You get a thumbnail grid with sub-folders first.
- Click a thumbnail to open the viewer. Press **Esc** (or the grid button) to go back.
- Opening any local image in Chrome jumps straight into the viewer for its folder,
  with the filmstrip underneath.
- When the image comes from outside Chrome (double-clicked in the file manager, say),
  it gets its own viewer window, without tabs or a toolbar, and the extra tab Chrome
  opened closes itself. The viewer window opens at the size and place you last left
  one in. Images you open from inside Chrome stay in their tab.
- **Options** (sliders icon) can switch both of those off, and has hidden files,
  slideshow delay, JPEG quality and a list of keyboard shortcuts. The list icon shows
  Chrome's plain file list.
- Middle-click a thumbnail to open the plain image in a new tab.

Optional: to have your file manager open images in Chrome (and so in this viewer),
make Chrome the default for image types, e.g.

    xdg-mime default google-chrome.desktop image/jpeg image/png image/webp image/gif

(use `chromium.desktop` for Chromium).

## Editing: crop, rotate, flip, resize

- In the viewer press **C** (or the crop button). Drag inside the box to move it,
  pull a handle to resize it, or drag outside it to draw a new one. Arrow keys
  nudge it (Shift moves 10 px).
- **Aspect** locks the box to Original, Square, 3:2, 4:3, 5:4, 7:5 or 16:9; the button
  next to it swaps portrait and landscape.
- **R** / **Shift+R** rotate, **H** / **V** flip. **Size** shrinks the result to a
  longest side of your choice. **Reset** undoes everything, **Esc** cancels.
- **Save copy** (or Enter) writes `name-edited.jpg` next to the original
  (`name-edited-2.jpg` and so on if that exists). **Overwrite…** replaces the
  original after asking.

The first time you save in a folder, the viewer explains and then opens Chrome's own
folder dialog: choose that folder and confirm "Edit files". Chrome doesn't let
extensions write to disk any other way. Choosing a parent such as `~/Pictures`
covers every folder inside it. The choice is remembered; after a browser restart
Chrome may ask you to confirm it again with one click. (In Incognito it lasts until
the tab is closed.)

What gets saved:

- JPEGs are re-encoded at the quality set in Options (default 92). Camera data
  (date taken, camera, exposure, GPS) is kept, and the orientation tag is reset
  because the saved pixels are already upright.
- PNG and WebP stay PNG and WebP. GIF, BMP, ICO, SVG and AVIF are saved as PNG copies,
  and an animated GIF keeps only its first frame.
- Chrome can't set file dates, so a saved file gets the current time as its
  modification date.

## Deleting

- **Delete** (or the trash button) moves the picture on screen, or the one selected in
  the folder view, to the Trash, and moves on to the next picture. **Undo** in the
  message that pops up, or **Ctrl+Z**, puts it back. Your file manager's Trash can
  restore it later too.
- **Shift+Delete** (or Shift+click on the trash button) deletes permanently, after
  asking.

Chrome doesn't let extensions use the Trash folder, so moving to the Trash goes
through a small helper program, `trash-helper.py`. Set it up once: open a terminal in
this folder and run

    ./install-trash-helper.sh

It registers the helper with Chrome, Chromium and Thorium for your user. It needs `python3`
(`sudo pacman -S python` if it's missing). The viewer shows the exact command,
including the extension's ID, the first time you press Delete without the helper.
`./install-trash-helper.sh --uninstall` removes it again.

The helper follows the freedesktop.org Trash standard, the same as GNOME, KDE and
other file managers. It only acts on image files, and Chrome only lets this
extension talk to it. Without the helper, Delete offers to delete permanently instead,
using the same folder permission as saving.

## Keyboard and mouse

| Folder view | |
|---|---|
| Arrow keys | Select |
| Enter | Open image or folder |
| Backspace / Alt+Up | Parent folder |
| + / − | Thumbnail size |

| Viewer | |
|---|---|
| Space / Backspace, Page Down / Page Up | Next / previous |
| → / ← | Next / previous (pans when zoomed in) |
| Mouse wheel | Next / previous (scrolls the image when zoomed in) |
| Ctrl+wheel or pinch | Zoom at the pointer |
| Drag | Pan when zoomed in |
| Double-click | Toggle fit / 100% |
| + / − / 1 / 2 / 3 / X | Zoom in, zoom out, 100%, 200%, 300%, fit |
| R / Shift+R | Rotate right / left (view only) |
| S | Slideshow |
| F | Fullscreen (toolbars auto-hide) |
| T | Show / hide the filmstrip |
| Home / End | First / last image |
| Esc | Back to the folder |

| Deleting (viewer or folder view) | |
|---|---|
| Delete | Move to the Trash |
| Shift+Delete | Delete permanently (asks first) |
| Ctrl+Z | Undo the last move to the Trash |

| Editing (press C in the viewer) | |
|---|---|
| Drag | Move the box, pull a handle, or draw a new box |
| Arrow keys | Nudge the box (Shift: 10 px) |
| R / Shift+R | Rotate right / left |
| H / V | Flip horizontally / vertically |
| Enter | Save a copy |
| Esc | Cancel |

100% means one image pixel per screen pixel.

## Limits

- It shows what Chrome can decode: JPEG, PNG, GIF, WebP, AVIF, BMP, ICO and SVG.
  RAW, HEIC and TIFF files aren't shown; they're counted under "other files".
- Chrome makes thumbnails on the fly (there's no thumbnail cache), so very large
  folders of big photos fill in as you scroll.
- Editing covers crop, rotate, flip and resize only: no color adjustments, metadata
  editing, catalogs or renaming.
- Chrome won't let the viewer save in folders under `/run`, which is where Arch mounts
  USB drives (`/run/media/…`). The Trash helper still works there.
