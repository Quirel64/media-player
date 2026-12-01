import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import type { Track } from '../../lib/types'
import { showInfo } from './Toast'

export type TrackMenuAction = 'edit' | 'volume' | 'weight'

/** Where the menu was summoned from. Mouse opens a popover at the cursor;
 *  touch/pen keeps the mobile bottom sheet. */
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
  /** Real handlers land here next round. Without one, items show a preview toast. */
  onSelect?: (action: TrackMenuAction, track: Track) => void
}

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
    hint: 'Play this file louder or quieter',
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
    hint: 'How often this track comes up',
    icon: (
      <svg viewBox="0 0 20 20" className="h-full w-full" fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M3 6h3l8 8h3M14 6h3v3M3 14h3l3-3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
]

const MENU_MARGIN = 10
const CURSOR_GAP = 6

// Per-track actions in the platform's idiom: a bottom sheet for touch, a
// cursor-anchored popover for a mouse. Portalled to <body> so the reorder
// tree's transforms can never become its containing block.
export function TrackContextMenu({ track, anchor, onClose, onSelect }: TrackContextMenuProps) {
  const popover = !!track && anchor?.pointerType === 'mouse'
  // A hold opens this while the finger/mouse is still down; the release must
  // not count as "tap the backdrop". Only a press that STARTS on the backdrop
  // dismisses it (plus a beat of grace for stray compatibility clicks).
  const backdropPressedRef = useRef(false)
  const openedAtRef = useRef(0)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number; origin: string } | null>(null)
  const [viewportTick, setViewportTick] = useState(0)

  useEffect(() => {
    if (track) {
      openedAtRef.current = Date.now()
      backdropPressedRef.current = false
    }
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
  // and the result is clamped so the whole menu always stays visible.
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
  }, [popover, track, anchor, viewportTick])

  const dismissFromBackdrop = () => {
    const fresh = Date.now() - openedAtRef.current > 200
    if (backdropPressedRef.current && fresh) onClose()
    backdropPressedRef.current = false
  }

  const runItem = (item: (typeof ITEMS)[number]) => {
    if (!track) return
    if (onSelect) onSelect(item.action, track)
    else showInfo(`${item.label} arrives with the next build`)
    onClose()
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
              role="menu"
              aria-label={`Actions for ${track.name}`}
              style={{
                position: 'fixed',
                left: pos?.left ?? 0,
                top: pos?.top ?? 0,
                transformOrigin: pos?.origin ?? 'top left',
                visibility: pos ? 'visible' : 'hidden',
                // index.css has an unlayered `* { margin: 0; padding: 0 }`
                // reset, which outranks Tailwind's layered spacing utilities.
                // Keep this popover's spacing inline; the mobile sheet already
                // reads well with the existing metrics.
                paddingTop: 4,
                paddingBottom: 4,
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
              {ITEMS.map((item) => (
                <button
                  key={item.action}
                  type="button"
                  role="menuitem"
                  onClick={() => runItem(item)}
                  style={{ padding: '8px 12px' }}
                  className="flex w-full items-center gap-2.5 text-left text-[13px] text-slate-200 transition-colors hover:bg-primary/20 focus:bg-primary/20 focus:outline-none active:bg-primary/25"
                >
                  <span className="h-4 w-4 flex-shrink-0 text-slate-400">{item.icon}</span>
                  <span className="flex-1">{item.label}</span>
                </button>
              ))}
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
                {ITEMS.map((item) => (
                  <button
                    key={item.action}
                    type="button"
                    onClick={() => runItem(item)}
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
                ))}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="mt-1 w-full px-5 py-3 text-sm font-medium text-slate-400 transition-colors hover:text-white active:bg-slate-800/60"
              >
                Cancel
              </button>
            </motion.div>
          </motion.div>
        ))}
    </AnimatePresence>,
    document.body,
  )
}
