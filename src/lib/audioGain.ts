/*
  iOS ignores HTMLMediaElement.volume: the setter silently accepts the write,
  the getter still reports 1, and playback stays at the hardware level. Desktop
  browsers honor it, which is why the same per-track slider worked on Windows
  and did nothing on iPhone.

  The only supported way to attenuate an element on iOS is to route it through
  an AudioContext GainNode (createMediaElementSource -> GainNode -> destination).
  That has a permanent consequence: once an element is routed, its audio belongs
  to the graph and cannot be sent back to the native path, so this stays behind
  an explicit switch. STATUS 2026-12-06: OFF by default on iOS. Safari 27's
  MediaElementAudioSourceNode has a tap bug ([WebKit 328316]) that replays audio
  after seeks/resumes and can wedge/freeze the media pipeline on large files, so
  per-track volume is desktop-only for now. `Gain: On` (or ?audiogain=on)
  re-enables the route for experiments; `Gain: Off` is the clean native path.

  Read at element creation time; changing the mode needs a reload because a
  routed element cannot be un-routed.
*/
import { addLog } from './logger'

export type AudioGainMode = 'auto' | 'on' | 'off'

const STORAGE_KEY = 'audio-gain-routing'

function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  if (/iP(hone|od|ad)/.test(ua)) return true
  // iPadOS 13+ reports a desktop "MacIntel" UA; touch points give it away.
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}

export function getAudioGainMode(): AudioGainMode {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('audiogain')
    if (fromUrl === 'auto' || fromUrl === 'on' || fromUrl === 'off') return fromUrl
  } catch { /* ignore */ }
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'auto' || saved === 'on' || saved === 'off') return saved
  } catch { /* private mode */ }
  return 'auto'
}

export function setAudioGainMode(mode: AudioGainMode): void {
  try { localStorage.setItem(STORAGE_KEY, mode) } catch { /* private mode */ }
}

/** Whether this boot should use a Web Audio gain node at all. */
export function isAudioGainEnabled(): boolean {
  const mode = getAudioGainMode()
  // 2026-12-06: 'auto' no longer routes on iOS. Safari 27's
  // MediaElementAudioSourceNode replays audio after a seek/resume (WebKit
  // 328316) and can wedge the media pipeline on large files, so the safe
  // default is the native path. Per-track volume on iOS is desktop-only until
  // the WebKit fix ships; `Gain: On` remains the explicit experiment.
  return mode === 'on'
}

let ctx: AudioContext | null = null
let source: MediaElementAudioSourceNode | null = null
let gain: GainNode | null = null
let routedEl: HTMLAudioElement | null = null
let currentGain = 1
let ducked = false
let windowHooksInstalled = false
let lastResumeLogAt = 0

const latencyMs = (v: number | undefined) =>
  typeof v === 'number' && v > 0 ? `${Math.round(v * 1000)} ms` : 'n/a'

/**
 * Move the graph level to `target` over `ms`. Ramps instead of assignment:
 * a hard gain change on a running element is itself a discontinuity (the
 * click at the edge of the click we are trying to remove).
 */
function scheduleGain(target: number, ms: number): void {
  if (!gain || !ctx) return
  const param = gain.gain
  const now = ctx.currentTime
  try {
    param.cancelScheduledValues(now)
    param.setValueAtTime(param.value, now)
    if (ms <= 0) param.setValueAtTime(target, now)
    else param.linearRampToValueAtTime(target, now + ms / 1000)
  } catch {
    try { param.value = target } catch { /* ignore */ }
  }
}

function ensureContext(): AudioContext | null {
  if (ctx && ctx.state !== 'closed') return ctx
  type AudioContextCtor = typeof AudioContext
  const Ctor: AudioContextCtor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext
  if (!Ctor) {
    addLog('web-audio gain unavailable: no AudioContext in this browser')
    return null
  }
  try {
    // 'interactive' keeps the output buffer small. 'playback' let iOS 27 buffer
    // roughly a second, which showed up as a silent track start and a burst of
    // pre-seek audio when scrubbing. WebKit also has a separate tap bug after a
    // seek/resume (bug 328316), so the latency numbers below tell us which one
    // we are still looking at.
    ctx = new Ctor({ latencyHint: 'interactive' })
    addLog(`web-audio context created (${ctx.state}, ${Math.round(ctx.sampleRate)} Hz, base ${latencyMs(ctx.baseLatency)}, output ${latencyMs(ctx.outputLatency)})`)
    ctx.addEventListener('statechange', () => {
      addLog(`web-audio context state: ${ctx?.state ?? 'closed'}`)
    })
    return ctx
  } catch (e) {
    addLog(`web-audio context failed: ${e}`)
    ctx = null
    return null
  }
}

/** Resume from a user gesture (iOS starts contexts suspended). */
export function resumeAudioGain(): void {
  if (!gain || !ctx) return
  const context = ctx
  if (context.state === 'running') return
  const now = Date.now()
  // A pointerdown storm must not produce a log line per tap.
  if (now - lastResumeLogAt > 2000) {
    lastResumeLogAt = now
    addLog(`web-audio resume requested (state ${context.state})`)
  }
  void context.resume()
    .then(() => {
      addLog(`web-audio context resumed (${context.state}, base ${latencyMs(context.baseLatency)}, output ${latencyMs(context.outputLatency)})`)
    })
    .catch((e) => addLog(`web-audio resume failed: ${e}`))
}

function installWindowHooks(el: HTMLAudioElement): void {
  // The first real tap is the gesture that lets iOS start the context. Capture
  // so it runs even if a row handler stops propagation. The element listener
  // is per-element (rebuilds create a fresh one), so it sits outside the guard.
  el.addEventListener('play', resumeAudioGain)
  if (windowHooksInstalled) return
  windowHooksInstalled = true
  const resume = () => resumeAudioGain()
  window.addEventListener('pointerdown', resume, true)
  window.addEventListener('keydown', resume, true)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') resume()
    else addLog(`app hidden (web-audio ${ctx?.state ?? 'none'})`)
  })
}

/**
 * Route `el` through Web Audio. Returns true when the graph is active.
 * Safe to call for a replacement element: the previous graph is detached.
 */
export function attachAudioGain(el: HTMLAudioElement): boolean {
  if (!isAudioGainEnabled()) {
    if (isIOS()) addLog('audio routing: native path — iOS per-track volume is off for now (WebKit tap bug / large-file freeze); Gain: On re-enables the experiment')
    return false
  }
  if (routedEl === el && source && gain) return true
  detachAudioGain()

  const context = ensureContext()
  if (!context) return false
  try {
    const src = context.createMediaElementSource(el)
    const g = context.createGain()
    g.gain.value = currentGain
    src.connect(g).connect(context.destination)
    source = src
    gain = g
    routedEl = el
    ducked = false
    // The element must stay at unity when the graph owns the level.
    try { el.volume = 1 } catch { /* ignore */ }
    installWindowHooks(el)
    addLog(`audio routing: web-audio gain ON (${context.state}) — element.volume ignored on iOS`)
    return true
  } catch (e) {
    addLog(`web-audio gain attach failed: ${e}`)
    try { source?.disconnect(); gain?.disconnect() } catch { /* ignore */ }
    source = null
    gain = null
    routedEl = null
    return false
  }
}

/**
 * The single place that applies a level to an element. Routed elements take the
 * value on the GainNode (and stay at unity); everything else uses element.volume.
 */
export function setElementVolume(el: HTMLAudioElement, value: number): void {
  const v = Math.max(0, Math.min(1, value))
  if (routedEl === el && gain) {
    currentGain = v
    // While ducked, only remember the target: the activation that ducked owns
    // the restore, and ramping up mid-swap would reintroduce the click.
    if (!ducked) scheduleGain(v, 30)
    try { if (el.volume !== 1) el.volume = 1 } catch { /* ignore */ }
    return
  }
  try { el.volume = v } catch { /* ignore */ }
}

/**
 * Mute the graph before a source discontinuity (src assignment, load()/reload,
 * seek). Safari's routed element can click or crackle at the splice; a short
 * ramp to zero makes the boundary inaudible. Pair with restoreAudioGain once
 * the new source is playing. The caller should wait ~one ramp before swapping
 * so the old audio is actually down at zero when the source changes.
 */
export function duckAudioGain(rampMs = 12): void {
  if (!gain || !ctx || !routedEl) return
  ducked = true
  scheduleGain(0, rampMs)
}

/** Fade back to the user's chosen level after a duck. Safe if not ducked. */
export function restoreAudioGain(rampMs = 60): void {
  if (!ducked) return
  ducked = false
  if (!gain || !ctx) return
  scheduleGain(currentGain, rampMs)
}

export function detachAudioGain(el?: HTMLAudioElement): void {
  if (el && routedEl && routedEl !== el) return
  ducked = false
  if (routedEl) routedEl.removeEventListener('play', resumeAudioGain)
  try { source?.disconnect() } catch { /* ignore */ }
  try { gain?.disconnect() } catch { /* ignore */ }
  source = null
  gain = null
  routedEl = null
}

/** Full teardown (engine unmount). A rebuild only calls detachAudioGain. */
export function disposeAudioGain(): void {
  detachAudioGain()
  if (ctx && ctx.state !== 'closed') {
    void ctx.close().catch(() => { /* ignore */ })
  }
  ctx = null
}

export function isAudioGainRouted(): boolean {
  return !!gain && !!routedEl
}

/**
 * One-line snapshot of the graph for engine logs. The output latency is the
 * useful number on iOS: it grows when the context moves to background audio,
 * which is exactly when the silent track start appears.
 */
export function getAudioGainSummary(): string | null {
  if (!ctx) return null
  return `${ctx.state}, base ${latencyMs(ctx.baseLatency)}, output ${latencyMs(ctx.outputLatency)}`
}

/** Current graph gain, or null when this boot is using element.volume. */
export function getAudioGainValue(): number | null {
  return gain ? currentGain : null
}
