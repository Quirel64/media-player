/**
 * Apply a 0..1 level to a media element.
 *
 * Desktop browsers honor HTMLMediaElement.volume. iOS/iPadOS ignores it (the
 * setter is silently discarded and the getter stays 1), and the only supported
 * workaround — routing the element through a Web Audio GainNode — was removed
 * on 2026-12-06. Device testing showed Safari 27's MediaElementAudioSourceNode
 * replays audio after seeks/resumes (WebKit 328316), can crackle at source
 * splices, and can freeze/wedge the media pipeline on large files.
 *
 * So per-track volume is desktop-only for now. On iPhone/iPad the hardware
 * volume buttons remain the only control. If WebKit ships the tap fix, the
 * gain route can be reintroduced behind a fresh, isolated implementation.
 */
export function setElementVolume(el: HTMLAudioElement, value: number): void {
  const v = Math.max(0, Math.min(1, value))
  try { el.volume = v } catch { /* ignore */ }
}
