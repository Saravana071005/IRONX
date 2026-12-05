import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { t } from '../lib/i18n.js'
import { todayISO } from '../lib/format.js'
import {
  DASHBOARD_MUSCLES,
  computeHomeMuscleDashboard,
  computeMuscleBalanceSummary
} from '../lib/homeMuscleDashboard.js'
import Icon from './Icon.jsx'
import MuscleAnatomyFallback from './MuscleAnatomyFallback.jsx'

const LazyAnatomy3DCanvas = lazy(() => import('./Anatomy3DCanvas.jsx'))

function shiftISO(iso, deltaDays) {
  try {
    const [y, m, d] = iso.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    dt.setDate(dt.getDate() + deltaDays)
    const ry = dt.getFullYear()
    const rm = String(dt.getMonth() + 1).padStart(2, '0')
    const rd = String(dt.getDate()).padStart(2, '0')
    return `${ry}-${rm}-${rd}`
  } catch {
    return iso
  }
}

export default function HomeMuscleDashboard({ S }) {
  const todayStr = useMemo(() => todayISO(), [])
  const [selectedDate, setSelectedDate] = useState(todayStr)
  const [view, setView] = useState('front') // 'front' | 'back'
  const [selectedMuscle, setSelectedMuscle] = useState(null)
  const [clientReady, setClientReady] = useState(false)
  const [useStaticFallback, setUseStaticFallback] = useState(false)
  const [resetSignal, setResetSignal] = useState(0)

  useEffect(() => {
    setClientReady(true)
  }, [])

  const dashboard = useMemo(
    () => computeHomeMuscleDashboard(S, selectedDate),
    [S?.workouts, S?.active, S?.dayPlan, S?.weeklySchedule, S?.workoutTemplates, S?.customEx, selectedDate]
  )

  const balanceGroups = useMemo(
    () => computeMuscleBalanceSummary(S, selectedDate),
    [S?.workouts, S?.customEx, selectedDate]
  )

  // Filter quick-select chips by currently visible side so UI stays uncluttered
  const viewMuscles = useMemo(() => {
    return DASHBOARD_MUSCLES.filter(m => m.views.includes(view))
  }, [view])

  const inspectedMuscle = useMemo(() => {
    if (selectedMuscle && dashboard.muscles[selectedMuscle]) {
      return dashboard.muscles[selectedMuscle]
    }
    // Helpful default focus: first completed muscle, else first planned muscle, else null prompt
    const firstId = dashboard.completedMuscleIds[0] || dashboard.plannedMuscleIds[0] || null
    return firstId ? dashboard.muscles[firstId] : null
  }, [selectedMuscle, dashboard])

  const handleSelectMuscle = useCallback((slug) => {
    setSelectedMuscle(slug)
    const def = dashboard.muscles[slug]
    if (def && !def.views.includes(view)) {
      setView(def.primaryView)
    }
  }, [dashboard.muscles, view])

  const handleWebGLFallback = useCallback(() => {
    setUseStaticFallback(true)
  }, [])

  const isSelectedToday = selectedDate === todayStr

  const completedChips = useMemo(
    () => dashboard.completedMuscleIds.map(id => dashboard.muscles[id]).filter(Boolean),
    [dashboard.completedMuscleIds, dashboard.muscles]
  )
  const plannedChips = useMemo(
    () => dashboard.plannedMuscleIds.map(id => dashboard.muscles[id]).filter(Boolean),
    [dashboard.plannedMuscleIds, dashboard.muscles]
  )

  const statusPillStyle = (status) => {
    if (status === 'completed' || status === 'Trained') {
      return {
        background: 'rgba(16, 185, 129, 0.16)',
        border: '1px solid rgba(52, 211, 153, 0.45)',
        color: '#6EE7B7'
      }
    }
    if (status === 'planned' || status === 'Recovery') {
      return {
        background: status === 'Recovery' ? 'rgba(245, 158, 11, 0.14)' : 'rgba(56, 189, 248, 0.14)',
        border: status === 'Recovery' ? '1px solid rgba(251, 191, 36, 0.36)' : '1px solid rgba(147, 197, 253, 0.4)',
        color: status === 'Recovery' ? '#FCD34D' : '#BAE6FD'
      }
    }
    if (status === 'Recently Trained') {
      return {
        background: 'rgba(255, 255, 255, 0.08)',
        border: '1px solid rgba(255, 255, 255, 0.16)',
        color: '#E4E4E7'
      }
    }
    return {
      background: 'rgba(255, 255, 255, 0.04)',
      border: '1px solid rgba(255, 255, 255, 0.1)',
      color: 'var(--label-2, #A1A1AA)'
    }
  }

  return (
    <div className="ironx-3d-muscle-dashboard" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Interactive 3D Anatomy Stage Card */}
      <div
        style={{
          borderRadius: 18,
          background: 'radial-gradient(circle at 50% 35%, rgba(255,255,255,0.06) 0%, rgba(12,12,15,0.92) 72%)',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          padding: '14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10
        }}
      >
        {/* Top Control Strip: Before/After Status + Date Switcher + View Toggle */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {dashboard.hasCompletedWorkout ? (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '4px 10px',
                  borderRadius: 9999,
                  ...statusPillStyle('completed')
                }}
              >
                ✓ {t('Workout Completed')} · {dashboard.targetDate}
              </span>
            ) : (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '4px 10px',
                  borderRadius: 9999,
                  ...statusPillStyle('untrained')
                }}
              >
                {dashboard.hasPlannedWorkout ? t('Not Trained Yet · Planned Targets') : t('No Completed Workout')}
              </span>
            )}
          </div>

          {/* Date Selector (Inspect Before / After Workout by Date) */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              onClick={() => setSelectedDate(d => shiftISO(d, -1))}
              aria-label={t('Previous Day')}
              style={{
                width: 28,
                height: 28,
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.12)',
                background: 'rgba(255,255,255,0.05)',
                color: '#E4E4E7',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Icon name="chevronLeft" size={13} />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(todayStr)}
              style={{
                height: 28,
                padding: '0 9px',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.12)',
                background: 'rgba(255,255,255,0.05)',
                color: '#F4F4F5',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              {isSelectedToday ? t('Today') : selectedDate}
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(d => (d < todayStr ? shiftISO(d, 1) : d))}
              disabled={isSelectedToday}
              aria-label={t('Next Day')}
              style={{
                width: 28,
                height: 28,
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.12)',
                background: 'rgba(255,255,255,0.05)',
                color: isSelectedToday ? 'rgba(255,255,255,0.28)' : '#E4E4E7',
                cursor: isSelectedToday ? 'default' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Icon name="chevronRight" size={13} />
            </button>
          </div>
        </div>

        {/* Front / Back View Toggle + Reset Rotation */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap'
          }}
        >
          <div
            role="tablist"
            aria-label={t('3D Model View')}
            style={{
              display: 'inline-flex',
              background: '#16161A',
              border: '1px solid rgba(255,255,255,0.1)',
              borderRadius: 10,
              padding: 3,
              gap: 3
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={view === 'front'}
              onClick={() => {
                setView('front')
                setResetSignal(s => s + 1)
              }}
              style={{
                padding: '5px 12px',
                borderRadius: 7,
                border: 'none',
                background: view === 'front' ? '#FFFFFF' : 'transparent',
                color: view === 'front' ? '#09090B' : '#A1A1AA',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              {t('Front View')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'back'}
              onClick={() => {
                setView('back')
                setResetSignal(s => s + 1)
              }}
              style={{
                padding: '5px 12px',
                borderRadius: 7,
                border: 'none',
                background: view === 'back' ? '#FFFFFF' : 'transparent',
                color: view === 'back' ? '#09090B' : '#A1A1AA',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              {t('Back View')}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setResetSignal(s => s + 1)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '5px 10px',
              borderRadius: 8,
              background: 'rgba(255,255,255,0.05)',
              border: '1px solid rgba(255,255,255,0.1)',
              color: '#A1A1AA',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer'
            }}
            title={t('Reset angle')}
          >
            <Icon name="reset" size={12} />
            <span>{t('Reset Angle')}</span>
          </button>
        </div>

        {/* 3D Canvas Viewport with Non-blocking Lazy Loading & WebGL Fallback */}
        <div
          style={{
            position: 'relative',
            width: '100%',
            height: 315,
            borderRadius: 14,
            background: 'radial-gradient(circle at 50% 42%, rgba(255,255,255,0.05) 0%, #09090C 78%)',
            border: '1px solid rgba(255,255,255,0.06)',
            overflow: 'hidden'
          }}
        >
          {clientReady && !useStaticFallback ? (
            <Suspense
              fallback={
                <MuscleAnatomyFallback
                  muscleStatuses={dashboard.muscles}
                  view={view}
                  selectedMuscle={selectedMuscle}
                  onSelectMuscle={handleSelectMuscle}
                />
              }
            >
              <LazyAnatomy3DCanvas
                muscleStatuses={dashboard.muscles}
                view={view}
                selectedMuscle={selectedMuscle}
                onSelectMuscle={handleSelectMuscle}
                onWebGLFallback={handleWebGLFallback}
                resetSignal={resetSignal}
              />
            </Suspense>
          ) : (
            <MuscleAnatomyFallback
              muscleStatuses={dashboard.muscles}
              view={view}
              selectedMuscle={selectedMuscle}
              onSelectMuscle={handleSelectMuscle}
            />
          )}

          {/* Legend & Interaction Hint Overlay */}
          <div
            style={{
              position: 'absolute',
              left: 10,
              right: 10,
              bottom: 8,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
              pointerEvents: 'none'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 10, color: '#A1A1AA', fontWeight: 600 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#34D399' }} />
                {t('Completed')}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', border: '1.5px dashed #93C5FD' }} />
                {t('Planned')}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#9CA3AF' }} />
                {t('Untrained')}
              </span>
            </div>
            <span style={{ fontSize: 10, color: '#71717A', fontWeight: 600 }}>
              {useStaticFallback ? t('Tap muscle group') : t('Drag to rotate · Tap muscle')}
            </span>
          </div>
        </div>

        {/* Before / After Concrete Activity Tags */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {completedChips.length > 0 ? (
            completedChips.map(m => (
              <button
                key={`done-${m.id}`}
                type="button"
                onClick={() => handleSelectMuscle(m.id)}
                style={{
                  padding: '4px 10px',
                  borderRadius: 9999,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  ...statusPillStyle('completed')
                }}
              >
                {`${t(m.label)} – ${t('Workout Completed')}`}
              </button>
            ))
          ) : plannedChips.length > 0 ? (
            plannedChips.map(m => (
              <button
                key={`plan-${m.id}`}
                type="button"
                onClick={() => handleSelectMuscle(m.id)}
                style={{
                  padding: '4px 10px',
                  borderRadius: 9999,
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: 'pointer',
                  ...statusPillStyle('planned')
                }}
              >
                {`${t(m.label)} – ${t('Not Trained')} (${t('Planned')})`}
              </button>
            ))
          ) : (
            <span style={{ fontSize: 12, color: 'var(--label-2, #A1A1AA)' }}>
              {t('Not Trained Yet')} — {t('Completed exercises update muscle activity automatically.')}
            </span>
          )}
        </div>

        {/* Selectable Muscle Group Quick Selector */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {viewMuscles.map(m => {
            const st = dashboard.muscles[m.id]?.status || 'untrained'
            const isSel = selectedMuscle === m.id
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => handleSelectMuscle(m.id)}
                style={{
                  padding: '5px 9px',
                  borderRadius: 8,
                  fontSize: 11,
                  fontWeight: isSel ? 700 : 600,
                  cursor: 'pointer',
                  border: isSel
                    ? '1px solid #FFFFFF'
                    : st === 'completed'
                      ? '1px solid rgba(52, 211, 153, 0.45)'
                      : st === 'planned'
                        ? '1px dashed rgba(147, 197, 253, 0.45)'
                        : '1px solid rgba(255,255,255,0.1)',
                  background: isSel ? '#FFFFFF' : 'rgba(255,255,255,0.04)',
                  color: isSel ? '#09090B' : st === 'completed' ? '#6EE7B7' : '#D4D4D8'
                }}
              >
                {t(m.label)}
              </button>
            )
          })}
        </div>

        {/* Selected Muscle Inspector Card */}
        {inspectedMuscle ? (
          <div
            style={{
              borderRadius: 12,
              background: '#141418',
              border: '1px solid rgba(255,255,255,0.1)',
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF' }}>
                  {t(inspectedMuscle.label)}
                </div>
                <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                  {inspectedMuscle.anatomical}
                </div>
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '3px 9px',
                  borderRadius: 9999,
                  ...statusPillStyle(
                    inspectedMuscle.status === 'completed'
                      ? 'completed'
                      : inspectedMuscle.status === 'planned'
                        ? 'planned'
                        : inspectedMuscle.recentStatusLabel
                  )
                }}
              >
                {t(inspectedMuscle.recentStatusLabel)}
              </span>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 8,
                fontSize: 12,
                color: '#D4D4D8'
              }}
            >
              <div>
                <span style={{ color: '#71717A', display: 'block', fontSize: 10, textTransform: 'uppercase', fontWeight: 700 }}>
                  {t('Last Workout Date')}
                </span>
                <strong>{inspectedMuscle.lastWorkoutDate || t('None recorded')}</strong>
              </div>
              <div>
                <span style={{ color: '#71717A', display: 'block', fontSize: 10, textTransform: 'uppercase', fontWeight: 700 }}>
                  {t('Completed Sets & Reps')}
                </span>
                <strong>
                  {inspectedMuscle.completedSets > 0
                    ? `${inspectedMuscle.completedSets} ${t('sets')} · ${inspectedMuscle.completedReps} ${t('reps')}`
                    : t('0 completed sets')}
                </strong>
              </div>
            </div>

            <div>
              <div style={{ fontSize: 10, color: '#71717A', textTransform: 'uppercase', fontWeight: 700, marginBottom: 4 }}>
                {inspectedMuscle.status === 'planned' ? t('Planned Exercises') : t('Related Exercises')}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {(inspectedMuscle.relatedExercises || []).slice(0, 4).map((ex, idx) => (
                  <span
                    key={`${ex.name}-${idx}`}
                    style={{
                      fontSize: 11,
                      padding: '3px 8px',
                      borderRadius: 6,
                      background: 'rgba(255,255,255,0.06)',
                      color: '#E4E4E7'
                    }}
                  >
                    {ex.name}
                    {ex.sets > 0 ? ` (${ex.sets}×${ex.reps > 0 ? Math.max(1, Math.round(ex.reps / Math.max(1, ex.sets))) : 10})` : ''}
                  </span>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: '#A1A1AA', textAlign: 'center', padding: '6px 0' }}>
            {t('Select any muscle on the 3D model to inspect exercises, last date, and sets/reps.')}
          </div>
        )}

        <div style={{ fontSize: 10, color: '#71717A', lineHeight: 1.35 }}>
          {t('Workout activity map reflects saved sessions only — not a physical body scan or growth estimate.')}
        </div>
      </div>

      {/* Compact Muscle Training Balance (6 Canonical Groups) */}
      <div
        className="muscle-training-balance-card"
        style={{
          borderRadius: 16,
          background: 'var(--surface-2, #151519)',
          border: '1px solid var(--borders, #2E2E35)',
          padding: '14px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--label, #F5F5F5)' }}>
              {t('Muscle Training Balance')}
            </div>
            <div style={{ fontSize: 11, color: 'var(--label-2, #A1A1AA)' }}>
              {t('7-day completed session frequency & recovery windows')}
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
            gap: 8
          }}
        >
          {balanceGroups.map(grp => (
            <div
              key={grp.key}
              style={{
                padding: '10px 12px',
                borderRadius: 12,
                background: 'rgba(255,255,255,0.03)',
                border: '1px solid rgba(255,255,255,0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: 5
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--label, #FFFFFF)' }}>
                  {t(grp.label)}
                </span>
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '2px 7px',
                    borderRadius: 9999,
                    ...statusPillStyle(grp.status)
                  }}
                >
                  {t(grp.status)}
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--label-2, #A1A1AA)' }}>
                {grp.sessions7d} {grp.sessions7d === 1 ? t('session') : t('sessions')} · {grp.totalSets7d} {t('sets')} (7d)
              </div>
              <div style={{ fontSize: 10, color: '#71717A' }}>
                {grp.recoveryBlocked
                  ? t('Recovering — allow rest before retraining')
                  : grp.lastTrainedDate
                    ? `${t('Last')}: ${grp.lastTrainedDate}`
                    : t('Ready when scheduled')}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
