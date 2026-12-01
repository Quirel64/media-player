import { useRef, useEffect, useState, useCallback } from 'react'

// Hold ~450ms (modern long-press timing — longer feels broken) to open the
// row menu on already-live controls. Any pointer movement first means "scroll",
// so the timer dies and scrolling stays intact. Exported so hold-progress UI
// (ring) can share the exact timing — no magic numbers in two places.
export const HOLD_MS = 450
// Ring grace: plain taps (<100ms) never flash UI; the ring then fills in the
// remaining time so lift still lands exactly at HOLD_MS.
export const HOLD_RING_DELAY_MS = 100
export const HOLD_RING_VISIBLE_MS = HOLD_MS - HOLD_RING_DELAY_MS
// After a hold fires the context menu, the finger is still down. Moving this
// far from the press point means "I meant to drag" — dismiss the menu and hand
// the gesture to the reorder engine. 16px clears finger jitter without making
// the user wait for a second gesture.
export const HOLD_DRAG_OUT_PX = 16

function buzz() {
  try {
    ;(navigator as Navigator & { vibrate?: (p: number) => boolean }).vibrate?.(15)
  } catch {
    /* iOS ignores it — no-op */
  }
}

// touch-action is decided when the gesture STARTS, so flipping classes at
// hold-fire arrives too late on iOS: the browser already claimed scrolling and
// the first move pointercancels the drag. The working fix is a non-passive
// touchmove preventer installed at fire time (finger still stationary, events
// still cancelable) for the rest of that one gesture only.
export function blockTouchScroll() {
  document.addEventListener('touchmove', preventTouchMove, { passive: false })
}

export function unblockTouchScroll() {
  document.removeEventListener('touchmove', preventTouchMove)
}

function preventTouchMove(e: TouchEvent) {
  if (e.cancelable) e.preventDefault()
}

export function useHoldToDrag(
  opts?: {
    /** Gate evaluated at fire time (e.g. not in select mode). */
    shouldStart?: () => boolean
    /** Runs just before start (e.g. flip visual Order mode). */
    onStarting?: () => void
    /** Starts the drag on the custom row-drag engine. */
    onFire?: (e: PointerEvent) => void
    /**
     * Menu mode: at HOLD_MS this runs instead of starting the drag. The finger
     * stays down; if it then moves HOLD_DRAG_OUT_PX the menu is expected to
     * close itself and the normal drag path (onStarting/onFire) takes over,
     * still inside the same press — no lift required.
     */
    onHoldFire?: (e: PointerEvent) => void
    /** Override the drag-out distance (px). */
    dragOutDistance?: number
  },
) {
  const [dragging, setDragging] = useState(false)
  // True while the hold timer runs (finger down, not yet moved/released).
  // Row UI reads this to render hold-progress (e.g. a filling ring); it flips
  // false the moment the drag starts, is cancelled, or the finger lifts.
  const [holding, setHolding] = useState(false)
  // Armed a beat after holding starts so plain taps never flash the ring.
  const [holdArmed, setHoldArmed] = useState(false)
  const armTimer = useRef<number | null>(null)
  const timer = useRef<number | null>(null)
  const eventRef = useRef<PointerEvent | null>(null)
  // Detaches the window-level move/up listeners installed after a menu hold.
  const menuTrackingRef = useRef<(() => void) | null>(null)
  // Latest opts without re-creating the timer callback every render.
  const fireOpts = useRef(opts)
  useEffect(() => {
    fireOpts.current = opts
  })

  const clear = useCallback(() => {
    if (timer.current != null) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (armTimer.current != null) {
      clearTimeout(armTimer.current)
      armTimer.current = null
    }
    setHolding(false)
    setHoldArmed(false)
  }, [])

  useEffect(() => clear, [clear])
  useEffect(() => unblockTouchScroll, [])
  // A row can unmount while the menu hold is live (Reorder remount). Never
  // leave window listeners or the scroll block behind.
  useEffect(() => () => menuTrackingRef.current?.(), [])

  const end = useCallback(() => {
    menuTrackingRef.current?.()
    menuTrackingRef.current = null
    clear()
    unblockTouchScroll()
    setDragging(false)
  }, [clear])

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      eventRef.current = e.nativeEvent
      clear()
      setHolding(true)
      armTimer.current = window.setTimeout(() => {
        armTimer.current = null
        setHoldArmed(true)
      }, HOLD_RING_DELAY_MS)
      timer.current = window.setTimeout(() => {
        timer.current = null
        setHolding(false)
        setHoldArmed(false)
        const evt = eventRef.current
        if (!evt) return
        const menuMode = !!fireOpts.current?.onHoldFire
        if (!menuMode && fireOpts.current?.shouldStart && !fireOpts.current.shouldStart()) return

        // Menu mode: open the sheet, keep the press alive. The drag gate is
        // checked again at drag-out time, so a non-reorderable list can still
        // show the menu without ever starting a drag.
        if (menuMode) {
          if (evt.pointerType === 'touch' || evt.pointerType === 'pen') blockTouchScroll()
          buzz()
          try {
            fireOpts.current?.onHoldFire?.(evt)
          } catch {
            unblockTouchScroll()
            return
          }
          attachDragOut(evt)
          return
        }

        // Legacy drag path: finger is still stationary, so flip touch-action
        // BEFORE the first move so the browser hands the gesture to the drag,
        // not the scroller.
        setDragging(true)
        buzz()
        try {
          fireOpts.current?.onStarting?.()
        } catch {
          /* visual flip is best-effort */
        }
        if (evt.pointerType === 'touch' || evt.pointerType === 'pen') blockTouchScroll()
        if (fireOpts.current?.onFire) {
          try {
            fireOpts.current.onFire(evt)
          } catch {
            unblockTouchScroll()
            setDragging(false)
          }
        } else {
          unblockTouchScroll()
          setDragging(false)
        }
      }, HOLD_MS)

      function attachDragOut(down: PointerEvent) {
        const startX = down.clientX
        const startY = down.clientY
        const pointerId = down.pointerId
        const threshold = fireOpts.current?.dragOutDistance ?? HOLD_DRAG_OUT_PX
        let dragStarted = false

        const cleanup = () => {
          window.removeEventListener('pointermove', onMove, true)
          window.removeEventListener('pointerup', onUp, true)
          window.removeEventListener('pointercancel', onUp, true)
          if (menuTrackingRef.current === cleanup) menuTrackingRef.current = null
        }

        const onMove = (move: PointerEvent) => {
          if (move.pointerId !== pointerId || dragStarted) return
          const dx = move.clientX - startX
          const dy = move.clientY - startY
          if (Math.hypot(dx, dy) < threshold) return
          cleanup()
          // The list may not be reorderable (e.g. library showing a playlist
          // queue). Keep the menu open and just let the press finish.
          if (fireOpts.current?.shouldStart && !fireOpts.current.shouldStart()) return
          dragStarted = true
          setDragging(true)
          try {
            fireOpts.current?.onStarting?.()
          } catch {
            /* visual flip is best-effort */
          }
          if (fireOpts.current?.onFire) {
            try {
              // Hand framer the CURRENT move event so the drag origin is where
              // the finger is now — passing the old pointerdown would make the
              // row jump by the drag-out distance.
              fireOpts.current.onFire(move)
            } catch {
              dragStarted = false
              unblockTouchScroll()
              setDragging(false)
            }
          }
        }

        const onUp = (up: PointerEvent) => {
          if (up.pointerId !== pointerId) return
          cleanup()
          // A real drag owns its own end path (framer's onDragEnd unblocks).
          if (!dragStarted) unblockTouchScroll()
        }

        // Capture phase: the sheet backdrop sits above the row and may stop
        // propagation, but window capture still sees the pointer stream.
        window.addEventListener('pointermove', onMove, true)
        window.addEventListener('pointerup', onUp, true)
        window.addEventListener('pointercancel', onUp, true)
        menuTrackingRef.current = cleanup
      }
    },
    [clear],
  )

  return {
    onPointerDown,
    onPointerMove: clear,
    onPointerUp: end,
    onPointerCancel: end,
    dragging,
    holding,
    holdArmed,
  }
}
