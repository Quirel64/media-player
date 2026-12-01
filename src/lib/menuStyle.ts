/*
  Which track context menu to show. Default "auto" follows the input:
  touch/pen = bottom sheet, mouse = cursor popover. The explicit options exist
  so the two layouts can be compared on the same device (EventLog toggle or
  ?menu=popover / ?menu=sheet). Read at open time, so changes apply immediately.
*/
export type MenuStyle = 'auto' | 'sheet' | 'popover'

const STORAGE_KEY = 'context-menu-style'

function isMenuStyle(value: string | null): value is MenuStyle {
  return value === 'auto' || value === 'sheet' || value === 'popover'
}

export function getMenuStyle(): MenuStyle {
  // URL wins for one-off testing without touching the saved preference.
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('menu')
    if (isMenuStyle(fromUrl)) return fromUrl
  } catch { /* ignore */ }
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (isMenuStyle(saved)) return saved
  } catch { /* private mode */ }
  return 'auto'
}

export function setMenuStyle(style: MenuStyle): void {
  try { localStorage.setItem(STORAGE_KEY, style) } catch { /* private mode */ }
}

export function resolveMenuStyle(pointerType: string | undefined): 'sheet' | 'popover' {
  const style = getMenuStyle()
  if (style === 'sheet' || style === 'popover') return style
  return pointerType === 'mouse' ? 'popover' : 'sheet'
}
