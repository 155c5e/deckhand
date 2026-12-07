# Deckhand: a photo-sorting desk

Sort your photos into folders by swiping through them like a deck of prints. It's a phone-first,
installable web app (PWA) with no build step and no dependencies. Everything runs in your browser.

## How sorting works

Every pile can be **split in two**: swipe **right** → the new named pile, swipe **left** → "the rest".

```
Photo box ─┬─ → Main
           └─ ← Other ─┬─ → Memes
                       └─ ← Other ─┬─ → Screenshots
                                   └─ ← Miscellaneous
```

You sort level by level. Sort the whole box into Main/Other, then sort "Other", and so on.
Add a level to any pile whenever it gets too mixed (**Add level** on the desk, or the button on the
"Pile sorted!" card). Removing a level puts its photos back to be re-sorted.

The "rest" piles don't create nested folders, so the tree above gives you
`Sorted/Main`, `Sorted/Memes`, `Sorted/Screenshots` and `Sorted/Miscellaneous`.
Splitting a named pile does nest: Main → Family gives `Sorted/Main/Family`.

| Gesture | Does |
|---|---|
| Swipe / tap right tray / → | named pile |
| Swipe / tap left tray / ← | the rest |
| Swipe up / ↑ button / ↑ | later (bottom of the deck) |
| ↶ button / Z | undo |
| Tap card / Space | view big |
| Android back | close sheet / leave deck |

Your piles and decisions are saved in the browser, so you can stop and pick up later.

## Filing away

**File away** can **move into folders**, **write tags**, or both.

Tags are written into the file without touching anything else. Camera data, dates and GPS
are kept, and existing keywords are merged, not replaced:
- JPEG: EXIF `XPKeywords` (shown as *Tags* in Windows Explorer) plus XMP `dc:subject` and
  `lr:hierarchicalSubject` (Lightroom, digiKam, Bridge, darktable, …)
- PNG: XMP (iTXt chunk)
- HEIC/WebP/GIF/etc.: an `.xmp` sidecar next to the file

What happens depends on where the photos came from:

| Source | Move into folders | Write tags |
|---|---|---|
| **pCloud** | folders created next to the photos in pCloud, files moved | re-uploaded in place (pCloud keeps the old version), modified date preserved |
| **Open a folder** (desktop Chrome/Edge) | files moved into sub-folders right there | written in place |
| **Pick photos / folder** (Android, Firefox, Safari) | ZIP download with the folders inside | tagged copies in the ZIP |

Browsers on Android can't move files on the phone's storage. On a phone, use **pCloud** to sort in
place, or take the ZIP.

## pCloud

pCloud doesn't hand out plain API keys. You can connect in three ways (all inside the app):

1. **Access token.** Paste an OAuth access token if you already have one.
2. **Sign in with pCloud.** Create a free app at <https://docs.pcloud.com/> (*My applications*),
   add this app's URL as a redirect URI, and paste its *Client ID*. It's the cleanest option and
   your password never touches the app.
3. **Email & password.** The app gets a session token from pCloud directly. This doesn't work with
   two-factor login.

The US vs EU region is detected automatically. The token is stored only in your browser's
localStorage. Use *Disconnect* in Settings to remove it.

## Running it

It must be served over **https** (or `localhost`), not opened as a file.

```sh
cd deckhand
python3 -m http.server 8000      # then open http://localhost:8000
```

To use it on your phone, host the folder anywhere static, e.g. GitHub Pages: push this folder to a
repo, then *Settings → Pages → Deploy from branch*. Open it in Chrome on Android, then
*⋮ → Add to Home screen / Install app*. It then runs full-screen and works offline (except pCloud).

## Files

```
index.html, styles.css      app shell and the whole skeuomorphic look
js/main.js                  wiring: sources, pCloud connect, filing dialog, settings
js/desk.js                  home screen: photo box, folder tree, pile menus
js/deck.js                  the swipe deck: drag physics, stamps, toss-to-tray animation, undo
js/store.js                 sorting tree, assignments, persistence
js/sources.js               device folders/pickers, pCloud API client, thumbnails
js/apply.js                 move/tag/zip engine
js/meta.js                  EXIF XPKeywords + XMP writer for JPEG/PNG, sidecars
js/zip.js                   tiny ZIP writer
sw.js, manifest.webmanifest installable PWA + offline shell
```
