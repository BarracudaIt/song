import type { ColorTokens } from '../shared/types'

export const COLOR_VAR_NAMES: Record<keyof ColorTokens, string> = {
  bg: '--bg',
  bgSoft: '--bg-soft',
  surface: '--surface',
  surface2: '--surface-2',
  border: '--border',
  text: '--text',
  muted: '--muted',
  primary: '--primary',
  primaryInk: '--primary-ink',
  secondary: '--secondary',
  accent: '--accent',
  success: '--success',
  danger: '--danger',
  warning: '--warning',
  video: '--video',
  videoInk: '--video-ink',
  focus: '--focus',
}

function faviconDataUrl(colors: ColorTokens): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="18" fill="${colors.primary}"/><path d="M38 14v26a7 7 0 1 1-4-6.3V21l-13 3v20a7 7 0 1 1-4-6.3V20l21-6Z" fill="${colors.video}"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function isLightColor(hex: string): boolean {
  const value = hex.replace('#', '')
  if (value.length !== 6) return false
  const r = parseInt(value.slice(0, 2), 16) / 255
  const g = parseInt(value.slice(2, 4), 16) / 255
  const b = parseInt(value.slice(4, 6), 16) / 255
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55
}

export function applyTheme(colors: ColorTokens): void {
  const root = document.documentElement
  for (const [token, cssVar] of Object.entries(COLOR_VAR_NAMES)) {
    root.style.setProperty(cssVar, colors[token as keyof ColorTokens])
  }
  root.style.colorScheme = isLightColor(colors.bg) ? 'light' : 'dark'
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  meta.content = colors.bg
  let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!icon) {
    icon = document.createElement('link')
    icon.rel = 'icon'
    document.head.appendChild(icon)
  }
  icon.href = faviconDataUrl(colors)
}
