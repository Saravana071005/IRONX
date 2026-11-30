import { useState, useEffect, useRef, useMemo } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import Icon from './Icon.jsx'
import { t } from '../lib/i18n.js'
import {
  startWalkingSession,
  pauseWalkingSession,
  resumeWalkingSession,
  calculateElapsedActiveSeconds,
  stopAndFinalizeWalkingSession,
  calculateWalkingDistance,
  calculateWalkingCalories,
  getActiveWalkingSession,
  saveActiveWalkingSession,
  clearActiveWalkingSession,
  checkAppleHealthAvailability,
  getStoredAppleHealthStatus,
  queryLiveSessionSteps,
  detectDeviceSensorCapabilities
} from '../lib/appleHealth.js'

export default function CardioWalkingTracker({ onClose, onSaved }) {
  const S = useStore(s => s.S)
  const logCardio = useStore(s => s.logCardio)
  const { toast } = useUI()

  // Active session object (restored from localStorage if exists)
  const [session, setSession] = useState(() => getActiveWalkingSession())
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [liveSteps, setLiveSteps] = useState(() => {
    const active = getActiveWalkingSession()
    return Number(active?.sessionSteps) || Number(active?.steps) || 0
  })
  const [isFinishing, setIsFinishing] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const [healthStatus, setHealthStatus] = useState(getStoredAppleHealthStatus())
  const [availInfo, setAvailInfo] = useState({ available: false })
  const [sensorCaps, setSensorCaps] = useState(() => detectDeviceSensorCapabilities())
  const [stepQueryStatus, setStepQueryStatus] = useState('idle')
  const [completedSummary, setCompletedSummary] = useState(null)

  const timerRef = useRef(null)

  // User biometrics for deterministic distance and calorie estimation
  const userWeight = useMemo(() => {
    const bwList = S?.bodyweight || []
    if (bwList.length > 0) {
      const last = bwList[bwList.length - 1]
      return Number(last?.w) || 70
    }
    return 70
  }, [S?.bodyweight])

  const userHeight = useMemo(() => {
    return Number(S?.profile?.height) || 175
  }, [S?.profile])

  // Check HealthKit availability
  useEffect(() => {
    checkAppleHealthAvailability().then(info => setAvailInfo(info))
  }, [])

  // Timer loop: computes duration from actual start and pause timestamps
  // CRITICAL REQUIREMENT: Timer ONLY calculates elapsed time. NEVER generates fake steps!
  useEffect(() => {
    const updateTick = () => {
      if (session && (session.status === 'active' || session.status === 'paused')) {
        const secs = calculateElapsedActiveSeconds(session, Date.now())
        setElapsedSeconds(secs)
        // Maintain strictly real steps from session; NEVER generate artificial cadence
        const realSteps = Number(session.sessionSteps) || Number(session.steps) || 0
        setLiveSteps(realSteps)
      } else {
        setElapsedSeconds(0)
        setLiveSteps(0)
      }
    }

    updateTick()

    if (session?.status === 'active') {
      timerRef.current = setInterval(updateTick, 1000)
    }

    const handleVisibility = () => {
      updateTick()
    }
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [session])

  // Live step polling effect: queries genuine HealthKit samples while session is active
  useEffect(() => {
    if (!session || session.status !== 'active') return

    let active = true

    const pollLiveSteps = async () => {
      try {
        const res = await queryLiveSessionSteps(session)
        if (!active) return

        if (res.ok && typeof res.steps === 'number') {
          setLiveSteps(res.steps)
          setStepQueryStatus(res.syncStatus || 'synced')
          // Persist verified steps to active session object if changed
          if (res.steps !== session.sessionSteps) {
            const updated = { ...session, sessionSteps: res.steps, steps: res.steps }
            setSession(updated)
            saveActiveWalkingSession(updated)
          }
        } else {
          setStepQueryStatus(res.syncStatus || 'waiting_sensor')
        }
      } catch (e) {
        if (active) setStepQueryStatus('sync_error')
      }
    }

    pollLiveSteps()
    const pollInterval = setInterval(pollLiveSteps, 3500)

    return () => {
      active = false
      clearInterval(pollInterval)
    }
  }, [session?.status, session?.id])

  // Start Walking Session
  const handleStart = async () => {
    const newSession = startWalkingSession({
      notes: 'Terrace walking laps'
    })
    setSession(newSession)
    setElapsedSeconds(0)
    setLiveSteps(0)
    setSaveError(null)
    setCompletedSummary(null)
  }

  // Pause Walking Session
  const handlePause = () => {
    if (!session) return
    const paused = pauseWalkingSession(session)
    setSession(paused)
  }

  // Resume Walking Session
  const handleResume = () => {
    if (!session) return
    const resumed = resumeWalkingSession(session)
    setSession(resumed)
  }

  // Stop & Save Walking Session
  // Idempotent and guarantees active session values are preserved upon completion
  const handleStopAndSave = async () => {
    if (!session) return
    setIsFinishing(true)
    setSaveError(null)

    try {
      const currentSessionSnapshot = {
        ...session,
        sessionSteps: Number(liveSteps) || Number(session.sessionSteps) || 0,
        steps: Number(liveSteps) || Number(session.sessionSteps) || 0
      }

      const finalized = await stopAndFinalizeWalkingSession(
        currentSessionSnapshot,
        { height: userHeight },
        userWeight
      )

      if (finalized) {
        // Synchronize with local store cardio logs
        logCardio({
          id: finalized.id,
          d: finalized.date,
          date: finalized.date,
          activity: 'Walking',
          activity_type: 'Walking',
          durationHours: Math.floor(finalized.durationMinutes / 60),
          durationMinutes: Math.round(finalized.durationMinutes % 60),
          totalDurationMinutes: finalized.durationMinutes,
          duration_min: finalized.durationMinutes,
          distanceKm: finalized.distanceKm,
          distance_km: finalized.distanceKm,
          steps: finalized.sessionSteps,
          calories_burned: finalized.caloriesBurned,
          notes: finalized.notes,
          startTime: finalized.startTime,
          endTime: finalized.endTime,
          distanceMethod: finalized.distanceMethod,
          calorieMethod: finalized.calorieMethod,
          source: finalized.source,
          syncStatus: finalized.syncStatus
        })

        setCompletedSummary(finalized)
        setSession(null)
        clearActiveWalkingSession()

        toast(t('Cardio Walking session saved!'))
        if (onSaved) onSaved(finalized)
      }
    } catch (err) {
      setSaveError(err.message || 'Failed to persist walking session')
      toast(t('Failed to save walking session: {0}', err.message))
    } finally {
      setIsFinishing(false)
    }
  }

  // Discard Session
  const handleDiscard = () => {
    if (window.confirm(t('Are you sure you want to discard this walking session?'))) {
      clearActiveWalkingSession()
      setSession(null)
      setElapsedSeconds(0)
      setLiveSteps(0)
      if (onClose) onClose()
    }
  }

  // Formatting helpers
  const formatTimer = (totalSecs) => {
    const hrs = Math.floor(totalSecs / 3600)
    const mins = Math.floor((totalSecs % 3600) / 60)
    const secs = totalSecs % 60
    if (hrs > 0) {
      return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
    }
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }

  const currentDurationMin = Math.max(1, Math.round(elapsedSeconds / 60))
  const displayDistanceKm = calculateWalkingDistance(liveSteps, userHeight)
  const displayCalories = calculateWalkingCalories(currentDurationMin, userWeight)

  const formatPace = (km, sec) => {
    if (!km || km <= 0 || !sec || sec <= 0) return '—'
    const totalMin = sec / 60
    const pace = totalMin / km
    if (!isFinite(pace) || pace > 60) return '—'
    const pMins = Math.floor(pace)
    const pSecs = Math.round((pace - pMins) * 60)
    return `${pMins}'${pSecs.toString().padStart(2, '0')}" /km`
  }

  return (
    <div
      className="cardio-walking-tracker"
      style={{
        maxWidth: 480,
        margin: '0 auto',
        padding: '16px 14px',
        color: 'var(--label, #FFFFFF)',
        textAlign: 'center'
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              background: 'var(--surface-3, #27272A)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--label, #FFFFFF)'
            }}
          >
            <Icon name="figureRun" size={18} />
          </div>
          <div style={{ textAlign: 'left' }}>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
              {t('Cardio Walking')}
            </h3>
            <div style={{ fontSize: 11, color: 'var(--label-2, #A1A1AA)' }}>
              {t('Auto Step & Terrace Tracking')}
            </div>
          </div>
        </div>

        {onClose && (
          <button
            type="button"
            className="iconbtn"
            onClick={onClose}
            aria-label="Close"
            style={{ background: 'var(--surface-2)', border: 'none', color: 'var(--label-2)', cursor: 'pointer' }}
          >
            <Icon name="xmark" />
          </button>
        )}
      </div>

      {/* COMPLETED SUMMARY VIEW */}
      {completedSummary ? (
        <div style={{ background: 'var(--surface-2, #18181B)', borderRadius: 16, padding: '24px 18px', textAlign: 'center', border: '1px solid var(--borders)' }}>
          <div style={{ width: 48, height: 48, borderRadius: '50%', background: 'rgba(46, 196, 182, 0.15)', color: 'var(--mint, #2EC4B6)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
            <Icon name="check" size={24} />
          </div>
          <h2 style={{ fontSize: 20, fontWeight: 800, margin: '0 0 4px', color: 'var(--label)' }}>
            {t('Walking Session Completed!')}
          </h2>
          <div style={{ fontSize: 12, color: 'var(--label-2)', marginBottom: 20 }}>
            {t('Session steps saved separately from daily Apple Health steps')}
          </div>

          {/* Metric Highlights */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, marginBottom: 20 }}>
            <div style={{ background: 'var(--surface-3, #27272A)', borderRadius: 12, padding: '12px' }}>
              <div style={{ fontSize: 11, color: 'var(--label-2)' }}>{t('Session Steps')}</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--label)', marginTop: 2 }}>
                {completedSummary.sessionSteps.toLocaleString()}
              </div>
              <div style={{ fontSize: 10, color: 'var(--label-2)', marginTop: 2 }}>
                {completedSummary.sessionSteps > 0
                  ? t('Attributable to window')
                  : completedSummary.syncStatus === 'waiting_sync'
                    ? t('Waiting for Apple Health synchronization')
                    : sensorCaps.isDesktop
                      ? t('0 steps (Desktop PC)')
                      : t('0 steps recorded (phone stationary)')}
              </div>
            </div>
            <div style={{ background: 'var(--surface-3, #27272A)', borderRadius: 12, padding: '12px' }}>
              <div style={{ fontSize: 11, color: 'var(--label-2)' }}>{t('Duration')}</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--label)', marginTop: 2 }}>
                {completedSummary.durationMinutes} min
              </div>
              <div style={{ fontSize: 10, color: 'var(--label-2)', marginTop: 2 }}>{t('Active walking time')}</div>
            </div>
            <div style={{ background: 'var(--surface-3, #27272A)', borderRadius: 12, padding: '12px' }}>
              <div style={{ fontSize: 11, color: 'var(--label-2)' }}>{t('Distance')}</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--label)', marginTop: 2 }}>
                {completedSummary.distanceKm.toFixed(2)} km
              </div>
              <div style={{ fontSize: 10, color: 'var(--label-2)', marginTop: 2 }}>
                {completedSummary.distanceMethod === 'apple_health' ? t('Measured (Apple Health)') : t('Estimated (stride formula)')}
              </div>
            </div>
            <div style={{ background: 'var(--surface-3, #27272A)', borderRadius: 12, padding: '12px' }}>
              <div style={{ fontSize: 11, color: 'var(--label-2)' }}>{t('Calories Burned')}</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--label)', marginTop: 2 }}>
                {completedSummary.caloriesBurned} kcal
              </div>
              <div style={{ fontSize: 10, color: 'var(--label-2)', marginTop: 2 }}>
                {completedSummary.calorieMethod === 'apple_health' ? t('Measured (Apple Health)') : t('Estimated (3.5 MET)')}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              width: '100%',
              padding: '12px',
              borderRadius: 12,
              background: 'var(--label, #FFFFFF)',
              color: 'var(--bg, #09090B)',
              fontWeight: 800,
              fontSize: 14,
              border: 'none',
              cursor: 'pointer'
            }}
          >
            {t('Done')}
          </button>
        </div>
      ) : !session ? (
        /* IDLE / READY TO START VIEW */
        <div style={{ background: 'var(--surface-2, #18181B)', borderRadius: 16, padding: '32px 20px', border: '1px solid var(--borders)' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--surface-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px', color: 'var(--label)' }}>
            <Icon name="figureRun" size={32} />
          </div>

          <h2 style={{ fontSize: 22, fontWeight: 800, margin: '0 0 6px', color: 'var(--label)' }}>
            {t('Ready to Walk')}
          </h2>
          <div style={{ fontSize: 13, color: 'var(--label-2)', maxWidth: 320, margin: '0 auto 24px', lineHeight: 1.45 }}>
            {t('Ideal for terrace walking laps (20–30 ft per lap). Step count, distance and calories are automatically calculated from Apple Health.')}
          </div>

          {/* User Parameters Display */}
          <div style={{ display: 'flex', justifyContent: 'center', gap: 16, marginBottom: 28, fontSize: 12, color: 'var(--label-2)' }}>
            <div>
              <span style={{ color: 'var(--label)', fontWeight: 700 }}>{userWeight} kg</span> {t('body weight')}
            </div>
            <div>•</div>
            <div>
              <span style={{ color: 'var(--label)', fontWeight: 700 }}>{userHeight} cm</span> {t('height (stride)')}
            </div>
          </div>

          <button
            type="button"
            onClick={handleStart}
            style={{
              width: '100%',
              padding: '14px',
              borderRadius: 9999,
              background: 'var(--label, #FFFFFF)',
              color: 'var(--bg, #09090B)',
              fontWeight: 800,
              fontSize: 16,
              border: 'none',
              cursor: 'pointer',
              boxShadow: '0 4px 18px rgba(255,255,255,0.18)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8
            }}
          >
            <Icon name="play" size={16} />
            <span>{t('Start Walking')}</span>
          </button>
        </div>
      ) : (
        /* ACTIVE / PAUSED SESSION VIEW */
        <div style={{ background: 'var(--surface-2, #18181B)', borderRadius: 16, padding: '24px 18px', border: '1px solid var(--borders)' }}>
          {/* Status Badge */}
          <div style={{ marginBottom: 12 }}>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                textTransform: 'uppercase',
                padding: '3px 10px',
                borderRadius: 9999,
                background: session.status === 'paused' ? 'rgba(234, 179, 8, 0.12)' : 'rgba(46, 196, 182, 0.12)',
                color: session.status === 'paused' ? '#EAB308' : 'var(--mint, #2EC4B6)',
                border: session.status === 'paused' ? '1px solid rgba(234, 179, 8, 0.28)' : '1px solid rgba(46, 196, 182, 0.28)',
                letterSpacing: '0.04em'
              }}
            >
              {session.status === 'paused' ? t('Session Paused') : t('Walking Active')}
            </span>
          </div>

          {/* Primary Timer */}
          <div
            style={{
              fontSize: 48,
              fontWeight: 800,
              fontFamily: 'monospace',
              letterSpacing: '-0.02em',
              lineHeight: 1,
              color: 'var(--label, #FFFFFF)',
              marginBottom: 4
            }}
          >
            {formatTimer(elapsedSeconds)}
          </div>
          <div style={{ fontSize: 12, color: 'var(--label-2)', marginBottom: 20 }}>
            {t('Elapsed Active Duration')}
          </div>

          {/* Live Session Metrics Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, 1fr)',
              gap: 10,
              background: 'var(--surface-3, #27272A)',
              borderRadius: 14,
              padding: '14px',
              marginBottom: 20
            }}
          >
            <div>
              <div style={{ fontSize: 11, color: 'var(--label-2)' }}>{t('Session Steps')}</div>
              <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--label)', marginTop: 2 }}>
                {liveSteps.toLocaleString()}
              </div>
              <div style={{ fontSize: 10, color: 'var(--label-2)' }}>
                {liveSteps > 0
                  ? t('Genuine Apple Health steps')
                  : sensorCaps.isDesktop
                    ? t('Apple Health unavailable on desktop PC')
                    : sensorCaps.platform === 'ios_web'
                      ? t('Requires IRONX iOS app with Apple Health')
                      : t('Waiting for Apple Health data')}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, color: 'var(--label-2)' }}>{t('Estimated Distance')}</div>
              <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--label)', marginTop: 2 }}>
                {displayDistanceKm.toFixed(2)} km
              </div>
              <div style={{ fontSize: 10, color: 'var(--label-2)' }}>{t('Height stride formula')}</div>
            </div>

            <div>
              <div style={{ fontSize: 11, color: 'var(--label-2)' }}>{t('Average Pace')}</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--label)', marginTop: 2 }}>
                {formatPace(displayDistanceKm, elapsedSeconds)}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, color: 'var(--label-2)' }}>{t('Estimated Calories')}</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--label)', marginTop: 2 }}>
                {displayCalories} kcal
              </div>
              <div style={{ fontSize: 10, color: 'var(--label-2)' }}>3.5 MET ({userWeight} kg)</div>
            </div>
          </div>

          {/* Save Error Alert with local session preservation */}
          {saveError && (
            <div
              style={{
                background: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                borderRadius: 12,
                padding: '10px 14px',
                marginBottom: 14,
                fontSize: 12,
                color: '#EF4444',
                textAlign: 'left'
              }}
            >
              <div style={{ fontWeight: 700, marginBottom: 2 }}>{t('Save Error: {0}', saveError)}</div>
              <div style={{ fontSize: 11, color: 'var(--label-2)' }}>
                {t('Your session data has been preserved locally. You can retry Stop & Save.')}
              </div>
            </div>
          )}

          {/* Controls: Pause / Resume + Stop & Save */}
          <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
            {session.status === 'active' ? (
              <button
                type="button"
                onClick={handlePause}
                style={{
                  flex: 1,
                  padding: '14px',
                  borderRadius: 12,
                  background: 'var(--surface-3, #27272A)',
                  border: '1px solid var(--borders)',
                  color: '#EAB308',
                  fontWeight: 700,
                  fontSize: 14,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6
                }}
              >
                <Icon name="pause" size={15} />
                <span>{t('Pause')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleResume}
                style={{
                  flex: 1,
                  padding: '14px',
                  borderRadius: 12,
                  background: 'var(--surface-3, #27272A)',
                  border: '1px solid var(--borders)',
                  color: 'var(--mint, #2EC4B6)',
                  fontWeight: 700,
                  fontSize: 14,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6
                }}
              >
                <Icon name="play" size={15} />
                <span>{t('Resume')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleStopAndSave}
              disabled={isFinishing}
              style={{
                flex: 1.4,
                padding: '14px',
                borderRadius: 12,
                background: 'var(--label, #FFFFFF)',
                border: 'none',
                color: 'var(--bg, #09090B)',
                fontWeight: 800,
                fontSize: 14,
                cursor: isFinishing ? 'not-allowed' : 'pointer',
                boxShadow: 'var(--card-shadow)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6
              }}
            >
              <Icon name="check" size={16} />
              <span>{isFinishing ? t('Syncing & Saving...') : t('Stop & Save')}</span>
            </button>
          </div>

          {/* Discard link */}
          <button
            type="button"
            onClick={handleDiscard}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--label-2, #A1A1AA)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              padding: '6px',
              textDecoration: 'underline'
            }}
          >
            {t('Discard Session')}
          </button>
        </div>
      )}
    </div>
  )
}
