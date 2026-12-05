import React from 'react'
import { t } from '../lib/i18n.js'

/**
 * Monochrome dumbbell-waveform emblem matching the IRONX reference header.
 * Left: 7-pill symmetric waveform mark + bold uppercase white IRONX wordmark.
 * Right: circular dark charcoal button containing white profile outline icon.
 */
export function WaveformBrandEmblem({ height = 24 }) {
  const aspectWidth = Math.round((height * 46) / 28)
  return (
    <svg
      width={aspectWidth}
      height={height}
      viewBox="0 0 46 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="ironx-waveform-emblem"
      style={{ display: 'block', flex: 'none' }}
    >
      <rect x="1.5" y="9.5" width="3" height="9" rx="1.5" fill="#F4F4F6" />
      <rect x="7" y="6" width="3.2" height="16" rx="1.6" fill="#F8F8FA" />
      <rect x="12.6" y="2" width="3.8" height="24" rx="1.9" fill="#FFFFFF" />
      <rect x="19.2" y="11.5" width="7.6" height="5" rx="2.5" fill="#FFFFFF" />
      <rect x="29.6" y="2" width="3.8" height="24" rx="1.9" fill="#FFFFFF" />
      <rect x="35.8" y="6" width="3.2" height="16" rx="1.6" fill="#F8F8FA" />
      <rect x="41.5" y="9.5" width="3" height="9" rx="1.5" fill="#F4F4F6" />
    </svg>
  )
}

export default function AppHeader({ onBrandClick, onProfileClick }) {
  return (
    <header className="mobile-header-bar app-header-bar" role="banner">
      <div className="app-header-inner">
        <button
          type="button"
          className="app-header-brand-btn"
          onClick={onBrandClick}
          aria-label="IRONX Home"
          title="IRONX Home"
        >
          <WaveformBrandEmblem height={24} />
          <span className="app-header-wordmark">IRONX</span>
        </button>

        <button
          type="button"
          className="app-header-profile-btn"
          onClick={onProfileClick}
          aria-label={t('Profile')}
          title={t('Profile & Settings')}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="8.6" r="3.3" />
            <path d="M5.8 19.2a6.2 6.2 0 0 1 12.4 0" />
          </svg>
        </button>
      </div>
    </header>
  )
}
