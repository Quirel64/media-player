import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import type { Track } from '../../lib/types'
import { showInfo } from './Toast'

export type TrackMenuAction = 'edit' | 'volume' | 'weight'

interface TrackContextMenuProps {
  /** Open when non-null; the sheet stays mounted for its exit animation. */
  track: Track | null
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
      <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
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
      <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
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
      <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M3 6h3l8 8h3M14 6h3v3M3 14h3l3-3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
]

// Bottom sheet for per-track actions. Portalled to <body> so the reorder tree's
// transforms can never become its containing block. Backdrop + sheet are one
// fixed layer above the player bar and toasts.
export function TrackContextMenu({ track, onClose, onSelect }: TrackContextMenuProps) {
  // A hold opens this while the finger is still down; the release must not
  // count as "tap the backdrop". Only a press that STARTS on the backdrop
  // dismisses it (plus a beat of grace for stray compatibility clicks).
  const backdropPressedRef = useRef(false)
  const openedAtRef = useRef(0)
  useEffect(() => {
    if (track) {
      openedAtRef.current = Date.now()
      backdropPressedRef.current = false
    }
  }, [track])

  return createPortal(
    <AnimatePresence>
      {track && (
        <motion.div
          key="track-context-menu"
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
            onPointerDown={() => { backdropPressedRef.current = true }}
            onClick={() => {
              const fresh = Date.now() - openedAtRef.current > 200
              if (backdropPressedRef.current && fresh) onClose()
              backdropPressedRef.current = false
            }}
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
                  onClick={() => {
                    if (onSelect) {
                      onSelect(item.action, track)
                    } else {
                      showInfo(`${item.label} arrives with the next build`)
                    }
                    onClose()
                  }}
                  className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-slate-800/60 active:bg-slate-800"
                >
                  <span className="text-slate-400">{item.icon}</span>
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
      )}
    </AnimatePresence>,
    document.body,
  )
}
