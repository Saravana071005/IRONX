import { useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'
import { getBeginnerExerciseDemo } from '../lib/exerciseDemos.js'

/**
 * Crisp monochrome stick-figure SVG illustration for movements lacking a direct
 * bodyweight GIF/video (or when offline). Zero decorative clutter.
 */
function IllustratedMovementSvg({ type = 'squat', compact = false }) {
  const stroke = compact ? '#D4D4D8' : '#111114'
  const accent = compact ? '#FFFFFF' : '#09090B'

  const renderShape = () => {
    switch (type) {
      case 'reverse_lunge':
        return (
          <g stroke={stroke} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <circle cx="54" cy="24" r="8" fill={stroke} stroke="none" />
            {/* Front standing + step back posture */}
            <path d="M54 34 L54 64 L36 64 L36 96" />
            <path d="M54 64 L78 82 L84 96" strokeDasharray="4 3" />
            <path d="M54 42 L40 54" />
            <path d="M90 66 L76 66 M80 62 L76 66 L80 70" stroke={accent} strokeWidth="2.5" />
          </g>
        )
      case 'flutter_kicks':
        return (
          <g stroke={stroke} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none">
            {/* Mat */}
            <line x1="12" y1="90" x2="108" y2="90" strokeWidth="2.5" strokeOpacity="0.4" />
            {/* Supine torso */}
            <circle cx="24" cy="76" r="7" fill={stroke} stroke="none" />
            <path d="M31 82 L66 84" />
            {/* Alternating raised legs */}
            <path d="M66 84 L98 62" />
            <path d="M66 84 L100 76" strokeDasharray="4 3" />
            <path d="M92 52 L92 64" stroke={accent} strokeWidth="2.2" />
          </g>
        )
      case 'calf_raise':
        return (
          <g stroke={stroke} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <circle cx="60" cy="20" r="8" fill={stroke} stroke="none" />
            <path d="M60 30 L60 64 L54 88 L64 94 M60 64 L68 88 L76 94" />
            <path d="M84 86 L84 70 M80 74 L84 70 L88 74" stroke={accent} strokeWidth="2.5" />
          </g>
        )
      default:
        return (
          <g stroke={stroke} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <circle cx="60" cy="22" r="8" fill={stroke} stroke="none" />
            <path d="M60 32 L50 58 L68 72 L64 96" />
            <path d="M52 40 L74 44" />
          </g>
        )
    }
  }

  return (
    <svg viewBox="0 0 120 110" width="100%" height="100%" aria-hidden="true">
      {renderShape()}
    </svg>
  )
}

/**
 * Static, beginner-friendly thumbnail shown inside Today's Workout rows.
 * Never autoplays animation on list cards.
 */
export function BeginnerExerciseThumb({ exerciseId, size = 56 }) {
  const demo = getBeginnerExerciseDemo(exerciseId)
  const [fallbackIdx, setFallbackIdx] = useState(0)

  const candidates = [demo.stillUrl, demo.fallbackStillUrl].filter(Boolean)
  const src = candidates[fallbackIdx] || null

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: 10,
        background: src ? '#FFFFFF' : '#18181C',
        border: '1px solid #303036',
        overflow: 'hidden',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      {src ? (
        <img
          src={src}
          alt={t(demo.name)}
          loading="lazy"
          decoding="async"
          onError={() => setFallbackIdx(i => i + 1)}
          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
        />
      ) : (
        <div style={{ width: '82%', height: '82%' }}>
          <IllustratedMovementSvg type={demo.illustrationType} compact />
        </div>
      )}
    </div>
  )
}

/**
 * Clean Beginner Exercise Demonstration Modal.
 * Opens a single selected exercise with play/pause control, form guide, breathing & mistakes.
 */
export default function ExerciseDemoModal({ exercise, onClose, onStartExercise }) {
  const [playing, setPlaying] = useState(true)
  const [useAltMedia, setUseAltMedia] = useState(false)
  const [imgErr, setImgErr] = useState(false)

  if (!exercise) return null
  const demo = getBeginnerExerciseDemo(exercise.exerciseId || exercise.id)

  const primaryUrl = useAltMedia
    ? (playing ? (demo.altAnimatedUrl || demo.animatedUrl) : (demo.altStillUrl || demo.stillUrl))
    : (playing ? (demo.animatedUrl || demo.fallbackAnimatedUrl) : (demo.stillUrl || demo.fallbackStillUrl))

  const modalNode = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t(exercise.name || demo.name)}
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1300,
        background: 'rgba(9, 9, 11, 0.88)',
        backdropFilter: 'blur(14px)',
        WebkitBackdropFilter: 'blur(14px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px 14px'
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 480,
          maxHeight: '90dvh',
          overflowY: 'auto',
          background: '#18181C',
          border: '1px solid #303036',
          borderRadius: 18,
          padding: '18px 18px 20px',
          color: '#FFFFFF',
          display: 'flex',
          flexDirection: 'column',
          gap: 14
        }}
      >
        {/* Modal Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.1em', color: '#A1A1AA', textTransform: 'uppercase' }}>
              {t('EXERCISE DEMONSTRATION')}
            </div>
            <h3 style={{ margin: '3px 0 0', fontSize: 20, fontWeight: 900, color: '#FFFFFF' }}>
              {t(exercise.name || demo.name)}
            </h3>
            <div style={{ fontSize: 12, color: '#D4D4D8', marginTop: 3 }}>
              {exercise.mode === 'hold'
                ? `${exercise.targetSets || 2} sets × ${exercise.targetDurationSec || 20}s hold`
                : `${exercise.targetSets || 2} sets × ${exercise.targetReps || 8} reps`}
              {exercise.restSec ? ` · ${exercise.restSec}s ${t('rest')}` : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close demonstration')}
            style={{ width: 32, height: 32, borderRadius: 9999, background: '#242429', border: '1px solid #303036', color: '#FFFFFF', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="xmark" size={15} />
          </button>
        </div>

        {/* Consistent Aspect-Ratio Demo Player / Illustrated Guide */}
        <div
          style={{
            width: '100%',
            aspectRatio: '4 / 3',
            maxHeight: 240,
            borderRadius: 14,
            background: '#FFFFFF',
            border: '1px solid #303036',
            position: 'relative',
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          {primaryUrl && !imgErr ? (
            <img
              src={primaryUrl}
              alt={t('{0} demonstration', exercise.name || demo.name)}
              onError={() => setImgErr(true)}
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          ) : (
            <div style={{ width: '80%', height: '80%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
              <IllustratedMovementSvg type={demo.illustrationType} compact={false} />
              <span style={{ fontSize: 11, fontWeight: 700, color: '#52525B', marginTop: 4 }}>
                {t('Illustrated Beginner Guide')}
              </span>
            </div>
          )}

          {primaryUrl && !imgErr && (
            <div style={{ position: 'absolute', bottom: 8, right: 8, display: 'flex', gap: 6 }}>
              {demo.altAnimatedUrl && (
                <button
                  type="button"
                  onClick={() => setUseAltMedia(v => !v)}
                  style={{ padding: '5px 10px', borderRadius: 9999, background: 'rgba(17,17,20,0.85)', color: '#FFFFFF', border: '1px solid rgba(255,255,255,0.2)', fontSize: 11, fontWeight: 700 }}
                >
                  {useAltMedia ? t('Standard View') : t('Supported View')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPlaying(p => !p)}
                style={{ padding: '5px 11px', borderRadius: 9999, background: 'rgba(17,17,20,0.85)', color: '#FFFFFF', border: '1px solid rgba(255,255,255,0.2)', fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <Icon name={playing ? 'pause' : 'play'} size={11} />
                {playing ? t('Pause') : t('Play Demo')}
              </button>
            </div>
          )}
        </div>

        {/* Plain-Language Guidance Sections */}
        <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 12, padding: '12px 14px', fontSize: 13, color: '#E4E4E7', lineHeight: 1.45 }}>
          {t(demo.simpleExplanation)}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12, color: '#D4D4D8' }}>
          <div style={{ background: '#111114', border: '1px solid #303036', borderRadius: 11, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 4 }}>
              {t('Starting Position')}
            </div>
            <div style={{ lineHeight: 1.45 }}>{t(demo.startingPosition)}</div>
          </div>

          <div style={{ background: '#111114', border: '1px solid #303036', borderRadius: 11, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 6 }}>
              {t('Step-by-Step')}
            </div>
            <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 5, lineHeight: 1.4 }}>
              {demo.steps.map((st, idx) => (
                <li key={idx}>{t(st)}</li>
              ))}
            </ol>
          </div>

          <div style={{ background: '#111114', border: '1px solid #303036', borderRadius: 11, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 4 }}>
              {t('Breathing')}
            </div>
            <div style={{ lineHeight: 1.45 }}>{t(demo.breathing)}</div>
          </div>

          <div style={{ background: '#111114', border: '1px solid #303036', borderRadius: 11, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 4 }}>
              {t('Common Mistakes to Avoid')}
            </div>
            <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4, lineHeight: 1.4 }}>
              {demo.commonMistakes.map((m, idx) => (
                <li key={idx}>{t(m)}</li>
              ))}
            </ul>
          </div>

          <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 11, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, fontWeight: 800, color: '#FFFFFF', textTransform: 'uppercase', marginBottom: 4 }}>
              {t('Beginner Alternative')}
            </div>
            <div style={{ lineHeight: 1.45 }}>{t(demo.beginnerAlternative)}</div>
          </div>
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', gap: 8, paddingTop: 4 }}>
          <Button variant="secondary" onClick={onClose} style={{ flex: 1 }}>
            {t('Close')}
          </Button>
          {onStartExercise && (
            <Button
              variant="acc"
              onClick={() => {
                onClose()
                onStartExercise(exercise)
              }}
              style={{ flex: 2, fontWeight: 800 }}
            >
              <Icon name="camera" size={14} /> {t('Start Exercise')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )

  return (typeof document !== 'undefined' && document.body)
    ? createPortal(modalNode, document.body)
    : modalNode
}
