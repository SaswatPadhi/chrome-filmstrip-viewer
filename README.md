<div align="center">

<img src="docs/icon.png" width="96" height="96" alt="">

# Filmstrip Viewer for Local Folders

**A gThumb-style photo browser for Chrome's local folder pages.**<br>
Thumbnail grids, a viewer with a filmstrip, RAW, HEIC and video, photo info, quick crops,<br>
and the file chores (Trash, rename, move, copy, lossless rotation), all on your machine.

[![Version](https://img.shields.io/github/manifest-json/v/SaswatPadhi/chrome-filmstrip-viewer?label=version)](manifest.json)
![Manifest V3](https://img.shields.io/badge/manifest-V3-4285F4?logo=googlechrome&logoColor=white)
![Works in Chrome, Chromium and Thorium](https://img.shields.io/badge/works%20in-Chrome%20%C2%B7%20Chromium%20%C2%B7%20Thorium-1a73e8)
![Platform: Linux](https://img.shields.io/badge/platform-Linux-FCC624?logo=linux&logoColor=black)
![Runs 100% locally](https://img.shields.io/badge/runs-100%25%20locally-2ea44f)
[![License: MIT](https://img.shields.io/github/license/SaswatPadhi/chrome-filmstrip-viewer)](LICENSE)

<img src="docs/screenshot-viewer.jpg" alt="The viewer showing a fjord at dusk, with its camera, lens, exposure and location in a panel on the right and the folder's other pictures in a filmstrip along the bottom">

</div>

## Features

- **Folder view**: open any folder in Chrome, e.g. `file:///home/you/Pictures/`, to get a
  thumbnail grid with sub-folders first. Sort by name, date taken, date modified, size or
  type, filter by name as you type, and resize the thumbnails. Coming back to a folder puts
  you on the last picture you looked at there.
- **Viewer with a filmstrip**: zoom, pan, rotate, slideshow and fullscreen, with the folder's
  other pictures along the bottom. Pictures opened from your file manager get a window of
  their own.
- **RAW, HEIC and video**: RAW photos (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2, PEF and more)
  show through the JPEG preview the camera stores in them, iPhone HEIC photos through a
  bundled decoder, and MP4, MOV, WebM and MKV videos play in the viewer.
- **Photo info**: press **I** for the date taken, camera, lens, exposure and place, with a
  link to the map.
- **File chores, with Undo**: select several pictures, then move them to the Trash, rename
  them (one by one or as a numbered series), move or copy them to another folder, or turn
  JPEGs without losing quality. Copy their paths, or show them in your file manager.
- **Crop, rotate, flip and resize**: save a copy next to the original or overwrite it. JPEGs
  keep their camera data.
- **Quick thumbnails**: small copies of big photos are kept for next time, and thumbnails
  your file manager already made are used too.
- **Keyboard shortcuts** for everything, much like gThumb's.
- **Private**: the extension makes no network requests (the map link opens OpenStreetMap
  only when you click it). Files change only when you ask: saving goes through Chrome's
  folder permission, everything else through a small helper you install yourself.

<p align="center">
  <img src="docs/screenshot-grid.jpg" width="49%" alt="Folder view: a grid of landscape thumbnails with HEIC, NEF and video badges, three of them selected and the actions menu open">
  <img src="docs/screenshot-crop.jpg" width="49%" alt="Crop editor: a square crop box with handles over a sunrise picture">
</p>

## Install

1. Get the code and keep it somewhere permanent, because Chrome loads the extension from
   that folder:
   ```sh
   cd ~/.local/share
   git clone https://github.com/SaswatPadhi/chrome-filmstrip-viewer.git
   ```
   Or download the ZIP from the green **Code** button above and unzip it.
2. Open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and pick that folder.
4. Click **Details** on the new extension and switch on **Allow access to file URLs**.
   Without this step the extension can't see local files and does nothing.
5. Optional, for the Trash, renaming, moving and copying, lossless rotation and "Show in
   file manager": open a terminal in the folder and run `./install-trash-helper.sh`
   (see [The helper](#the-helper)).

To update, run `git pull` in the folder (or replace its contents with a new download) and
click the reload arrow on the extension's card in `chrome://extensions`.

## Use

- Open any folder in Chrome, e.g. `file:///home/you/Pictures/`, and bookmark it.
  You get a thumbnail grid with sub-folders first. RAW, HEIC and video files carry a
  small badge (a video's shows its length).
- Click a thumbnail to open the viewer. Press **Esc** (or the grid button) to go back.
  Videos play with the usual controls; **Enter** plays and pauses. In a slideshow a
  video plays to the end before the next picture.
- Type **/** (or Ctrl+F) to show only names containing what you type. **Esc** clears it.
- **I** (or the ⓘ button) opens the info panel: date taken, camera, lens, exposure, flash,
  size and place. It follows the picture in focus and stays open until you close it.
- **Right-click** a picture (or use the **⋯** button) for everything you can do with it;
  see [Managing files](#managing-files).
- Opening any local picture or video in Chrome jumps straight into the viewer for its
  folder, with the filmstrip underneath.
- When the image comes from outside Chrome (double-clicked in the file manager, say),
  it gets its own viewer window, without tabs or a toolbar, and the extra tab Chrome
  opened closes itself. The viewer window opens at the size and place you last left
  one in. Images you open from inside Chrome stay in their tab.
- **Options** (sliders icon) can switch both of those off, and has hidden files,
  slideshow delay, JPEG quality, the size of the thumbnail cache (with a button to clear
  it) and a list of keyboard shortcuts. The list icon shows Chrome's plain file list.
- **Date taken** sorting reads each photo's camera date once (with a counter in big
  folders); files without one sort by their modified date.
- Middle-click a thumbnail to open the plain image or video in a new tab.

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

## Managing files

Select several files with **Ctrl+click** (one by one), **Shift+click** or **Shift+arrows**
(a range) and **Ctrl+A** (everything the filter shows); **Esc** clears the selection.
These actions apply to the selection, otherwise to the picture in focus or on screen.
**Right-click** (or the **⋯** button) lists them all.

- **Delete** (or the trash button in the viewer) moves the files to the Trash and goes on
  to the next picture. Your file manager's Trash can restore them too. **Shift+Delete**
  deletes permanently, after asking.
- **F2** renames. The name is selected without its extension, so you can just type. With
  several files selected you give a pattern such as `Iceland ###`, where `#` marks the
  number (`Iceland 001.jpg`, `Iceland 002.jpg`…), and a start number. Extensions are kept,
  and two files can even swap names.
- **F7** copies and **F8** moves to another folder. Pick it in the folder chooser, type a
  path, or click one of the folders you used recently; **New folder…** makes one. If a name
  is taken there, choose **Skip**, **Keep both** (the new one gets " (2)") or **Replace**.
- **]** and **[** turn JPEGs right and left without re-encoding them: only their
  orientation tag changes, so the picture keeps its full quality. (**R** in the viewer
  only turns the view.)
- **Ctrl+C** copies the files' full paths. **Show in file manager**, in the menu, opens the
  folder with the file selected.
- **Ctrl+Z**, or **Undo** in the message that pops up, takes back the last trash, move,
  rename or rotation, then the one before, and so on.

### The helper

Chrome doesn't let extensions use the Trash, change files in folders you haven't picked,
or talk to the file manager, so these go through a small helper program,
`trash-helper.py`. Set it up once: open a terminal in this folder and run

    ./install-trash-helper.sh

It registers the helper with Chrome, Chromium and Thorium for your user. It needs `python3`
(`sudo pacman -S python` if it's missing). The viewer shows the exact command, including
the extension's ID, the first time you use something that needs it.
`./install-trash-helper.sh --uninstall` removes it again.

The helper follows the freedesktop.org Trash standard, the same as GNOME, KDE and other
file managers. It only acts on pictures and videos, never overwrites a file unless you
choose **Replace**, and Chrome only lets this extension talk to it. The extension only
lets a folder page ask about files in that folder. Without the helper, Delete offers to
delete permanently instead, using the same folder permission as saving.

## Keyboard and mouse

| Folder view | |
|---|---|
| Arrow keys | Move around |
| Ctrl+click / Shift+click | Select several / a range |
| Shift+arrows / Ctrl+A | Select a range / everything shown |
| Ctrl+Space | Select or unselect the picture in focus |
| Esc | Clear the selection, then the filter |
| Enter | Open picture or folder |
| Backspace / Alt+Up | Parent folder |
| / or Ctrl+F | Filter by name |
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
| Enter | Play / pause a video |
| S | Slideshow |
| F | Fullscreen (toolbars auto-hide) |
| T | Show / hide the filmstrip |
| Home / End | First / last image |
| Esc | Back to the folder |

| Files (viewer or folder view) | |
|---|---|
| I | Photo info |
| F2 | Rename |
| F7 / F8 | Copy / move to another folder |
| ] / [ | Turn a JPEG right / left (lossless, saved) |
| Ctrl+C | Copy the path |
| Delete | Move to the Trash |
| Shift+Delete | Delete permanently (asks first) |
| Ctrl+Z | Undo |
| Right-click / Menu key | All of the above in a menu |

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

- It shows what Chrome can decode (JPEG, PNG, GIF, WebP, AVIF, BMP, ICO and SVG), RAW
  and HEIC photos, and the videos Chrome can play. TIFF and PSD files aren't shown;
  they're counted under "other files".
- RAW photos show the JPEG preview the camera stored in them, not a fresh conversion of
  the sensor data, at the preview's size (full size for most cameras of the last decade).
  A few formats have no usable preview (old Sigma X3F, some Kodak) and show a broken
  thumbnail.
- HEIC: the main picture only, no bursts or Live Photo motion. A big one takes about a
  second to open the first time.
- Videos play if Chrome can play them: H.264, VP8, VP9 or AV1 in MP4, MOV, WebM or MKV.
  iPhone videos in HEVC (H.265) play only where Chrome supports HEVC on your machine.
- Lossless rotation is for JPEGs; other pictures can be turned and saved with the editor.
- Editing covers crop, rotate, flip and resize only: no color adjustments or metadata
  editing.
- The thumbnail cache holds up to 8,000 thumbnails, dropping the ones unused longest. It
  lives in the extension's own storage; Options shows its size and can clear it.
- Chrome won't let the viewer save in folders under `/run`, which is where Arch mounts
  USB drives (`/run/media/…`). The helper still works there.

## License

[MIT](LICENSE). The HEIC decoder in [`vendor/libheif`](vendor/libheif) (libheif and
libde265, as built by libheif-js) is LGPL-3.0; see [its README](vendor/libheif/README.md).
