import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import type { Track } from '../../lib/types'
import { resolveMenuStyle } from '../../lib/menuStyle'
import { isAudioGainEnabled, isAudioGainRouted } from '../../lib/audioGain'
import { addLog } from '../../lib/logger'
import { usePlayerStore } from '../../stores/playerStore'
import { showError } from './Toast'

export type TrackMenuAction = 'edit' | 'volume' | 'weight'

/** Where the menu was summoned from. Mouse opens a popover at the cursor;
 *  touch/pen keeps the mobile bottom sheet (unless menuStyle.ts overrides it
 *  so both layouts can be compared on one device). */
export interface TrackMenuAnchor {
  x: number
  y: number
  pointerType: string
}

interface TrackContextMenuProps {
  /** Open when non-null; the menu stays mounted for its exit animation. */
  track: Track | null
  anchor?: TrackMenuAnchor | null
  onClose: () => void
  /** Persists metadata / shuffle-weight edits. Volume lives in the store. */
  onUpdateTrack?: (trackId: string, patch: Partial<Track>) => Promise<void> | void
}

type MenuView = 'list' | TrackMenuAction

const ITEMS: Array<{ action: TrackMenuAction; label: string; hint: string; icon: ReactNode }> = [
  {
    action: 'edit',
    label: 'Edit track info',
    hint: 'Title, artist, album',
    icon: (
      <svg viewBox="0 0 20 20" className="h-full w-full" fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M13.5 3.5l3 3L7 16H4v-3l9.5-9.5z" strokeLinejoin="round" />
        <path d="M11.5 5.5l3 3" />
      </svg>
    ),
  },
  {
    action: 'volume',
    label: 'Track volume',
    hint: 'Relative level for this file',
    icon: (
      <svg viewBox="0 0 20 20" className="h-full w-full" fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M4 8v4h3l4 3V5L7 8H4z" strokeLinejoin="round" />
        <path d="M14 7.5a4 4 0 010 5" strokeLinecap="round" />
        <path d="M16 5.5a7 7 0 010 9" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    action: 'weight',
    label: 'Shuffle weight',
    hint: 'How early it lands in a shuffle cycle',
    icon: (
      <svg viewBox="0 0 20 20" className="h-full w-full" fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M3 6h3l8 8h3M14 6h3v3M3 14h3l3-3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
]

const MENU_MARGIN = 10
const CURSOR_GAP = 6

// index.css has an unlayered `* { margin: 0; padding: 0 }` reset that outranks
// Tailwind's layered spacing utilities. These editors therefore carry their
// spacing inline; the untouched mobile sheet keeps its existing metrics.
const FIELD_LABEL: CSSProperties = {
  display: 'block',
  marginBottom: 4,
  fontSize: 11,
  color: '#94a3b8',
}
const FIELD: CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid #334155',
  background: '#1e293b',
  color: '#f1f5f9',
  fontSize: 13,
  outline: 'none',
}
const PRIMARY_BUTTON: CSSProperties = {
  padding: '8px 12px',
  borderRadius: 8,
  background: '#6366f1',
  color: '#ffffff',
  fontSize: 13,
  fontWeight: 600,
}
const GHOST_BUTTON: CSSProperties = {
  padding: '8px 12px',
  borderRadius: 8,
  background: '#1e293b',
  color: '#cbd5e1',
  fontSize: 13,
}
const BACK_BUTTON: CSSProperties = {
  padding: '4px 8px',
  borderRadius: 6,
  background: 'transparent',
  color: '#94a3b8',
  fontSize: 12,
}
const HINT: CSSProperties = {
  marginTop: 6,
  fontSize: 11,
  lineHeight: 1.4,
  color: '#64748b',
}

// Per-track actions in the platform's idiom: a bottom sheet for touch, a
// cursor-anchored popover for a mouse. Portalled to <body> so the reorder
// tree's transforms can never become its containing block.
export function TrackContextMenu({ track, anchor, onClose, onUpdateTrack }: TrackContextMenuProps) {
  const style = resolveMenuStyle(anchor?.pointerType)
  const popover = !!track && style === 'popover'
  // A hold opens this while the finger/mouse is still down; the release must
  // not count as "tap the backdrop". Only a press that STARTS on the backdrop
  // dismisses it (plus a beat of grace for stray compatibility clicks).
  const backdropPressedRef = useRef(false)
  const openedAtRef = useRef(0)
  const lastTrackIdRef = useRef<string | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number; origin: string } | null>(null)
  const [viewportTick, setViewportTick] = useState(0)

  // Which page the menu is showing. The list opens the three editors; each
  // editor has its own small form so the menu never needs a second dialog.
  const [view, setView] = useState<MenuView>('list')
  const [draft, setDraft] = useState({ name: '', artist: '', album: '' })
  const [weight, setWeight] = useState(1)
  const [saving, setSaving] = useState(false)

  const trackVolumes = usePlayerStore((s) => s.trackVolumes)
  const setTrackVolume = usePlayerStore((s) => s.setTrackVolume)
  const trackVolume = track ? (trackVolumes[track.id] ?? 1) : 1

  useEffect(() => {
    if (track) {
      openedAtRef.current = Date.now()
      backdropPressedRef.current = false
      // A fresh open starts on the action list, never on a stale editor.
      if (lastTrackIdRef.current !== track.id) setView('list')
    }
    lastTrackIdRef.current = track?.id ?? null
  }, [track])

  useEffect(() => {
    if (!track) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [track, onClose])

  useEffect(() => {
    if (!popover) return
    const onResize = () => setViewportTick((n) => n + 1)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [popover])

  // Measure first, then place. The preferred corner is just outside the
  // cursor (down-right); each axis flips when that side would run off screen,
  // and the result is clamped so the whole menu always stays visible. `view`
  // is a dependency because the editors are taller than the action list.
  useLayoutEffect(() => {
    if (!popover || !track || !anchor) return
    const el = menuRef.current
    if (!el) return
    // offsetWidth/Height ignore Framer's entrance transform; getBoundingClientRect
    // would measure at scale(0.95) and under-clamp near the viewport edges.
    const w = el.offsetWidth
    const h = el.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight

    let left = anchor.x + CURSOR_GAP
    let horizontal: 'left' | 'right' = 'right'
    if (left + w + MENU_MARGIN > vw) {
      left = anchor.x - w - CURSOR_GAP
      horizontal = 'left'
    }
    left = Math.max(MENU_MARGIN, Math.min(left, vw - w - MENU_MARGIN))

    let top = anchor.y + CURSOR_GAP
    let vertical: 'up' | 'down' = 'down'
    if (top + h + MENU_MARGIN > vh) {
      top = anchor.y - h - CURSOR_GAP
      vertical = 'up'
    }
    top = Math.max(MENU_MARGIN, Math.min(top, vh - h - MENU_MARGIN))

    setPos({
      left,
      top,
      origin: `${vertical === 'down' ? 'top' : 'bottom'} ${horizontal === 'right' ? 'left' : 'right'}`,
    })
  }, [popover, track, anchor, viewportTick, view])

  const dismissFromBackdrop = () => {
    const fresh = Date.now() - openedAtRef.current > 200
    if (backdropPressedRef.current && fresh) onClose()
    backdropPressedRef.current = false
  }

  const openItem = (action: TrackMenuAction) => {
    if (!track) return
    if (action === 'edit') {
      setDraft({ name: track.name, artist: track.artist, album: track.album })
    } else if (action === 'weight') {
      setWeight(track.shuffleWeight ?? 1)
    } else if (action === 'volume') {
      // Device diagnostics: which output path owns this level right now.
      const level = Math.round((trackVolumes[track.id] ?? 1) * 100)
      const route = isAudioGainRouted()
        ? 'web-audio gain'
        : isAudioGainEnabled()
          ? 'element.volume (routing failed — check logs)'
          : 'element.volume'
      addLog(`track volume editor: ${level}% on ${track.name} (${route})`)
    }
    setView(action)
  }

  const saveInfo = async () => {
    if (!track) return
    if (!onUpdateTrack) {
      showError('Track editing is not available yet')
      return
    }
    const name = draft.name.trim()
    if (!name) {
      showError('Track title cannot be empty')
      return
    }
    setSaving(true)
    try {
      await onUpdateTrack(track.id, {
        name,
        artist: draft.artist.trim() || 'Unknown Artist',
        album: draft.album.trim() || 'Unknown Album',
      })
      onClose()
    } catch {
      showError('Could not save track info')
    } finally {
      setSaving(false)
    }
  }

  const saveWeight = async () => {
    if (!track) return
    if (!onUpdateTrack) {
      showError('Shuffle weights are not available yet')
      return
    }
    setSaving(true)
    try {
      await onUpdateTrack(track.id, { shuffleWeight: weight })
      onClose()
    } catch {
      showError('Could not save shuffle weight')
    } finally {
      setSaving(false)
    }
  }

  // Shared by both layouts so the editors behave identically; `compact` only
  // tunes the horizontal padding and field density.
  const renderEditor = (compact: boolean) => {
    if (!track) return null
    const pad = compact ? '4px 12px 12px' : '4px 20px 12px'

    if (view === 'edit') {
      return (
        <div style={{ padding: pad }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
            <button type="button" onClick={() => setView('list')} style={BACK_BUTTON}>← Back</button>
            <span style={{ fontSize: 13, fontWeight: 600, color: '#f1f5f9' }}>Edit track info</span>
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={FIELD_LABEL}>Title</label>
            <input
              autoFocus={compact}
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              style={FIELD}
              placeholder="Track title"
            />
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={FIELD_LABEL}>Artist</label>
            <input
              value={draft.artist}
              onChange={(e) => setDraft((d) => ({ ...d, artist: e.target.value }))}
              style={FIELD}
              placeholder="Unknown Artist"
            />
          </div>
          <div style={{ marginBottom: 12 }}>
            <label style={FIELD_LABEL}>Album</label>
            <input
              value={draft.album}
              onChange={(e) => setDraft((d) => ({ ...d, album: e.target.value }))}
              style={FIELD}
              placeholder="Unknown Album"
            />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={() => setView('list')} style={GHOST_BUTTON}>Cancel</button>
            <button
              type="button"
              onClick={() => { void saveInfo() }}
              disabled={saving}
              style={{ ...PRIMARY_BUTTON, flex: 1, opacity: saving ? 0.6 : 1 }}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      )
    }

    if (view === 'volume') {
      const percent = Math.round(trackVolume * 100)
      return (
        <div style={{ padding: pad }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 2 }}>
            <span style={{ fontSize: 12, color: '#94a3b8' }}>Level</span>
            <span style={{ fontSize: 13, fontWeight: 600, color: '#f1f5f9' }}>{percent}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={percent}
            onChange={(e) => setTrackVolume(track.id, Number(e.target.value) / 100)}
            className="w-full accent-primary"
            style={{ margin: '6px 0' }}
            aria-label="Track volume"
          />
          <p style={HINT}>Multiplies the player volume for this file. 100% is normal; lower values make it quieter.</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="button" onClick={() => setTrackVolume(track.id, 1)} style={GHOST_BUTTON}>Reset</button>
            <button type="button" onClick={onClose} style={{ ...PRIMARY_BUTTON, flex: 1 }}>Done</button>
          </div>
        </div>
      )
    }

    if (view === 'weight') {
      return (
        <div style={{ padding: pad }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 2 }}>
            <span style={{ fontSize: 12, color: '#94a3b8' }}>Weight</span>
            <span style={{ fontSize: 13, fontWeight: 600, color: '#f1f5f9' }}>{weight}×</span>
          </div>
          <input
            type="range"
            min={0.5}
            max={5}
            step={0.5}
            value={weight}
            onChange={(e) => setWeight(Number(e.target.value))}
            className="w-full accent-primary"
            style={{ margin: '6px 0' }}
            aria-label="Shuffle weight"
          />
          <p style={HINT}>Higher makes this track land earlier in each shuffle cycle. Every track still plays once per cycle; 1× is normal.</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="button" onClick={() => setView('list')} style={GHOST_BUTTON}>Back</button>
            <button
              type="button"
              onClick={() => { void saveWeight() }}
              disabled={saving}
              style={{ ...PRIMARY_BUTTON, flex: 1, opacity: saving ? 0.6 : 1 }}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      )
    }

    return null
  }

  return createPortal(
    <AnimatePresence>
      {track &&
        (popover ? (
          <motion.div
            key="track-context-popover"
            className="fixed inset-0 z-[70]"
            initial={{ opacity: 1 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 1 }}
          >
            {/* Transparent click-catcher: the page stays undimmed, but a click
                elsewhere dismisses (and a right-click elsewhere closes it like
                a native menu instead of opening another one). */}
            <div
              className="absolute inset-0"
              onPointerDown={() => {
                backdropPressedRef.current = true
              }}
              onClick={dismissFromBackdrop}
              onContextMenu={(e) => {
                e.preventDefault()
                dismissFromBackdrop()
              }}
            />
            <motion.div
              ref={menuRef}
              role={view === 'list' ? 'menu' : 'dialog'}
              aria-label={`Actions for ${track.name}`}
              style={{
                position: 'fixed',
                left: pos?.left ?? 0,
                top: pos?.top ?? 0,
                transformOrigin: pos?.origin ?? 'top left',
                visibility: pos ? 'visible' : 'hidden',
                // See FIELD comment: keep this popover's spacing inline.
                paddingTop: 4,
                paddingBottom: 4,
                maxHeight: 'calc(100vh - 20px)',
                overflowY: 'auto',
              }}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.12, ease: 'easeOut' }}
              className="w-[248px] max-w-[calc(100vw-20px)] overflow-hidden rounded-xl border border-slate-700 bg-slate-900 py-1 shadow-2xl ring-1 ring-black/40"
            >
              <div className="flex items-center gap-2.5" style={{ padding: '8px 12px' }}>
                <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md bg-slate-800 text-sm">
                  {track.mediaType === 'video' ? '🎬' : '🎵'}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold leading-4 text-white">{track.name}</p>
                  <p className="truncate text-[11px] leading-4 text-slate-400">
                    {track.artist}
                    {track.album && track.album !== 'Unknown Album' ? ` • ${track.album}` : ''}
                  </p>
                </div>
              </div>
              <div className="border-t border-slate-800" style={{ margin: '4px 0' }} />
              {view === 'list' ? (
                ITEMS.map((item) => (
                  <button
                    key={item.action}
                    type="button"
                    role="menuitem"
                    onClick={() => openItem(item.action)}
                    style={{ padding: '8px 12px' }}
                    className="flex w-full items-center gap-2.5 text-left text-[13px] text-slate-200 transition-colors hover:bg-primary/20 focus:bg-primary/20 focus:outline-none active:bg-primary/25"
                  >
                    <span className="h-4 w-4 flex-shrink-0 text-slate-400">{item.icon}</span>
                    <span className="flex-1">{item.label}</span>
                  </button>
                ))
              ) : (
                renderEditor(true)
              )}
            </motion.div>
          </motion.div>
        ) : (
          <motion.div
            key="track-context-sheet"
            className="fixed inset-0 z-[70] flex items-end justify-center"
            initial={{ opacity: 1 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 1 }}
          >
            <motion.div
              className="absolute inset-0 bg-black/60"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onPointerDown={() => {
                backdropPressedRef.current = true
              }}
              onClick={dismissFromBackdrop}
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={`Actions for ${track.name}`}
              className="relative z-10 w-full max-w-md rounded-t-2xl border-t border-slate-700 bg-slate-900 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] shadow-2xl"
              style={{ maxHeight: 'calc(100dvh - 16px)', overflowY: 'auto' }}
              initial={{ y: 48, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 48, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 520, damping: 42 }}
            >
              <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-700" />
              <div className="flex items-center gap-3 px-5 py-4">
                <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg bg-slate-800 text-lg">
                  {track.mediaType === 'video' ? '🎬' : '🎵'}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">{track.name}</p>
                  <p className="truncate text-xs text-slate-400">
                    {track.artist}
                    {track.album && track.album !== 'Unknown Album' ? ` • ${track.album}` : ''}
                  </p>
                </div>
              </div>
              <div className="border-t border-slate-800">
                {view === 'list' ? (
                  ITEMS.map((item) => (
                    <button
                      key={item.action}
                      type="button"
                      onClick={() => openItem(item.action)}
                      className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-slate-800/60 active:bg-slate-800"
                    >
                      <span className="h-5 w-5 text-slate-400">{item.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm text-slate-200">{item.label}</span>
                        <span className="block truncate text-xs text-slate-500">{item.hint}</span>
                      </span>
                      <svg viewBox="0 0 20 20" className="h-4 w-4 text-slate-600" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M8 5l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  ))
                ) : (
                  renderEditor(false)
                )}
              </div>
              {view === 'list' && (
                <button
                  type="button"
                  onClick={onClose}
                  className="mt-1 w-full px-5 py-3 text-sm font-medium text-slate-400 transition-colors hover:text-white active:bg-slate-800/60"
                >
                  Cancel
                </button>
              )}
            </motion.div>
          </motion.div>
        ))}
    </AnimatePresence>,
    document.body,
  )
}
