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

### Folder, tag or nothing: per pile

Every pile you make is a **📁 folder**, a **🏷 tag**, or **⊖ nothing**:

- **Folder → sub-folder of the parent** (default): `Sorted/Main/Family`.
- **Folder → custom path**: any path inside the folder you opened, e.g. `Archive/Misc`.
  On pCloud, start it with `/` to go from the top of your pCloud (`/Trips`).
- **Folder → Choose in pCloud…**: browse your pCloud (connecting if needed, with *New folder
  here*) and pick the folder. This works even when the photos come from your device: when you
  file away they're uploaded into that pCloud folder. With *Open a folder* they're
  then removed from the device folder (it's a move); with the ZIP option they're uploaded and left
  out of the ZIP, and the originals stay put.
- **Tag**: the photo isn't moved for this pile (it stays in the parent pile's folder, or where it
  is). The pile name is saved as a tag in the tag database instead.
- **Nothing**: no folder and no tag. The photos stay where they are (or, inside a folder pile, go
  where that pile puts them). Handy for "keep as is" or "not now" piles: they count as sorted,
  but filing away leaves them alone. Your own tags (♥, NSFW…) on those photos are still saved.

Set it when you split a pile, or change it later from the pile's **⋯ → Name, folder, tag or nothing…**

### Several piles at once

When you split a pile you can pick **Two piles** (swipe right / left, as above) or
**Several piles** (e.g. Family · Travel · Pets · Food). A several-pile deck shows a rack of
numbered trays: **tap a tray**, **drag the print onto it**, or press **1–9**.
Switch on **Several** to send one photo to more than one pile: tap the trays, then **Send to N**.
When filed, it's moved into the first folder and copied into the others, and it gets every
pile name as a keyword.

### Tags

The **tag button** (or **T**) opens a rack of tags for the photo on top of the deck.
On a wide screen (laptop, tablet in landscape) it's a side panel next to the deck: nothing is
dimmed, it stays open while you keep sorting and follows the photo on top (**T** or **Esc** closes
it). On a phone in portrait it's a short sheet, and the photo shrinks into the space above it so
it's always fully visible. The tags are:
`needs-editing`, `wrong-date`, `favorite`, `duplicate`, `blurry`, `to-print`, `private`, plus any
you add. Tags are separate from piles. They hang on the print while you sort, show up on the
cork board on the desk (tap one to see its photos), and are saved in the tag database when you
file away (see below). Edit the list from the desk's cork board.

### Viewer: browse by tag

The **Viewer** (the photos button at the top of the desk, or tap any tag on the cork board) is a
separate album view. Pick tags in the rail at the top: one tag shows its photos, several show
photos with **any** or **all** of them; *untagged* finds what you haven't tagged yet. Tag piles
count as tags too. Tap a print to see it big: swipe or ← → through the matching photos,
♥ / **H** to favourite, the tag button / **T** to change tags, and tap a tag under the photo to
jump to everything with that tag. NSFW photos stay veiled until you tap them (if blurring is on).

### ♥ and NSFW

Next to undo and later there are two quick buttons: **♥** tags the photo `favorite` and **18+**
tags it `nsfw` (keys **H** and **N**). The print gets a sticker, and NSFW thumbnails are blurred on
the desk and in the trays (switch that off in Settings).

### Pile size

Piles look as thick as they are: the deck has paper edges under the top print that thin out as
you sort, and the trays and the little stacks on the desk grow as photos land in them.

| Gesture | Does |
|---|---|
| Swipe / tap right tray / → | named pile |
| Swipe / tap left tray / ← | the rest |
| Swipe up / ↑ button / ↑ | later (bottom of the deck) |
| ♥ button / H | favourite |
| 18+ button / N | NSFW |
| Tag button / T (1–9 inside the rack) | tags |
| Tap tray / drag onto tray / 1–9 | several-pile decks |
| S, then trays, then Enter | send to several piles |
| ↶ button / Z | undo |
| Tap card / Space | view big |
| Android back | close sheet / leave deck |
| 💾 button / Ctrl+S | save progress |

### Saving progress

Your piles and decisions are kept in the browser as you go. The **💾 Save** button (on the desk and
in the deck) makes a checkpoint without filing anything:

- always saved in this browser;
- with pCloud, also uploaded as `.deckhand-session.json` into the folder you're sorting. Open the
  same folder on another device and it offers to **resume** that session;
- **Backup file** / *Settings → Download session file* gives you a JSON you can load again with
  *Load session file*.

Nothing touches your photos until you press **File away**.

## Filing away

**File away** can **move into folders**, **save tags**, or both. Tags saved are: tag piles,
♥ favourite, NSFW and your own tags. Tick *Also add folder-pile names as tags* to tag folder
piles too.

### The tag database

Tags go into **one file, `deckhand-tags.json`**, not into your photos. The photo files are never
opened for writing to tag them, so tagging can't damage them.

- **Where:** at the top of your pCloud whenever pCloud is connected (also when the photos come
  from your device). Without pCloud: in the folder you opened, or inside the ZIP.
- **What's in it:** one entry per photo, by pCloud file id (`pcloud:12345`) or device path
  (`device:Camera/IMG_0001.jpg`), with its name, full path and tags. It's plain, readable JSON.
  Photos that are moved or copied by File away are recorded at their new place.
- **Backups:** every time the database is saved, the previous version is first copied into
  `deckhand-tags backups/` as `deckhand-tags backup 1.json` … `5.json` (a free slot, otherwise the
  oldest one is reused), so the **last 5 versions** are always there. The new file is checked
  before it's written. On pCloud, each overwrite also keeps pCloud's own file history.
- **If it gets damaged** (unreadable), it is never written over: it's kept aside as
  `deckhand-tags damaged <date>.json` in the backups folder and the newest good backup is used.
- **Reading it back:** when you open photos, tags from the database are put on the photos you
  haven't tagged in the app, so another device (or a fresh browser) picks them up.
- **Settings → Tag database:** *Save tags now* (no files moved), *Load tags from database*, and
  *Backups…* to restore one of the 5 (the current version is backed up first, so a restore can be
  undone too).
- If saving fails (offline, say), the changes are kept in the app and saved next time.

### Writing tags into the files (advanced, off by default)

Under **Advanced** there's *Also write tags into the photo files*, for apps like Windows Explorer
or Lightroom that read keywords from the file. It asks before changing anything. Tags are
written into the file without touching anything else. Camera data, dates and GPS are kept, and
existing keywords are merged, not replaced:
- JPEG: EXIF `XPKeywords` (shown as *Tags* in Windows Explorer) plus XMP `dc:subject` and
  `lr:hierarchicalSubject` (Lightroom, digiKam, Bridge, darktable, …)
- PNG: XMP (iTXt chunk)
- HEIC/WebP/GIF/etc.: an `.xmp` sidecar next to the file

What happens depends on where the photos came from:

| Source | Move into folders | Tag database | Tags in files (advanced) |
|---|---|---|---|
| **pCloud** | folders created next to the photos in pCloud, files moved | pCloud top level | re-uploaded in place (pCloud keeps the old version), modified date preserved |
| **Open a folder** (desktop Chrome/Edge) | files moved into sub-folders right there | pCloud top level if connected, else that folder | written in place |
| **Pick photos / folder** (Android, Firefox, Safari) | ZIP download with the folders inside | pCloud top level if connected, else in the ZIP | tagged copies in the ZIP |

Browsers on Android can't move files on the phone's storage. On a phone, use **pCloud** to sort in
place, or take the ZIP.

## Safety: what can and can't touch your files

Only **File away** ever changes photo files. Sorting, undo, removing piles or levels, Reset / Start
over, loading or saving a session, saving tags, and disconnecting pCloud never touch a photo.
Nothing in the app ever asks pCloud to delete anything.

The only files Deckhand ever saves over are its own: the session file, `deckhand-tags.json` and the
5 backup slots in `deckhand-tags backups/` (and each of those is backed up before it's replaced).

When filing:
- a photo is only removed from its old place after its new copy is completely written (or pCloud
  has confirmed an upload of the full size), and only if the file at that name is still the one
  that was loaded;
- names are never reused: an existing file or `.xmp` sidecar is never overwritten (`IMG (2).jpg`,
  `IMG.HEIC.xmp`, …);
- only one filing run can happen at a time, and the back button can't interrupt it;
- tags go into the tag database by default, so photos aren't rewritten to tag them. If you turn on
  *write tags into the photo files*, every byte of the image is kept and only keywords are added.

Worth knowing:
- on your device, moves and in-place tag writes don't go through the recycle bin. On pCloud,
  overwritten files keep their previous version;
- with "Open a folder", a photo filed only into a pCloud-folder pile ends up only in pCloud;
- moved or tagged files on your device get today's "modified" date (the date taken inside the
  photo is kept);
- session files are checked before they're loaded, and the pCloud sign-in only accepts a token the
  app itself asked for;
- the pCloud token is kept in this browser's storage. On a shared `*.github.io` address, other
  pages of the same GitHub account can read it, so use your own domain if that matters to you.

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
js/desk.js                  home screen: photo box, folder tree, pile menus, split dialog
js/branch.js                the "folder, tag or nothing?" editor for a pile (sub-folder / custom path)
js/session.js               Save button, pCloud session file, session backup/restore
js/pcloudui.js              pCloud connect sheet and folder browser (source picker and pile folders)
js/deck.js                  the deck: swipe & drag physics, stamps, trays, several-pile mode, undo
js/tags.js                  the tag rack (side panel on wide screens, sheet on phones) and the tags on prints
js/viewer.js                the viewer: filter by tags, contact sheet, big photo with swipe
js/store.js                 sorting tree, assignments, persistence
js/sources.js               device folders/pickers, pCloud API client, thumbnails
js/apply.js                 move/tag/zip engine
js/tagdb.js                 the tag database: deckhand-tags.json, 5 rotating backups, restore
js/meta.js                  EXIF XPKeywords + XMP writer for JPEG/PNG, sidecars
js/zip.js                   tiny ZIP writer
sw.js, manifest.webmanifest installable PWA + offline shell
```
