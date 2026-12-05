import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import AppHeader, { WaveformBrandEmblem } from './AppHeader.jsx'

describe('AppHeader — IRONX Premium Monochrome Top Header', () => {
  it('renders waveform emblem, IRONX wordmark on the left, and circular profile button on the right', () => {
    const onBrandClick = vi.fn()
    const onProfileClick = vi.fn()
    const html = renderToString(
      <AppHeader onBrandClick={onBrandClick} onProfileClick={onProfileClick} />
    )

    expect(html).toContain('role="banner"')
    expect(html).toContain('mobile-header-bar')
    expect(html).toContain('app-header-bar')
    expect(html).toContain('ironx-waveform-emblem')
    expect(html).toContain('IRONX')
    expect(html).toContain('app-header-profile-btn')
    expect(html).toContain('aria-label="Profile"')
    // Does not fall back to the old red dumbbell logo image in the top bar
    expect(html).not.toContain('/ironx-logo.png')
    // Preserves left-to-right ordering: brand before profile
    expect(html.indexOf('IRONX')).toBeLessThan(html.indexOf('app-header-profile-btn'))
  })

  it('renders 7 symmetric white waveform/barbell pill bars cleanly', () => {
    const svg = renderToString(<WaveformBrandEmblem height={24} />)
    const rects = svg.match(/<rect /g) || []
    expect(rects.length).toBe(7)
    expect(svg).toContain('#FFFFFF')
  })
})
