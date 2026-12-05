import React from 'react'
import { t } from '../lib/i18n.js'

/**
 * Clean interactive 2D anatomical SVG silhouette mapped identically to all
 * 14 dashboard muscle groups. Used automatically:
 * - While the Three.js WebGL canvas asynchronously lazy-loads
 * - On devices / environments where WebGL is unavailable (or during SSR)
 */

const FRONT_PATHS = [
  { id: 'front-delts', label: 'Front Shoulders', d: 'M62 66c-12 2-20 11-22 22l15 4c2-11 7-18 13-22z M158 66c12 2 20 11 22 22l-15 4c-2-11-7-18-13-22z' },
  { id: 'side-delts', label: 'Side Shoulders', d: 'M40 72c-8 7-11 16-10 26l11-4c2-8 5-14 9-19z M180 72c8 7 11 16 10 26l-11-4c-2-8-5-14-9-19z' },
  { id: 'chest', label: 'Chest', d: 'M71 69h37v32c-13 2-26-1-34-8-5-7-5-16-3-24z M149 69h-37v32c13 2 26-1 34-8 5-7 5-16 3-24z' },
  { id: 'biceps', label: 'Biceps', d: 'M37 101c-6 10-7 22-4 32l12 2c2-11 4-22 7-31z M183 101c6 10 7 22 4 32l-12 2c-2-11-4-22-7-31z' },
  { id: 'abs', label: 'Abs', d: 'M90 105h18v15H90z M112 105h18v15h-18z M91 124h17v15H91z M112 124h17v15h-17z M93 143h15v15H93z M112 143h15v15h-15z' },
  { id: 'quadriceps', label: 'Quadriceps', d: 'M74 176l26 3-4 68-18-3c-7-22-7-46-4-68z M146 176l-26 3 4 68 18-3c7-22 7-46 4-68z' },
  { id: 'calves', label: 'Calves', d: 'M74 258l14 4-3 36-11-4c-4-11-3-24 0-36z M146 258l-14 4 3 36 11-4c4-11 3-24 0-36z' }
]

const BACK_PATHS = [
  { id: 'traps', label: 'Trapezius', d: 'M98 54h24l18 15-24 31h-12l-24-31z' },
  { id: 'rear-delts', label: 'Rear Shoulders', d: 'M62 69c-11 3-18 11-21 22l15 4c2-10 6-17 11-22z M158 69c11 3 18 11 21 22l-15 4c-2-10-6-17-11-22z' },
  { id: 'side-delts', label: 'Side Shoulders', d: 'M40 73c-8 7-11 16-10 25l10-3c2-8 5-14 8-19z M180 73c8 7 11 16 10 25l-10-3c-2-8-5-14-8-19z' },
  { id: 'lats', label: 'Lats', d: 'M70 86l33 17-5 35-23-12c-8-13-9-26-5-40z M150 86l-33 17 5 35 23-12c8-13 9-26 5-40z' },
  { id: 'lower-back', label: 'Lower Back', d: 'M92 128h16v30H92z M112 128h16v30h-16z' },
  { id: 'triceps', label: 'Triceps', d: 'M37 101c-6 10-7 22-4 33l12 2c2-11 4-23 7-32z M183 101c6 10 7 22 4 33l-12 2c-2-11-4-23-7-32z' },
  { id: 'glutes', label: 'Glutes', d: 'M74 162h33v29c-14 5-27 1-33-10z M146 162h-33v29c14 5 27 1 33-10z' },
  { id: 'hamstrings', label: 'Hamstrings', d: 'M76 196l25 2-4 54-19-2c-5-18-5-36-2-54z M144 196l-25 2 4 54 19-2c5-18 5-36 2-54z' },
  { id: 'calves', label: 'Calves', d: 'M76 260l18 2-3 42-15-4c-4-13-4-27 0-40z M144 260l-18 2 3 42 15-4c4-13 4-27 0-40z' }
]

export default function MuscleAnatomyFallback({
  muscleStatuses = {},
  view = 'front',
  selectedMuscle = null,
  onSelectMuscle
}) {
  const parts = view === 'back' ? BACK_PATHS : FRONT_PATHS

  const fillFor = (id, isSelected) => {
    const st = muscleStatuses[id]?.status || 'untrained'
    if (st === 'completed') return isSelected ? '#6EE7B7' : '#34D399'
    if (st === 'planned') return 'rgba(148, 163, 184, 0.34)'
    return isSelected ? '#E4E4E7' : '#8A909B'
  }

  const strokeFor = (id, isSelected) => {
    const st = muscleStatuses[id]?.status || 'untrained'
    if (isSelected) return '#FFFFFF'
    if (st === 'completed') return '#A7F3D0'
    if (st === 'planned') return '#93C5FD'
    return '#27272A'
  }

  return (
    <div
      className="ironx-muscle-fallback"
      style={{
        width: '100%',
        height: '100%',
        minHeight: 300,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative'
      }}
    >
      <svg
        viewBox="0 0 220 340"
        style={{ width: '100%', maxWidth: 220, height: 292, display: 'block' }}
        role="img"
        aria-label={view === 'back' ? t('Back Anatomical Muscle Model') : t('Front Anatomical Muscle Model')}
      >
        {/* Silhouette Chassis */}
        <circle cx="110" cy="28" r="18" fill="#636873" />
        <rect x="101" y="44" width="18" height="16" rx="6" fill="#636873" />
        <path
          d="M66 64h88l12 22-8 76-14 14H76l-14-14-8-76z"
          fill="#525761"
        />
        <ellipse cx="110" cy="318" rx="64" ry="8" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />

        {/* Interactive Selectable Muscle Groups */}
        {parts.map((part) => {
          const isSelected = selectedMuscle === part.id
          const st = muscleStatuses[part.id]?.status || 'untrained'
          return (
            <path
              key={`${view}-${part.id}`}
              d={part.d}
              fill={fillFor(part.id, isSelected)}
              stroke={strokeFor(part.id, isSelected)}
              strokeWidth={isSelected ? '2.4' : st === 'planned' ? '1.8' : '1.1'}
              strokeDasharray={st === 'planned' && !isSelected ? '4 2.5' : undefined}
              strokeLinejoin="round"
              style={{ cursor: 'pointer', transition: 'all 0.16s ease' }}
              onClick={() => onSelectMuscle?.(part.id)}
            >
              <title>{t(part.label)}</title>
            </path>
          )
        })}
      </svg>
    </div>
  )
}
