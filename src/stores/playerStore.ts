import { create } from 'zustand'
import type { Track, RepeatMode, LockScreenMode } from '../lib/types'
import { weightedShuffle } from '../lib/shuffle'

// One place that turns the queue + per-track weights into a shuffle order.
// Passing a start index pins that occurrence to the front (a fresh cycle from
// the tapped track); -1 means a plain weighted cycle for repeat-all.
function buildShuffleOrder(queue: Track[], startIndex: number): number[] {
  if (queue.length === 0) return []
  const indices = Array.from({ length: queue.length }, (_, i) => i)
  const shuffled = weightedShuffle(indices, (i) => queue[i]?.shuffleWeight ?? 1)
  if (startIndex >= 0) {
    const pos = shuffled.indexOf(startIndex)
    if (pos > 0) {
      shuffled.splice(pos, 1)
      shuffled.unshift(startIndex)
    }
  }
  return shuffled
}

interface PlayerStore {
  isPlaying: boolean
  currentTrackIndex: number
  currentTime: number
  duration: number
  volume: number
  isMuted: boolean
  shuffleOn: boolean
  shuffleOrder: number[]
  repeatMode: RepeatMode
  lockScreenMode: LockScreenMode
  queue: Track[]
  originalOrder: Track[]
  trackVolumes: Record<string, number>
  setPlaying: (playing: boolean) => void
  setCurrentTrackIndex: (index: number) => void
  setCurrentTime: (time: number) => void
  setDuration: (duration: number) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  setLockScreenMode: (mode: LockScreenMode) => void
  toggleLockScreenMode: () => void
  setQueue: (tracks: Track[]) => void
  setOriginalOrder: (tracks: Track[]) => void
  setTrackVolume: (trackId: string, volume: number) => void
  setTrackVolumes: (volumes: Record<string, number>) => void
  setShuffleOrder: (order: number[]) => void
  syncShuffleToQueue: (startIndex: number) => void
  getNextTrackIndex: () => number | null
  getPrevTrackIndex: () => number | null
  getCurrentTrack: () => Track | null
}

export const usePlayerStore = create<PlayerStore>((set, get) => ({
  isPlaying: false,
  currentTrackIndex: 0,
  currentTime: 0,
  duration: 0,
  volume: 1,
  isMuted: false,
  shuffleOn: false,
  shuffleOrder: [],
  repeatMode: 'off',
  queue: [],
  originalOrder: [],
  trackVolumes: {},

  lockScreenMode: 'skip10',
  setPlaying: (playing) => set({ isPlaying: playing }),
  setCurrentTrackIndex: (index) => set({ currentTrackIndex: index }),
  setCurrentTime: (time) => set({ currentTime: time }),
  setDuration: (duration) => set({ duration: duration }),
  setVolume: (volume) => set({ volume, isMuted: volume === 0 }),
  toggleMute: () => set((s) => ({ isMuted: !s.isMuted })),
  setShuffleOrder: (order) => set({ shuffleOrder: order }),
  setLockScreenMode: (mode) => set({ lockScreenMode: mode }),
  toggleLockScreenMode: () => set((s) => ({ lockScreenMode: s.lockScreenMode === 'skip10' ? 'prevnext' : 'skip10' })),

  toggleShuffle: () => {
    const { shuffleOn, queue, currentTrackIndex } = get()
    if (!shuffleOn) {
      // Turning shuffle ON: weighted order, current track pinned to the front.
      set({ shuffleOn: true, shuffleOrder: buildShuffleOrder(queue, currentTrackIndex) })
    } else {
      // Turning shuffle OFF: restore original order
      set({ shuffleOn: false, shuffleOrder: [] })
    }
  },

  // Rebuilds the shuffle permutation for the CURRENT queue (queue replacements
  // otherwise leave stale positional indices: shuffle-on in a 64-track library
  // then opening a 4-track playlist made next jump to index 45 of 4 → dead
  // track + blank video). Tapped index goes front = a fresh cycle from there,
  // so manual taps never strand playback mid-permutation. No-op when off.
  syncShuffleToQueue: (startIndex: number) => {
    const { shuffleOn, queue } = get()
    if (!shuffleOn) {
      if (get().shuffleOrder.length > 0) set({ shuffleOrder: [] })
      return
    }
    if (queue.length === 0) { set({ shuffleOrder: [] }); return }
    const start = Math.max(0, Math.min(startIndex, queue.length - 1))
    set({ shuffleOrder: buildShuffleOrder(queue, start) })
  },

  cycleRepeat: () =>
    set((s) => ({
      repeatMode: s.repeatMode === 'off' ? 'all' : s.repeatMode === 'all' ? 'one' : 'off',
    })),

  setQueue: (tracks) => set({ queue: tracks }),
  setOriginalOrder: (tracks) => set({ originalOrder: tracks }),
  setTrackVolume: (trackId, volume) => set((s) => {
    const next = { ...s.trackVolumes }
    const clamped = Math.max(0, Math.min(1, volume))
    // 100% is the default — keep the persisted map small by dropping no-ops.
    if (Math.abs(clamped - 1) < 0.0005) delete next[trackId]
    else next[trackId] = clamped
    return { trackVolumes: next }
  }),
  setTrackVolumes: (volumes) => set({ trackVolumes: volumes }),

  getNextTrackIndex: () => {
    const { shuffleOn, shuffleOrder, currentTrackIndex, queue, repeatMode } = get()

    if (repeatMode === 'one') return currentTrackIndex

    if (shuffleOn && shuffleOrder.length > 0) {
      const posInShuffle = shuffleOrder.indexOf(currentTrackIndex)
      const nextPos = posInShuffle + 1
      if (nextPos < shuffleOrder.length) {
        return shuffleOrder[nextPos]
      }
      // End of shuffle list
      if (repeatMode === 'all') {
        // Reshuffle (weighted) and start over
        const newShuffled = buildShuffleOrder(queue, -1)
        set({ shuffleOrder: newShuffled })
        return newShuffled[0]
      }
      return null
    }

    // Sequential mode
    if (currentTrackIndex < queue.length - 1) {
      return currentTrackIndex + 1
    }
    if (repeatMode === 'all') return 0
    return null
  },

  getPrevTrackIndex: () => {
    const { shuffleOn, shuffleOrder, currentTrackIndex, queue } = get()

    if (shuffleOn && shuffleOrder.length > 0) {
      const posInShuffle = shuffleOrder.indexOf(currentTrackIndex)
      if (posInShuffle > 0) {
        return shuffleOrder[posInShuffle - 1]
      }
      return shuffleOrder[shuffleOrder.length - 1]
    }

    if (currentTrackIndex > 0) return currentTrackIndex - 1
    return queue.length - 1
  },

  getCurrentTrack: () => {
    const { queue, currentTrackIndex } = get()
    return queue[currentTrackIndex] ?? null
  },
}))
