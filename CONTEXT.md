# Media Player PWA - Project Status & Context

## Project Overview
A PWA media player web app that plays audio and video files, built with React + TypeScript + Vite + Tailwind CSS + Zustand. Hosted on GitHub Pages at `https://quirel64.github.io/media-player/`.

**User has iOS devices + Windows laptop only** — no Mac, no Apple Developer account. This is why PWA was chosen over Tauri.

## Architecture — FINAL (Arena same-element)
- **Storage**: OPFS for file blobs, IndexedDB for metadata (tracks, playlists, settings)
- **Audio engine**: ONE permanent `<audio>` (`controls=true`, hidden offscreen, `audioSession.type='playback'`) that swaps `src` track <-> duration-matched silent placeholder on the SAME element (no second element, no cross-element play). Silent WAV generated via `src/lib/silentAudio.ts` (`createSilentWavUrl`, 60min cap, 8kHz/4kHz, ~2MB for 125s). `HOLD_RATE=0.0000001` (4 months per second) so visual bar doesn't drift even though `rAF` stops when PWA hidden.
- **Video display**: For video files, a `<video>` element is created but kept **paused** and seek-framed via `requestAnimationFrame` to show the correct frame when `sourceKind==='track'` and `!paused`.
- **iOS session keeping**: Same-element handoff — `play` → `src=track`, `pause` → `src=silent placeholder` at `frozenPos` with `HOLD_RATE`, `resume` → `src=track` at `frozenPos`. All `play()` calls happen synchronously in the `MediaSession` action callback before any `await`, so PWA keeps activation (fixes `AbortError` cross-element). Queued `transitionRef`/`queuedCommandRef` handles overlapping `seek→100%`/`next` spam. `setPositionState` always with `trackDuration` + `frozenPos`, `publishPosition` not dependent on timers.
- **State**: Zustand store (`playerStore.ts`)
- **Shuffle**: weighted no-repeat cycling (Efraimidis–Spirakis keys, `src/lib/shuffle.ts`); per-track `shuffleWeight` biases position
- **Media Session API**: Lock screen controls, metadata (single artwork `src/lib/artwork.ts` now, no play/pause toggle), seek bar
- **PWA**: vite-plugin-pwa, service worker, GitHub Actions deploy

## iOS-Specific Behavior (CRITICAL - Read this first)

### What works
- **Lock screen interface**: ±10s skip buttons + working seek bar — achieved with `<audio>` element only (no hidden `<video>` needed)
- **Background playback**: `<audio>` element plays in background on iOS lock screen
- **Next track auto-advance**: Works when track finishes (even with screen off in PWA)
- **Shuffle/Repeat**: Work correctly
- **Seek bar drag**: Works on both mobile and desktop
- **Play button sync**: App play button stays in sync with iOS native controls
- **Track selection + delete**: Works on mobile
- **Lock screen persists across restarts**: Force-close → reopen → play → lock screen still shows correct interface

### Key Breakthrough: Single Playing Element
**Previous approach (broken)**: Both `<audio>` and `<video>` played simultaneously → dual-instance, pause conflicts, iOS confusion about session type.

**Current approach (working)**: Only `<audio>` plays. `<video>` stays paused and is seek-framed via `requestAnimationFrame` for visual display. One playing element = no conflicts.

This was validated by a standalone test app (`custom-lock-screen-media-player`) that proved `<audio>` alone gives the correct lock screen interface with working seek bar.

### Lock Screen Button Modes
iOS lock screen buttons are determined by which MediaSession action handlers are registered:

| Mode | Handlers | Lock Screen UI |
|------|----------|----------------|
| `skip10` | `seekbackward`/`seekforward`/`seekto` | ±10s round arrows + working seek bar |
| `prevnext` | `previoustrack`/`nexttrack` | << >> chevrons + seek bar (user confirmed seek bar still works!) |
| `both` | All four handlers | **BUGGY** — inconsistent behavior between iOS versions |

**Our current config**: `skip10` mode (only `seekbackward`/`seekforward`/`seekto`). User confirmed seek bar works with both modes, disproving earlier theory that `prevnext` breaks the seek bar.

**Known issue**: Registering both `seekbackward`/`seekforward` AND `previoustrack`/`nexttrack` simultaneously causes inconsistent behavior. The test app explicitly warns: "This mirrors an easy-to-fall-into bug... Behavior becomes inconsistent between iOS versions / web vs installed-PWA."

**Future enhancement**: Toggle between `skip10` and `prevnext` modes in settings. Test app has this implemented as a simple `setMode()` toggle. 
**has been completed**


### Known iOS Limitations (NOT fixable by us)
1. **PiP ("beeld in beeld")**: Does NOT work in standalone PWA mode (WebKit bug 303885). Only works in Safari browser mode. This is an Apple bug.
2. **Fullscreen**: iOS native video player handles fullscreen via its own zoom arrows (blue arrows in top-left). Our custom button was conflicting — now removed.
3. **webkitdirectory (folder select)**: Only works on iOS 18.4+. Older iOS shows file picker instead.
4. **PWA audio lock screen controls**: *Fixed* — previous WebKit Bug 261858 (controls dead after ~30s paused) is now fixed via same-element silent placeholder (26m+ gaps proven: `13:31:55` `7.99s` → `13:57:56` resume `7.99s`, `11:12:28` `93s` → `11:40:16`, `13:31` `HOLD_RATE 1e-7`). Must still use single-element, `HOLD_RATE 0.0000001`, and sync `play()` in action callback.
5. **"Both" mode registration**: Registering both `seekbackward`/`seekforward` AND `previoustrack`/`nexttrack` simultaneously causes inconsistent lock screen UI. Only register one set at a time.

### File Picker on iOS (CRITICAL)
iOS Safari has a known bug where dynamically created `<input type="file">` elements:
1. **MUST be appended to the DOM** (not just created with `createElement`)
2. **MUST use `addEventListener('change', ...)`** not `.onchange = ...`
3. Should be removed from DOM after use

Current implementation in `useFolderPicker.ts` handles this correctly.

### What We Removed (and Why)
- **Web Audio API** (`AudioContext`, `GainNode`, `MediaElementAudioSourceNode`): Originally removed — it interfered with iOS media session tracking in the old two-element design. Reintroduced (2026-12-03) **only as an iOS output path** (`src/lib/audioGain.ts`): iOS ignores `HTMLMediaElement.volume` entirely, so per-track/global volume needs a GainNode there. Desktop still plays the element directly. A routed element cannot be un-routed, so the path is chosen at element creation and falls back via Logs `Gain: Off` or `?audiogain=off`.
- **Hidden `<video>` for audio files**: Confused iOS about session type. Audio files now use only `<audio>`.
- **`navigator.audioSession.type = 'playback'`**: Initially removed, then **restored** — needed for the PWA/OPFS setup to keep sessions alive.
- **`previoustrack`/`nexttrack` handlers**: These hide the ±10s skip buttons on iOS lock screen.
- **Per-track volume**: 0–100% multiplier on the global volume (`global × track`, clamped to 1). Windows/Android use `el.volume`; iOS uses a Web Audio `GainNode` because WebKit silently ignores element volume. Applied before every load so a quiet track never starts loud for a frame.
- **Dual-element silent anchor** (second `<audio>` at 0.001 with `handoff`, `pinAnchor`, `watchdog`) + **single-element freeze** (`volume 0.001` pin): Removed — PWA `AbortError` cross-element and bar drift to `131` while audio at `22.7`. Replaced by same-element silent placeholder (one permanent `<audio>` swaps `src` track<->WAV, `HOLD_RATE 1e-7`, duration-matched, not OPFS).

## File Structure
- `src/hooks/useAudioEngine.ts` — Core engine: `<audio>` source of truth, `<video>` seek-framed for display, play/pause/seek/next/prev
- `src/hooks/useMediaSession.ts` — Lock screen handlers: `play`/`pause`/`seekto` + `skip10` *or* `prevnext` (single artwork `getPlayingArtwork`, no toggle).
- `src/hooks/useFolderPicker.ts` — File picking, OPFS storage, IndexedDB persistence
- `src/stores/playerStore.ts` — Zustand state (queue, shuffle, repeat, volume)
- `src/lib/opfs.ts` — OPFS read/write/delete
- `src/lib/idb.ts` — IndexedDB for tracks, playlists, settings
- `src/lib/shuffle.ts` — Weighted shuffle (Efraimidis–Spirakis), track ID generation
- `src/lib/audioGain.ts` — iOS volume routing: AudioContext gain graph, mode toggle (`?audiogain=`), context/resume logging
- `src/lib/types.ts` — Track, Playlist, RepeatMode types
- `src/lib/format.ts` — Shared utilities (formatTime)
- `src/lib/artwork.ts` — SVG artwork generation for MediaSession lock screen (music note for playing, pause icon for paused)
- `src/components/player/PlayBar.tsx` — Bottom controls (seek, play, shuffle, repeat)
- `src/components/player/NowPlaying.tsx` — Video player / audio art display
- `src/components/playlist/TrackList.tsx` — Track list with selection mode
- `src/components/layout/Layout.tsx` — Fixed nowPlaying + scrollable content
- `src/components/layout/BottomNav.tsx` — Mobile tabs (Add/Library/Playlists)
- `src/components/ui/Toast.tsx` — Error/info/success toast notifications
- `src/App.tsx` — Main app, tab management
- `vite.config.ts` — `base: '/media-player/'`, PWA plugin config
- `.github/workflows/deploy.yml` — GitHub Pages deploy

### Test Projects (reference, not deployed with main app)
- `custom-lock-screen-media-player/` — DeepSeek's test app with mode toggle, event log, lock screen preview
- `custom-lock-screen-media-player-the-new-one/` — ChatGPT Sol patched test app (**PWA handoff fixes**: timeupdate pinning, 0.0001 playbackRate, anchor pause→resume, hard-release anchor, watchdog retries) → deployed at `https://quirel64.github.io/custom-lock-screen-media-player/`

## Library Ordering & Display (2026-09-06)
**Previous behavior (bug):** `processFiles` appended new batch via `[...existingQueue, ...tracks]` (`useFolderPicker.ts:87`) so in-session you saw them at the end, but `loadSavedTracks` used `getAllTracks()` (`idb.ts:80`) which returns IDB key order (sorted by `id`). With UUID `id` (`shuffle.ts:63`) that order is random lexicographic -> reload scattered tracks (e.g. `[Vocaloid] Humans Are Cats...` at 30 and 34 in screenshot) and duplicates not bundled.

**Current fix (v1.1.0+):** Each `Track` now has `createdAt: number` (`types.ts:11`, `useFolderPicker.ts:66` `baseTime+idx`). `TRACKS_STORE` has `by-createdAt` index (`idb.ts:4-15`, `DB_VERSION 3`, upgrade `idb.ts:35`). `getAllTracks()` sorts by `createdAt` (`idb.ts:122`), and `loadSavedTracks` prefers `getPlaylist('library').tracks` (`useFolderPicker.ts:236`) which is the exact insertion-order array (`useFolderPicker.ts:138`). Old tracks without `createdAt` are backfilled on first load. Result: refresh preserves upload order (second batch stays at end, duplicates at insertion point, not scattered).

**Library vs Playlist:** Current `Library` tab (`TrackList.tsx:26`) is a flat queue view (like a playlist) — not a grouped library. Queue order = playback order (`playerStore.ts` `currentTrackIndex`, `getNextTrackIndex`). This is correct for now/next/shuffle but confusing for browsing 64 tracks. Makeover plan: keep queue as "Now Playing Queue" and introduce Library views (group by `folderName`/`album`/`artist`, collapsible sections, filter/search, sort toggles: date added (`createdAt`), A-Z, size, duration). Duplicates will show separately (UUID ensures separate) but grouping will make them findable; optional "bundle duplicates" toggle later.

## Testing Notes
User tests on iOS device (iOS 26.2, Brave + Safari) and Windows laptop.
- PWA version: Add to home screen, standalone mode
- Web version: In-browser
- Last verified 2026-09-15: Video app-switcher seek sync works, `HOLD_RATE 1e-7` bar frozen, lock `visible` anchor inverted `||` but 1-press toggle via `remotePauseOrResume`, `hidden` anchor correct `>`, control center/Windows always `||` (parked). Session survives 30s+ only with `HOLD_RATE` silent anchor.
- Repo: https://github.com/Quirel64/media-player

## Current Baseline — 2026-09-15 (lock screen parked, video fixed)
**Goal**: Keep PWA functional on iOS 26.2 — video in sync, audio no stutter, lock usable with 1 press even if icon inverted.

- **Video**: Fixed app-switcher drift. `onVis hidden` pauses video, `visible` seeks `v.currentTime = audio.currentTime` if drift >0.15 then `v.play()` (`src/hooks/useAudioEngine.ts:582`). `activateSource` now seeks video to `frozenPos`/`media.currentTime` on track resume. Baseline `videoSync` nudge still disabled — dual-play muted video is enough, no stutter. Tested: swipe to app switcher while track playing → audio ahead, return → `visible video seek to audio` re-syncs.
- **Audio stutter**: Fixed — `activateSource`/`play` no longer `hardSync`/`nudge` video while track; video stays paused/seek-farmed or muted playing without rate nudging. No seek storm.
- **Lock screen — known inversion (parked)**: `pause in-app (visible) → anchor` publishes `paused + HOLD_RATE` correctly (`src/hooks/useAudioEngine.ts:129` `pre/post-publish anchor paused`) but iOS 26.2 PWA **visible-created anchor shows `||` (playing) instead of `>`**. `hidden`-created anchor (pause via lock while `hidden`) shows `>` correctly. Logs prove: `11:42:36 hidden anchor refresh paused` is `>` for 1s then flips to `||` via iOS itself; `HOLD_RATE=0` makes bar run to end and kills session after 30s (`speelt niets af`), `1e-7` keeps bar frozen but still `||`. Control Center + Windows PWA **always show `||`** regardless of `paused`/`playing` — separate MediaSession view, not fixable with one `playbackState`. Resilient toggle `src/hooks/useMediaSession.ts:42` + `remotePauseOrResume` (`src/hooks/useAudioEngine.ts:276` `anchor→play else pause`) makes **1 press always toggles** even when icon inverted, so functional. `HOLD_RATE=1e-7` required to keep session alive past 30s — `truly paused (rate 0)` kills session (`14:57:14` `owner=idle` after 30s, `speelt niets af`).
- **Pending**: Re-enable smooth fullscreen + `videoSync` nudge once lock icon is revisited; lock `>` perfect would need `visible`→`hidden` deferred anchor swap (tested `806f395` but keeps audio playing audibly after in-app pause until lock, so reverted).

## Open Issues
1. Tracks may not persist after closing/reopening app (IndexedDB/OPFS possibly cleared by iOS) *fixed*
2. Old videos (16+ years) may have missing duration metadata
3. Audio files sometimes don't save when adding via file picker (intermittent) — same root as 1/4, fixed via same persist hardening
4. **File persistence bug — FIXED 2026-09-05**: Second folder force-close loss. Root: `tx.done` not flushed before iOS suspend + duration probing delaying first durable write. Fix: early `saveTracks(combinedEarly)` with `duration 0` before probing, gesture-kept `requestPersistentStorage()` (`useFolderPicker.ts:52,178`), verify `getAllTracks()` count + retry, `App.tsx` `visibilitychange`/`pagehide` flush, `idb.ts:58` per-track fallback.
5. **Session keeping — SOLVED** 2026-08-30: Same-element silent placeholder (Arena) with `HOLD_RATE 1e-7` — gaps `26m` `7.99→7.99`, `28m` `93→93`, `22m` `13.4→13.4` on PWA, no `AbortError`, `5h` `28125KB` placeholder still swaps in `0.5s`. In-app `ended`/`seek 100%` and lock `nexttrack` both `track resumed @0.03s` with one tap.
6. **Same-name resume — FIXED 2026-09-05**: `generateTrackId` was `${name}-${size}-${lastModified}` (`shuffle.ts:63`) -> colliding IDs for same-name files overwrote `TRACKS_STORE` and `prevTrackIdRef` treated `song.mp3` -> `song (1).mp3` as same track, kept `frozenPos`. Fix: UUID `crypto.randomUUID()` per upload, `fileName` still deduped via `getUniqueFileName`.
7. **Library reorder on reload — FIXED 2026-09-06**: 64-track screenshot showed duplicates at 30/34 after restart. Root: `getAllTracks()` key-order (UUID random) scattered insertion order. Fix: `Track.createdAt` + `by-createdAt` index + playlist-first load (`useFolderPicker.ts:236`, `idb.ts:122`). Library vs Playlist confusion noted — see `## Library Ordering & Display`.
8. **Storage not freed on deletion — FIXED 2026-09-15**: `navigator.storage.estimate().usage` stayed at ~1088MB after deleting all tracks via the app. Root: `clearAllTracks()` only did `db.clear(TRACKS_STORE)` (doesn't release IndexedDB pages), `clearOPFS()` silently failed if `removeEntry` threw, and service worker caches weren't cleared. Fix: `clearAll()` now calls `resetDB()` (deletes and recreates the entire IndexedDB database) + `clearOPFS()` with iterative fallback + `caches.keys()`/`caches.delete()` for service worker caches + logging. `getStorageEstimate()` exposed on `window` and `debugOPFS()` on `window` for console debugging. "Check Storage" button added to EventLog.


## Storage Diagnostic — 2026-09-15
**Key finding**: `navigator.storage.estimate().usage` (our website's storage) ≠ Safari "Documents and Data" (total Safari storage including other websites + cache).
- Fresh install: `estimate().usage` = 0.42MB, `quota` = 39322MB
- After uploading tracks: `estimate().usage` = 1088.79MB (matches track size)
- After deleting tracks via app: `estimate().usage` = 1088.82MB (NOT freed!)
- After clearing webdata via Settings: `estimate().usage` = 0.42MB (freed)
- Windows: 29.16MB usage with 318 files from an earlier build still in OPFS/IndexedDB

**Root cause**: `clearAll()` used `db.clear(TRACKS_STORE)` and `db.clear(FILES_STORE)` which don't release IndexedDB pages. `clearOPFS()` silently failed if `removeEntry` threw. Service worker caches weren't cleared.

**Fix applied** (all in `clearAll()`):
1. `resetDB()` — deletes and recreates the entire IndexedDB database (`deleteDatabase` + `openDB`) to release pages
2. `clearOPFS()` — iterative fallback if `removeEntry` fails, with logging
3. `caches.keys()` + `caches.delete()` — clears all service worker caches
4. `getStorageEstimate()` — exposed on `window` for console use
5. `debugOPFS()` — exposed on `window` for console use
6. "Check Storage" button in EventLog — calls both and logs results

**Diagnostic commands** (console): `await getStorageEstimate()` and `await debugOPFS()`

## iOS Session Keeping — Complete Research Summary — FINAL (Arena + your tweak)

### What we've proven through testing:
1. **A playing element is REQUIRED** — Without any `audio` `playing` (even silent), PWA kills session after ~30s (WebKit 261858). `volume 0.001` not `muted` is required.
2. **Two elements at once = seek bar fighting** — iOS merges timelines. `0.25` still drifted visually; `1e-7` (your test) is effectively frozen (~4 months/sec).
3. **Cross-element handoff is rejected on PWA** — `anchor.play()` → `AbortError` on `PWA` `home-screen standalone` but not Safari tab. Same-element `src` swap keeps the `MediaSession` activation because `play()` is called synchronously before `await`.
4. **Duration-matched silent on same element fixes both** — `125.2s` track → `125.2s` silent at same `currentTime`, `HOLD_RATE 1e-7`, `setPositionState(trackDuration, frozenPos, HOLD_RATE)` stays `22.7` not `131`, one tap `▶️` resumes.
5. **`rAF` stops when PWA hidden** — correctness can't depend on rewind timers; `timeupdate` pin is best-effort but `frozenPos` is authoritative.

### The correct approach — FINAL (Arena same-element, your 1e-7 tweak):
**One permanent `<audio>` swaps `src` (no second element):**
1. **Duration-matched silent WAV** on same element: `createSilentWavUrl(trackDuration)` `src/lib/silentAudio.ts:12` capped `60min` (`8kHz`/`4kHz`), `~2MB` for `125s`, not `OPFS` — `5h` `28125KB` still swaps in `0.5s`.
2. ** `play()` → `src=track` at `frozenPos`**, `pause()` → `src=silent` at `frozenPos` with `HOLD_RATE 0.0000001` (your test: `0.25` still drifted, `1e-7`=4 months/sec). Both `play()` calls happen **synchronously** in the `MediaSession` `pause`/`play` callback before any `await` — keeps PWA activation, no `AbortError`.
3. **Queued transitions** `transitionRef`/`queuedCommandRef` `src/hooks/useAudioEngine.ts:82` handles `seek→100%`/`next` spam that gave `speelt niets af`; `transitionToken` guards stale `loadTrack` gens.
4. **No pin needed** — `frozenPos` is authoritative, `setPositionState(trackDuration, frozenPos, HOLD_RATE)` while anchor, `1` while track. Bar stays `7.99` for `26m` `13:31:55→13:57:56`, not `131`.

### The flow:
```
PLAYING: audio.src = track blob, playbackRate=1, setPositionState(duration, currentTime,1), video muted playing alongside if video
PAUSE (tap || in-app or || on lock while playing): frozenPos = currentTime, ensureAnchor(duration) → activateSource('anchor', silentUrl, frozenPos) → media.src=silent, load, play() sync → owner=anchor, playbackState=paused, lock shows ▶️ (paused) but audio technically playing silent at HOLD_RATE
RESUME (tap ▶️ while anchor OR either lock button while inverted): activateSource('track', trackUrl, frozenPos) → media.src=track, load, play() sync → owner=track, playbackState=playing, video resumes, bar rate=1
```
Lock `play` and `pause` both route via `remotePauseOrResume` `src/hooks/useMediaSession.ts:35` / `src/hooks/useAudioEngine.ts:276` (resilient to iOS 26.2 inverted icon where `||` shows while anchor).

## Fix 2026-09-14/15 — iOS 26.2 lock icon + frozen bar + video-keep-playing + app-switcher drift
**Root 1 — bar/video**: `activateSource` set `playbackState` after `await` and `onPlaying` raced; `video` not seeked on resume, so app-switcher `hidden` pause left `audio` ahead of `video`.
**Root 2 — lock `visible` inversion**: `visible`-created `anchor` (in-app pause) publishes `paused + HOLD_RATE` correctly but iOS 26.2 PWA shows `||` instead of `>` until ~1s later flips; `hidden`-created `anchor` (pause via lock while hidden) shows `>` correctly. `HOLD_RATE 0` makes bar run to end and kills session after 30s (`14:56:20` `truly paused` → `speelt niets af`), `1e-7` keeps it but still `||` when visible.
**Fix**: `activateSource` + `play` now `publishPosition` before `playbackState` + `post` + `re` + `500ms` publishes; `onPlaying`/`onTimeUpdate`/`visibility` enforce `paused/HOLD_RATE` vs `playing/1` + `v.pause()`/`v.currentTime=frozenPos` while anchor, `v.currentTime=audio.currentTime` + `v.play()` while track; app-switcher `visible` does `drift>0.15` seek; `useMediaSession.ts:42` both center buttons → `remotePauseOrResume` so 1 press toggles even when inverted. `806f395` deferred `pendingAnchor` tested but kept audio playing audibly after in-app pause, so reverted to immediate swap. Parked control center/Windows `||` always. Builds `390-392kB`.


8. **Duration carryover bug — FIXED 2026-09-15**: double-tapping a track or next-track caused the bar duration to carry over from the old track. Root: `onTimeUpdate` overwrote `frozenPosRef.current` back to the stale position between `loadTrack` resetting it and `play()` reading it. Fix: `loadTrack` seeks `mediaRef.current.currentTime = 0` so `onTimeUpdate` updates `frozenPosRef` to 0. Also reads `media.duration` directly if `media.src` is unchanged so `onLoadedMetadata` is not needed.
9. **Playlist dupe video black screen — FIXED 2026-09-15**: playlist duplicate tracks (same `fileName`, different `instanceId`) caused `play()` to revoke the cached blob URL and re-derive it. The video element `src` pointed to the revoked URL → black screen. Fix: `activateSource` now does `v.src = url; v.load()` for video tracks. Also changed URL revocation check from `prevTrackIdRef.current !== track.id` to `prevFileNameRef.current !== track.fileName` so same-file dupes do not trigger unnecessary revocation.
10. **Seek bar freeze — FIXED 2026-09-15**: double-tapping the same track left `trackDurationRef.current = 0` because `onLoadedMetadata` did not re-fire for the same `media.src`. Fix: `loadTrack` reads `mediaRef.current.duration` directly and sets `trackDurationRef.current`/`setDuration` if valid.

## Playlist feature — COMPLETE 2026-09-15
All core functionality verified on iOS 26.2 PWA + Windows:
- `PlaylistItem {id, trackId, order, addedAt}` dupes allowed, `Playlist {items}` ordered refs
- `usePlaylists.ts`: `createPlaylist`, `addTracksToPlaylist`, `deletePlaylist`, `playPlaylist`, `removeTracksFromPlaylist`
- `PlaylistsView.tsx`: Tracks/Queue/Edit modes, 2×2 thumbnails, playing indicator, Select All in header
- `AddToPlaylistSheet.tsx`: select tracks → choose/create playlist
- Library Select → Add to Playlist (clears selection + jumps to Playlists tab)
- Every track tap forces fresh load (`frozenPos=0`, `v.load()`, `instanceId`-based `loadTrack` re-trigger)
- Lock screen: `skip10` mode, `remotePauseOrResume` resilient toggle, `HOLD_RATE=1e-7` session keeping
- Build ~414kB. Known benign: `video resume failed` in logs (benign `onPlaying` `v.play()` rejection, caught silently)

## Fix 2026-09-16 — OPFS storage leak: permanently switched to IndexedDB
**Root cause**: OPFS (Origin Private File System) has a WebKit bug where `removeEntry()` deletes files but does not release disk space until Safari is force-closed and reopened. `navigator.storage.estimate()` stays high (~1GB) after deletion while Safari "webdata" drops to 3.2MB. This is WebKit bug 289754 and related OPFS storage management issues.

**Proof**: With OPFS enabled: documents and data = 1.22GB after uploading tracks, stayed at 1.22GB after deletion. With IndexedDB-only: documents and data dropped to 68.5MB after deletion. OPFS was the sole culprit.

**Fix applied — `src/lib/opfs.ts` deleted, all file operations now in `src/lib/idb.ts` with renamed functions**:
- `saveFileToOPFS` → `saveTrackFile`
- `getFileFromOPFS` → `getTrackFile`
- `getFileURLFromOPFS` → `getTrackFileURL`
- `deleteFileFromOPFS` → `deleteTrackFile`
- `clearOPFS` → `clearTrackFiles`
- `listFilesInOPFS` → `listTrackFiles`
- `debugOPFS` → `debugTrackFiles`
- All route through IndexedDB `FILES_STORE` via `saveFileBlob`, `getFileBlob`, `deleteFileBlob`, `clearFileBlobs`, `getAllFileBlobNames`
- `clearAll()` no longer shows Safari restart notification
- `useAudioEngine.ts`, `useFolderPicker.ts` updated to use new names
- `LibraryView.tsx`, `PlaylistsView.tsx` cleaned of stale imports and dead thumbnail code

**resetDB() fix**: Uses indexedDB.deleteDatabase(DB_NAME) directly instead of idb deleteDatabase
**Root cause details**: WebKit bug 289754 ("Files remaining in WebsiteData folder after removing all website data") was fixed in r292422@main (March 2025), but the underlying OPFS space-not-freed issue persists in Safari 26.2. OPFS uses Safari's internal file system storage which doesn't immediately release space on `removeEntry()`. IndexedDB does not have this issue.

**Diagnostic tools added**:
- "Check Storage" button in EventLog calls `getStorageEstimate()` + `debugTrackFiles()`
- `window.getStorageEstimate()` and `window.debugTrackFiles()` exposed for console testing
- `EventLog.tsx` footer documents console commands

**Thumbnails**: Restored in `LibraryView.tsx` and `PlaylistsView.tsx` — confirmed NOT the cause of storage issues.

**Remaining minor issue**: Safari documents and data grows ~1MB per app refresh (service worker cache / Safari cache). This is unrelated to our app's storage and is normal Safari behavior.

**Remaining minor issue**: Safari documents and data grows ~1MB per app refresh (service worker cache / Safari cache). This is unrelated to our app's storage and is normal Safari behavior.

## Planned Features (TODO)

### Track-level actions (context menu)
- [~] **Per-track volume on iOS — partially complete.** Desktop works via `element.volume`. iOS ignores it, and the only supported route (Web Audio `GainNode`) is **off by default** because Safari 27 replays audio after seeks/resumes ([WebKit 328316](https://bugs.webkit.org/show_bug.cgi?id=328316)) and can wedge/freeze the media pipeline on large files. Revisit when the upstream fix ships or a non-element iOS route exists. Code is kept behind `Gain: On` / `?audiogain=on`.
- [ ] **Lyrics** — auto-fetch lyrics (e.g. LRCLIB) and optionally translate. Metadata is now editable, so this is unblocked.

### Library / grouping
- [ ] **Manual group override** — pin a track to a custom group when auto-grouping misses it (per-track `groupOverride`, reuses the existing Groups view). Do **not** build a full separate grouping system — it overlaps with playlists.
- [ ] **Group play in group order** — play a group's members in group order rather than queue order (depends on grouping).

### Playback / queue
- [ ] **Stack / play-next** — re-scope to a lightweight *ephemeral* "play next" rather than a full per-playlist stack subsystem (append/reorder already covers most of it). Deferred until re-scoped.
- [ ] **Permanent library queue order** — playlist order is adjustable and saved; library session reorder exists, but a permanent custom library order still needs work.

### Video / visual
- [ ] **Video fullscreen** — tilt-to-fullscreen and/or a button. Architecture-sensitive (the video is a paused, seek-framed mask; prefer a CSS "theater mode" over native fullscreen).
- [ ] **Visual makeover** — animations, startup screen, menu clarity, larger tap targets. Deferred until the feature set is stable. Targeted feedback to fold in:
   1. Video takes too much space and the hide-video button was too small — consider a more targeted video mode / a swipe or arrow to hide.
   2. Lock-screen handler changes should also be reflected in-app (design TBD).
   3. Bottom hotbar is too small / hard to tap; one user wanted swipe-to-switch tabs (edge swipes conflict with Safari back/forward — test in PWA).
   4. ~~Search-bar focus zooms the page~~ (fixed: 16px input font-size).
   5. Queue/Group toggles and add-file buttons are easy to miss — enlarge tap targets.
   6. Drag inconsistency: in Order mode you can drag via hold *and* grips — decide which to keep.

## Completed Features (DONE)
- [x] **Track context menu + per-track actions** — 450ms hold on a row opens the menu; touch/pen gets the bottom sheet, mouse gets a cursor-anchored popover (flips on both axes at viewport edges, 10px margin, Esc/outside-click closes). Holding and moving >16px dismisses it and starts the existing reorder drag from that point (no grip needed; library + playlist queue rows; right-click works on desktop). Menu is suppressed in Select mode, playlist Edit mode, and the `+ Tracks` sheet.
    - **Edit track info** — title/artist/album written through `saveTrack`; mirrors into the library list, live queue and `originalOrder`, and the playlist view's resolved copies, so PlayBar/lock screen update immediately. `fileName` stays the blob key.
    - **Track volume** — per-track 0–100% multiplier on the global volume, clamped to 1 and applied before every load so a quiet track never starts loud for a frame. **Partially complete (2026-12-06): desktop-only for now.** Desktop uses `element.volume`. iOS ignores it; the Web Audio GainNode route is **off by default** because Safari 27 can replay/crackle after seeks and wedge the media pipeline on large files. `Gain: On` / `?audiogain=on` re-enables the experiment. Persisted as the `trackVolumes` setting (debounced 300ms). Routing is fixed at element creation, so changes need a reload.
    - **Shuffle weight** — 0.5×–5× stored as `Track.shuffleWeight`; `weightedShuffle()` builds orders with Efraimidis–Spirakis keys, so every track still appears once per cycle but heavy tracks land earlier more often. Used by toggle-shuffle, repeat-all refresh, and `syncShuffleToQueue`; every new cycle re-rolls fresh keys (weights unchanged), so the order differs each pass.
    - **Comparison switch** — `src/lib/menuStyle.ts` (`auto` / `popover` / `sheet`) settable via the Logs screen button or `?menu=popover|sheet`, so both layouts can be tested on one device.

**iOS per-track volume — device-verified 2026-12-05, with a WebKit caveat:** WebKit ignores `HTMLMediaElement.volume` (writes are silently discarded, getter stays 1), so iOS needs `AudioContext.createMediaElementSource -> GainNode -> destination`. iPhone checks passed: attenuation is audible at 100/50/0%, the level persists across refresh, and playback continues in Safari, the installed PWA, background/lock-screen, and with headphones; global volume/mute also work through the graph. The hardware **ringer/silent switch does nothing** (correct for `audioSession.type='playback'` media), while the phone's volume buttons scale the graph and the phone mute silences it. `Gain: Off` restores the old (no iOS volume) behavior, confirming the graph is the only difference. **Caveat:** Safari 27's `MediaElementAudioSourceNode` has a tap bug ([WebKit 328316](https://bugs.webkit.org/show_bug.cgi?id=328316); fix in open PR 79054) that can replay the file's start for ~1 s after a seek/resume. With `latencyHint: 'playback'` this showed as a silent track start, a burst of pre-seek audio when scrubbing, and a late stutter; the context now uses `'interactive'` and logs `baseLatency`/`outputLatency` so the two causes stay distinguishable. Device results after `'interactive'`: the silent first second is gone **in-app**, but remains on the **lock screen** (background audio buffer), and seek-while-playing still repeats/stutters in both. Seeking while **paused** is clean because it hits the silent anchor, and the resume loads the track fresh — the clue behind the `Seek flush` experiment (Logs toggle / `?seekflush=reload`), which reloads the track at the seek target after the seek settles to reset the tap. Device test of flush ON: the delayed repeat is improved but a short repeat/stutter remains (~1 s in-app, shorter on the lock screen), and the src splice can crackle, sometimes painfully (also on a plain lock-screen skip). **Click guard:** `duckAudioGain()` ramps the graph to zero before every audible src swap/reload and `restoreAudioGain()` fades back after `play()`; a 12 ms ramp plus an 18 ms wait keeps the old source down at the splice, and `setElementVolume` now ramps (~30 ms) instead of jumping. Duplicate PlayBar seek commits (touch + click) are ignored inside 150 ms, so the flush reload runs once. **Decision 2026-12-06: the gain route is OFF by default on iOS** (`Gain: Auto` = native path); `Gain: On` stays as an explicit experiment. Device testing kept the lock-screen repeat at the same length, kept a crackle that could sound louder than the app's own level, and found a new large-file failure: the app and lock screen freeze while loading, no audio plays, and subsequent tracks stay silent until restart. A routed `MediaElementAudioSourceNode` is the common factor (it makes WebKit hold/decode more of the media than the native pipeline), so the safe default is the native path. Per-track volume is therefore **partially complete**: fully working on desktop, blocked on iOS until WebKit ships the tap fix or a non-element iOS route becomes viable. `Seek flush` is effectively a no-op while the route is off.
- [x] **Skip-mode toggle** — switch ±10s vs prev/next lock-screen buttons.
- [x] **Playlists** — create/add/remove/reorder, duplicates allowed, thumbnails, Tracks/Queue/Edit modes, + Tracks picker (see `## Playlist feature — COMPLETE 2026-09-15` and `## Playlist Follow-ups`).
- [x] **Playlist ordering** — drag to reorder a playlist; order persists.
- [x] **Delete empty playlist** — Edit works at 0 tracks; Delete playlist lives in the edit action bar.
- [x] **Remove Delete in + Tracks** — the add sheet no longer offers track deletion.
- [x] **Library order persistence** — custom library order saved in IndexedDB (`libraryOrder`) and restored on boot.
- [x] **iOS input zoom** — inputs use 16px so focusing search/name no longer zooms.
- [x] **PWA status-bar blur** — switched to an opaque status bar (`black`) to sidestep WebKit #313800.

## Cleanup Phases — DONE 2026-09-27 (C, 1a/1b/1c, 3; Phase 4 struck off)
Verified on iPhone 12 (Safari-web + standalone PWA, separate IDB stores) + Windows laptop:
- **C**: `App.tsx` static idb imports (kills `INEFFECTIVE_DYNAMIC_IMPORT`); deleted dead `VideoSyncController` (`videoSync.ts`, ~5.6kB saved). Video stays in sync via leave-app-only recalibration (`drift>0.15` seek on visible). Two follow-up video fixes: anchor swap no longer loads silent WAV into `<video>` (black-screen on pause-outside); anchor→track resume skips `v.load()` when src already correct + pre-seeks (flash/black/resync on unpause).
- **1a transactional delete**: `prunePlaylistsForDeletedTrackIds()` removes deleted ids from EVERY playlist copy incl. `library` + resequences `order`; `App.handleRemoveTracks` simplified. Kills dud resurrection.
- **1b boot reconcile + truthful readout**: `loadSavedTracks` purges queue-leak metadata, missing-blob ghosts, orphan blobs; repairs `library` snapshot with STABLE item IDs; `getTruthfulStorageReport()` (Track.size sum, no blob reads) + Check Storage logs real MB. Finding: `estimate()` lies on iOS (0.57MB for a real 1.1GB library — WebKit doesn't count File blobs); Safari Settings webdata is ground truth. Stable: 0.0→1088.3→0.0MB, docs-and-data residue ~25–65MB Safari overhead.
- **1c canonical uploads**: `processFiles` builds on `getAllTracks()` (instanceIds stripped, createdAt-sorted), never the transient queue; library items keep stable UUIDs across early/final saves. Playlist of 4 refs adds 0 bytes; re-upload doubles 57→114 tracks / 1088→2176MB exactly.
- **3 queue/library split**: `src/lib/queue.ts` (`queueKey`, `toQueueItem`, `isLibraryQueue`, `findQueueIndexByKey`); App dud-filters deleted (~40 lines); occurrence-aware playlist indicator (twins no longer co-light); shared `PlayingIndicator` (playing pulse vs source muted dot); group detail reuses `TrackList` (Select/Add/Delete parity); Select All↔Clear toggle.
- **Phase 4 (storage health) STRUCK OFF**: needs nothing — deletes free device storage (1.1GB reclaimed), no stacking across 4 upload/delete rounds, per-version stores confirmed separate. `requestPersistentStorage`/probing batches left as-is.

## Playlist Follow-ups — DONE 2026-10-01 (S1–S4 + session bugs)
- **S1–S3 Library/Playlist UI**: shared `PlayingIndicator` (playing pulse vs source dot), shared selection set across Library queue/group-detail/grid, group detail as thumbnail grid, loud card playing badges, Select All/Clear everywhere.
- **S4 playlist parity**: Tracks grid selects like Library (keys stay `item.id` = refs-only removal).
- **Removal migration**: deleting the sounding occurrence moves to next/previous, empty stops; deleting the playing playlist pauses.
- **Ghost-audio fix**: `loadTrack` clears deferred visible→hidden anchor (pause-then-switch-context played stale src).
- **Lock mode on reload**: handler registration re-pushes metadata; boot warm-up preloads track 1 paused (it previously never loaded until first tap).

## Lock-screen seek fighting — FIXED (thumbnail probe videos)
Two lock-screen positions fought (one frozen ~4s) then merged ~10s in, video tracks only.
Root cause: `getVideoThumbnail` parks a REAL `<video>` at a ~3.5s seek for every
video file (up to ~100, sequentially, 4s timeout each). Small libraries finish
probing before you can lock; 48+ tracks means probes are still alive 30s+ after
opening the library — the exact quantity threshold found by testing (16 clean,
48 fights; single 5h file clean, slow 5h parse stretches the window to 5–6s).
Heat stretches decodes and widens it further. Verified fixed: 49 tracks incl.
the 5h file, immediate play + lock skip, single bar.
Fix (`thumbnail.ts`, all three loaders): probes are muted + defaultMuted +
volume 0 + disableRemotePlayback + inline + airplay-deny before src, and
Library / playlist-detail / playlist-grid loaders abort while audio plays,
resuming on pause. Thumbnails fill in when paused; playback never shares the
decoder with a probe again.
Follow-up (2026-10-17): probes still pause during playback, but results are now
memoized in a module-level cache (`thumbnail.ts`, data URLs, keyed by fileName,
cap 500) and each view seeds its `thumbs` state from it. Previously every view
had private state, so starting playback in the library then opening a playlist's
Tracks tab showed no thumbnails at all even for already-probed files. Cached
thumbs now appear in every view immediately; only never-probed tracks wait for
pause. Failed video probes are NOT cached (retry later); audio nulls are cached.
Follow-up (2026-10-17): the playlist OVERVIEW grid never rendered thumbnails at
all — it hardcoded a 📋 placeholder per cell while the loader right above it
fetched grid thumbs into state nobody read. Now renders real covers (trackId →
fileName map) with a `+N` badge on the 4th cell when the playlist has more than
4 items (was `+N` replacing the cell, and `length-3`; now `length-4` since the
4th cover shows too).

## Thumbnail probes — persisted + smarter frames (2026-10-22)
The old probe (`getVideoThumbnail`) always seeked to ~3.5s for every video on
every app launch. The seek (not `play()`) is what registers the competing
lock-screen position; a manual seek while a probe is parked is what actually
produced the "two bars fighting" symptom (no manual seek → no fight). So the
fix is fewer/lighter probes, not removing seeks (there is no browser-only
alternative: embedded art is unavailable, WebCodecs+demuxer is out of scope).

- **Persisted to IndexedDB** (`idb.ts` `DB_VERSION 5`, `thumbs` store keyed by
  `fileName`, data URL strings). `thumbnail.ts` hydrates the memory cache once
  (`ensureHydrated`/`loadPersistedThumbnails`), views merge it into state on
  mount. Each file is probed once per device, not once per launch. Deletion
  paths clean up: `removeTrack`/`removeTracks` delete by fileName, boot
  reconcile prunes thumbs for vanished files, `clearAll` wipes the cache
  (`resetDB` drops the store). "Check Storage" now logs thumb count + ~KB.
- **Adaptive seeks** instead of a fixed 3.5s: base
  `clamp(duration*0.1, 3s, 30s)` (short clips use `duration*0.5`), then step
  `~8%` of duration (capped 15s), max 3 attempts. Fixes "still black at 3.5s".
- **Frame validation** before accepting: mean luma must be in `[8, 245]` and
  stddev ≥ 5 (32×18 luma sample). Dark, flat/white title, or letterbox-only
  frames are rejected → next target; if all fail, store nothing and show the
  icon (a black rectangle looks broken, the icon looks intentional).
- **Seekless frame-0 path**: draw after `loadeddata` without writing
  `currentTime`; accepted only if it passes the same validation. Idle probing
  seeks first and uses frame 0 only as a fallback (frame 0 is often a title
  card/logo, which must not become the permanent thumb). During playback, frame
  0 is the only allowed result and is kept **memory-only** (provisional) so a
  later idle pass can seek and persist a representative frame.
- **Probing during playback is opt-in**: EventLog button `Probe play` (default
  OFF, localStorage `thumb-probe-during-playback`). When ON, only the seekless
  path runs (one attempt per file per playing epoch); seeks never run while
  audio plays. Default OFF keeps the hard-won "playback never shares the
  decoder with a probe" guarantee.
- **Serialized + deduped**: one probe media element at a time (`enqueueProbe`
  chain), in-flight map keyed by fileName.
- **Abort on interaction**: `useAudioEngine.seek()` dispatches `media-seek`;
  thumbnail aborts the active probe on that and on `visibilitychange → hidden`
  (`abortThumbnailProbes`), then holds a 2s cooldown so the loop does not
  immediately reopen the park window. Views gate with `canProbeNow()`.
- Probes log one line each: `thumb <name>: seekless-ok`, `seek-ok …`,
  `seekless-fallback`, `unusable …`, `aborted:seek|hidden`, `load-timeout`.
- `abortThumbnailProbes` schedules a `thumb-probes-resume` window event after
  the cooldown (and fires it immediately on visible) so loaders re-run without
  needing an unrelated render.

## Lock-screen wedge saga — model proven, posture promoted (2026-11-05..07)

Symptom (iOS 27.2, appeared after the 26.2→27.2 WebKit gap, no code change):
on video-first tracks the lock-screen seek bar is dead (snaps back) and ±10
log nothing; later it degrades into **greyed, touchless** controls (session UI
shown, touches not routed, audio plays on). Reproduces in the independent
`custom-lock-screen-media-player` repo too → WebKit-level, not engine-local.

**Proven model (device-logged):**
- `v.play()` of the muted mask video is **THE poison event**. Locks performed
  before the video ever played: healthy 10/10 (refresh + force-close) with the
  mode-flip revive. After the video once played: every lock wedged, and the
  flip no longer saves it (buttons may whiten, seek bar stays greyed/cmd „).
- The lock UI is built from a **snapshot read at lock time**. Same-set handler
  re-applies are inert (working and greyed runs emit identical apply logs);
  sessions without the flip heal only randomly (snapshot race, invisible in
  our logs — nothing differs); a **configuration change** (mode flip
  skip10⇄prevnext, ~300ms apart, applied on `visibilitychange→hidden`)
  rebuilds it deterministically (10/10).
- Drift-fix acquitted: the visible-return `drift>0.15` seek runs *after* the
  first lock (return-only; VideoSyncController was already deleted), and the
  engine already pauses+frames the video at every `hidden` — dual-play locks
  wedged anyway. The wedge is born at **establishment** (first play/swap with
  the mask playing), not at any later seek event.
- Historical lock-seek-fighting theories (probes, parked seeks, handler
  null-handoff) were acquitted one by one with device logs; aborts and probe
  markers remain as hygiene.

**Defaults since the promotion build:** `video-paused-mode=1` (frozen video
posture — the only fully lock-safe one), `lock-revive-on-hidden=1` (mode
flip), `lock-resilient-toggle=1` (inverted-icon workaround), tunable
`lock-revive-delay` (EventLog cycles 150/300/600ms, default 300),
`video-delayed-start=0`, `minimal-handlers=0`, `thumb-probe-during-playback=0`.
The boot log always begins with a `flags:` line listing the live combination
(the flags persist in localStorage across force-closes).

**Interrupt notes (iOS 27.2):** iOS interruptions surface as
`MediaSession pause (center ||)` events. Resilient ON = one-press toggle but
re-asserts play against interruptions (YouTube gets paused → our track
re-asserts → other source needs manual resume: the ping-pong). Resilient OFF
= literal presses: interruption is a single clean pause (other source takes
over after 1–2 taps) but the lock-unpause on an inverted icon can take 3
presses (`||`→`||`, `||`→`>`, `>`→plays). Unresolved: distinguishing a user
press from an interruption echo (they are byte-identical to the page).

**Interruption echo-combat (echo-aware v1/v2):** v1 (external native pause
element-event within 4s) proved BLIND at lock time — device logs show iOS
pauses our element MID-SWAP (`native pause ignored during transition` runs
exactly there and even aborts the anchor play() with AbortError), so the
transition guard swallows the very evidence needed. v2 adds the primary
rapid-pair rule: interruption echo pairs land INSIDE the same second as our
own pause (`:05`→`:05`), while a human resume re-press lands ≥1s later — so
a `pause` press while anchored within ~600ms of our own pause action is
ignored as the echo (`Rapid-pair` under `echo-aware-toggle`, default OFF;
play presses never gated; user-center fast-double unaffected — it arrives
coalesced as a play press). Windows flyout: take-over presses hit the
pair-rule too (its repeated `pause` presses are >600ms apart, unmoved).
v3: transition pause events are RECORDED as external (normal swaps emit NO
element pause at all — device logs: pre-publish → native playing (anchor),
nothing between; a transition pause = the interruption itself, and it even
aborts our play() with AbortError). Repairs the 1–2s press blindness in
conceded pauses (v1/v2 blind spot: the mid-swap external was discarded).
**Win/loss criterion (decoded):** after our concessional pause, any pause
press that resumes us before the other source establishes = our track wins
(takeover failed). Pair rule handles same-second presses; the external gate
(v3) handles 1–2s presses; presses after ~4s are treated as human. A second
YouTube tab succeeds right after a failed takeover because the stale episode
ends once one takeover cleanly completes (per-episode race, not damage).

**Lock warm-up unification (autoplay discovery, Experiment 7):** an autoplay
(track end → auto-next during a lock) makes the lock come up FULLY WARM —
correct icons, live touch routing, working seek bar, single presses, with no
manual pause/unpause first. The native pause→fresh play pair it delivers is
the missing warm-up whose absence causes ALL cold-lock symptoms (icon flip,
dead handlers/seek until first pause/unpause, triple press). Experiment 7
`lock-warm-cycle` (default OFF) reproduces it on every visible→hidden: pause
the playing track natively, resume after ~700ms on the same src
(warmCycleRef keeps store state + echo detector untouched during the pair).
Complementary to the mode-flip revive (handlers snapshot) — the warm cycle
services the touch-routing/icon layer. DEVICE RESULT: warm cycle ON → cold
locks come up correct (pause/skip/seek/handlers working, ~700ms audible gap
at the lock moment). Known fixed edge: returning to the app inside the gap
used to freeze the track (resume timer required hidden) — resume now always
restores playback. Warm gap is tunable via EventLog cycler (200/450/700ms,
default 700; shorter gaps risk iOS not registering the pair).

**Experiment 8 (armed resume):** the first press of a session takeover from
our ALREADY-PAUSED state is unattributable at arrival (we're conceded
already — no native pause of ours to contrast, so pair/external gates see
nothing). Fix under echo-aware: hold the resume ~350ms; if iOS pauses our
anchor natively inside the window (other source claiming focus), cancel and
stay conceded — the takeover wins. No event = human press → resume. Play
presses remain instant.

**Lock-screen icon flip (resilient-era observation):** under resilient
mapping the lock cycle is press=paused/icon `||`→`||`, press=playing/
icon `||`→`>` — the icon renders one event behind iOS's own element state
(same-element anchor is "playing silence" while functionally paused, so iOS
paints `||`; the load-clear at resume makes it paint the stale paused state).
A User Center pause re-syncs it. Functionally harmless under resilience
(the third catch-up press the literal mapping needed is gone); cosmetic.

**Deferred video start** (`video-delayed-start`) keeps the first ~12s
lock-safe (session establishes on audio alone) then plays the mask in-app —
opt-in motion mode; once it plays, lock safety reverts to the poisoned case.

**Isolation assets:** `public/test-session.html` (engine-free MediaSession
page, deployed at `/test-session.html`) and the separate
`custom-lock-screen-media-player-the-new-one` repo.

**Still open:** interruption/echo press disambiguation; in-app video motion
(the poison trade); `track play() timed out after 500ms` (intermittent,
dormant, first-load-after-hidden contexts); `minimal-handlers` experiment
replacement; upstream WebKit stale snapshot.

## Engine hardening — DONE (spam survival, iPhone 12 + Windows verified)
- **Swap serialization**: mutex + last-wins skip; blind retry replaced by guarded
  retry (500ms after NotSupportedError, 120ms otherwise).
- **Coalescing + 750ms floor**: index always moves, at most ~1.3Hz sustained
  swaps, one paced catch-up for the final index. Pauses/direct-resumes instant.
- **10s→500ms play bound** (`PLAY_TIMEOUT_MS`, device-tested 7/7 clean):
  wedges become ordinary failures. Watch name-vs-duration: mismatch = catching up.
- **Element rebuild** after 3 consecutive swap failures (30s cooldown) +
  hard-reset on NotSupportedError — in-app recovery, no force-close needed.
- **Deferred anchor prebuild** (800ms past the coalesce window, gen-guarded).
- **Video**: `maybePlayVideo` (canplay-gated, 1.5s cap, framed-paused fallback),
  `muted + volume 0` re-asserted ~4Hz, PlayBar prev/play/next
  `touch-action: manipulation` (no double-tap zoom).
- **Boot**: probe-only warm-up (uniform first-track load path), lockScreenMode
  localStorage fast path, re-apply handlers on play-start edge.

## Reorder saga — scroll-drift FIXED, parked-finger slot lag FIXED (2026-10-17)
**Open items closed this session:**
- **Library hold-drag flyaway — FIXED.** Root: library `DragTrackRow` set BOTH
  `whileDrag={{ scale: 1.04 }}` (framer transform) AND `scale-[1.04]` (Tailwind
  CSS `scale` property) plus `transition-colors`. The two scales compose (~8%
  larger than the size framer measured at dragstart), so the row drifted ahead
  of the finger; near an edge, framer autoscroll compounded it every frame until
  the row flew off. Grip drags never set `hold.dragging`, playlist rows never had
  the class — that's why only library hold-drags broke. Fix: dropped the Tailwind
  scale/shadow and `transition-colors` from the dragged row; `whileDrag` owns all
  scaling. Verified on iPhone: `pointerY − rowTop` constant to the pixel across a
  1554px scrolled drag (`dragtele lib` logs).
- **dragtele showed "no element" — FIXED.** Framer's `onDrag` fires with a native
  pointer event, so `e.currentTarget` was always null. Rows now measure via a real
  `rowRef` (both `TrackList` and `PlaylistsView`).
- **Parked-finger slot lag — FIXED via `src/components/ui/useScrollSlotSync.ts`.**
  Root (framer source, `check-reorder.mjs:38`): `if (!velocity[axis]) return order`
  — framer only re-evaluates slots inside pointer events AND only when vertical
  velocity is non-zero. A finger parked in the autoscroll edge keeps scrolling
  (framer's `autoScrollIfNeeded` runs on any `onDrag`, even zero-velocity ones),
  but the slot check returns early, so rows flow under the finger while order and
  the number badges freeze. The "wiggle" workaround = velocity ≠ 0 = gate opens.
  Fix: scroll-driven geometry sync — on container scroll during a drag, count row
  centers above the finger (last pointer clientY; fallback = dragged row center)
  and move the dragged id to that slot, applied through the same
  `setIds`/`onReorder` path framer uses. Fires ONLY on scroll; framer keeps the
  pointer-move path. A DOM-order == mirror guard skips frames where framer's own
  reorder hasn't rendered, so the two never fight. `syncNow()` also runs at drop
  for the last-frame scroll. New `data-drag-id` on rows, `onDragBegin(id)` wired.
  `addLog('scrollslot lib|pl: from→to')` ships for device verification.

## Reorder saga — history (pre-fix notes)
- Framer Reorder restored (13→14.2: constraint-scroll + React 19 fixes).
- Live mirror, full-order `orderByIds` commits, remount keys (track/select/
  size/resize — never order flag), grip + 600ms hold, touch blocker, haptics,
  edge autoscroll, click suppression, container touch-none while dragging.
- Custom engine (`useRowDrag.ts`) tried and DELETED: fought framer over
  `transform`, broke drop precision.
- RESOLVED 2026-10-17: library rows no longer drift/fly on scrolled drags (double
  `scale` — `whileDrag` transform + Tailwind `scale` property — removed; see the
  new section at the top of this file). Parked-finger slot lag fixed by
  `useScrollSlotSync`. `dragtele` (`lib`/`pl`: pointerY vs rowTop vs scrollTop
  @2Hz, now via `rowRef`) kept for future device verification.
- HoldRing (user-built, SMIL) + 100ms grace; EventLog copyable; global
  no-select except inputs.
- Lessons (do not repeat): `transition` with delay on Reorder items poisons
  layout/drag physics; `layoutScroll` + popLayout breaks mounting; remounting
  mid-gesture strands drags; `setLoadForce(0)` retriggered loads (double-start);
  a CSS `scale`/`transform` utility class on a `Reorder.Item` stacks with
  framer's `whileDrag` transform and desyncs measurement; framer's `onDrag`
  event is native (no `currentTarget`); framer's slot check is gated on pointer
  velocity (`check-reorder.mjs:38`), so scroll-driven reordering needs our own
  geometry pass.

