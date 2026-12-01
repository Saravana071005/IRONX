import { useState, useEffect, useRef, useMemo } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'
import { todayISO, uid } from '../lib/format.js'
import { api } from '../lib/api.js'
import { CardioRouteSvg } from './CardioRouteModal.jsx'
import {
  assessGpsPoint,
  calculateExactRouteDistanceKm,
  calculateTotalElapsedSeconds,
  calculateActiveElapsedSeconds,
  splitCoordinatesIntoSegments,
  formatPace,
  calculateMETCalories
} from '../lib/cardioEngine.js'

export const ACTIVE_CARDIO_STORAGE_KEY = 'ironx_active_cardio_session'

const ACTIVITIES = [
  { id: 'Walking', label: 'Walking', icon: 'figureWalk' },
  { id: 'Jogging', label: 'Jogging', icon: 'figureRun' },
  { id: 'Running', label: 'Running', icon: 'figureRun' },
  { id: 'Cycling', label: 'Cycling', icon: 'bicycle' }
]

function formatDurationClock(sec) {
  const safe = Math.max(0, Math.floor(Number(sec) || 0))
  const hrs = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  if (hrs > 0) return `${hrs}:${mins.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
  return `${mins.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
}

export default function CardioTracker({ onClose, onSaved }) {
  const S = useStore(s => s.S)
  const logCardio = useStore(s => s.logCardio)
  const { toast } = useUI()

  // Session state: 'idle' | 'active' | 'paused' | 'stopped' | 'completed' | 'cancelled'
  const [activity, setActivity] = useState('Walking')
  const [status, setStatus] = useState('idle')
  const [activeSec, setActiveSec] = useState(0)
  const [totalElapsedSec, setTotalElapsedSec] = useState(0)
  const [coordinates, setCoordinates] = useState([])
  const [pauses, setPauses] = useState([])
  const [distanceKm, setDistanceKm] = useState(0)
  const [currentSpeedKmh, setCurrentSpeedKmh] = useState(null)
  const [gpsAccuracy, setGpsAccuracy] = useState(null)
  const [gpsError, setGpsError] = useState(null)
  const [gpsWarning, setGpsWarning] = useState(null)
  const [recoveredSession, setRecoveredSession] = useState(false)
  const [saving, setSaving] = useState(false)
  const [sessionNotes, setSessionNotes] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' && navigator.onLine === false
  )

  // Stable refs so watchPosition NEVER tears down and re-registers on each GPS coordinate
  const sessionIdRef = useRef('cardio_' + uid())
  const watchIdRef = useRef(null)
  const timerIntervalRef = useRef(null)
  const startTimeMsRef = useRef(null)
  const endTimeMsRef = useRef(null)
  const pausesRef = useRef([])
  const coordinatesRef = useRef([])
  const statusRef = useRef('idle')
  const activityRef = useRef('Walking')
  const pendingSegmentBreakRef = useRef(false)
  const isSavingRef = useRef(false)

  useEffect(() => { statusRef.current = status }, [status])
  useEffect(() => { activityRef.current = activity }, [activity])

  // User weight for MET energy estimation
  const userWeight = useMemo(() => {
    const bwList = S.bodyweight || []
    if (bwList.length > 0) return Number(bwList[bwList.length - 1].w) || 70
    return 70
  }, [S.bodyweight])

  // Track online / offline state for honest offline route & sync messaging
  useEffect(() => {
    const handleOnline = () => setIsOffline(false)
    const handleOffline = () => setIsOffline(true)
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline)
      window.addEventListener('offline', handleOffline)
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline)
        window.removeEventListener('offline', handleOffline)
      }
    }
  }, [])

  // Persist active/paused/stopped session to localStorage for refresh & route recovery
  const persistSessionSnapshot = (nextStatus, nextStartMs, nextEndMs, nextPauses, nextCoords, nextActivity) => {
    if (nextStatus !== 'active' && nextStatus !== 'paused' && nextStatus !== 'stopped') {
      try { localStorage.removeItem(ACTIVE_CARDIO_STORAGE_KEY) } catch {}
      return
    }
    try {
      localStorage.setItem(ACTIVE_CARDIO_STORAGE_KEY, JSON.stringify({
        id: sessionIdRef.current,
        activity: nextActivity || activityRef.current,
        status: nextStatus,
        startTimeMs: nextStartMs,
        endTimeMs: nextEndMs,
        pauses: nextPauses,
        coordinates: nextCoords
      }))
    } catch {}
  }

  // Restore unfinished session on mount (handles page reload or accidental navigation back)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(ACTIVE_CARDIO_STORAGE_KEY)
      if (!raw) return
      const data = JSON.parse(raw)
      const restoredStatus = data.status === 'running' ? 'active' : data.status
      if (restoredStatus === 'active' || restoredStatus === 'paused' || restoredStatus === 'stopped') {
        if (data.id) sessionIdRef.current = data.id
        const restActivity = data.activity || 'Walking'
        const restStart = data.startTimeMs || null
        const restEnd = data.endTimeMs || null
        const restPauses = Array.isArray(data.pauses) ? data.pauses : []
        const restCoords = Array.isArray(data.coordinates) ? data.coordinates : []

        startTimeMsRef.current = restStart
        endTimeMsRef.current = restEnd
        pausesRef.current = restPauses
        coordinatesRef.current = restCoords

        setActivity(restActivity)
        setPauses(restPauses)
        setCoordinates(restCoords)
        setDistanceKm(calculateExactRouteDistanceKm(restCoords))
        setActiveSec(calculateActiveElapsedSeconds(restStart, restPauses, restoredStatus, restEnd))
        setTotalElapsedSec(calculateTotalElapsedSeconds(restStart, restEnd))
        setRecoveredSession(true)

        // If the browser reloaded mid-session, break the GPS route on the next fix so no line bridges downtime
        if (restoredStatus === 'active') {
          pendingSegmentBreakRef.current = true
        }
        setStatus(restoredStatus)
      }
    } catch {}
  }, [])

  // Timestamp-driven timer loop when status === 'active' (and recompute immediately on visibilitychange)
  useEffect(() => {
    const syncTimers = () => {
      if (!startTimeMsRef.current) return
      const now = Date.now()
      setActiveSec(calculateActiveElapsedSeconds(startTimeMsRef.current, pausesRef.current, statusRef.current, endTimeMsRef.current, now))
      setTotalElapsedSec(calculateTotalElapsedSeconds(startTimeMsRef.current, endTimeMsRef.current, now))
    }

    if (status === 'active') {
      syncTimers()
      timerIntervalRef.current = setInterval(syncTimers, 1000)
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', syncTimers)
      }
    } else {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current)
        timerIntervalRef.current = null
      }
      syncTimers()
    }

    return () => {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current)
        timerIntervalRef.current = null
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', syncTimers)
      }
    }
  }, [status])

  // Browser navigator.geolocation.watchPosition lifecycle — ONLY active when status === 'active'
  useEffect(() => {
    const clearActiveWatch = () => {
      if (watchIdRef.current != null && typeof navigator !== 'undefined' && navigator.geolocation) {
        try { navigator.geolocation.clearWatch(watchIdRef.current) } catch {}
        watchIdRef.current = null
      }
    }

    if (status !== 'active') {
      clearActiveWatch()
      return
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError(t('Geolocation is not supported in this browser or device.'))
      return
    }

    setGpsError(null)
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        if (statusRef.current !== 'active') return

        const { latitude, longitude, accuracy, speed, altitude } = pos.coords || {}
        const timestamp = Number(pos.timestamp) || Date.now()
        if (accuracy != null && Number.isFinite(Number(accuracy))) {
          setGpsAccuracy(Math.round(Number(accuracy)))
        }

        const prevList = coordinatesRef.current
        const prevPoint = prevList.length > 0 ? prevList[prevList.length - 1] : null
        const candidatePoint = {
          lat: Number(latitude),
          lng: Number(longitude),
          accuracy: accuracy != null ? Number(accuracy) : null,
          altitude: altitude != null ? Number(altitude) : null,
          speed: speed != null ? Number(speed) : null,
          timestamp
        }

        const assessment = assessGpsPoint(candidatePoint, prevPoint, {
          maxAccuracyMeters: 30,
          activity: activityRef.current,
          minStepMeters: 1,
          maxGapSeconds: 30
        })

        if (!assessment.accepted) {
          if (assessment.reason === 'low_accuracy') {
            setGpsWarning(t('Weak GPS signal (±{0}m > 30m) — waiting for accurate lock', Math.round(candidatePoint.accuracy || 0)))
          } else if (assessment.reason === 'impossible_speed_jump' || assessment.reason === 'speed_spike') {
            setGpsWarning(t('Ignored anomalous GPS jump ({0} km/h)', Math.round(assessment.speedKmh || 0)))
          }
          return
        }

        setGpsError(null)
        setGpsWarning(null)

        const hasSegmentBreak = Boolean(pendingSegmentBreakRef.current || assessment.segmentBreak)
        if (pendingSegmentBreakRef.current) {
          pendingSegmentBreakRef.current = false
        }

        const acceptedPoint = hasSegmentBreak
          ? { ...candidatePoint, breakBefore: true }
          : candidatePoint

        const updatedCoords = [...prevList, acceptedPoint]
        coordinatesRef.current = updatedCoords

        // Continuous floating-point Haversine accumulation across contiguous active segments ONLY
        const nextDistKm = calculateExactRouteDistanceKm(updatedCoords)
        setCoordinates(updatedCoords)
        setDistanceKm(nextDistKm)

        // Update current speed only when valid and not after a break
        if (speed != null && speed >= 0 && !Number.isNaN(Number(speed))) {
          setCurrentSpeedKmh(Math.round(Number(speed) * 3.6 * 10) / 10)
        } else if (!hasSegmentBreak && prevPoint && timestamp > prevPoint.timestamp && assessment.speedKmh != null) {
          setCurrentSpeedKmh(Math.round(assessment.speedKmh * 10) / 10)
        } else {
          setCurrentSpeedKmh(null)
        }

        persistSessionSnapshot(
          statusRef.current,
          startTimeMsRef.current,
          endTimeMsRef.current,
          pausesRef.current,
          updatedCoords,
          activityRef.current
        )
      },
      (err) => {
        if (!err) return
        if (err.code === 1) {
          setGpsError(t('Location permission denied. Enable Location access for Safari/Browser in device Settings, then resume.'))
        } else if (err.code === 2) {
          setGpsError(t('GPS position unavailable. Move outdoors with a clear sky view.'))
        } else if (err.code === 3) {
          setGpsError(t('GPS signal timed out. Waiting for satellite lock...'))
        } else {
          setGpsError(err.message || t('Unable to acquire GPS fix.'))
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 15000
      }
    )

    return clearActiveWatch
  }, [status])

  // Handlers
  const handleStart = () => {
    const now = Date.now()
    sessionIdRef.current = 'cardio_' + uid()
    startTimeMsRef.current = now
    endTimeMsRef.current = null
    pausesRef.current = []
    coordinatesRef.current = []
    pendingSegmentBreakRef.current = false

    setPauses([])
    setCoordinates([])
    setDistanceKm(0)
    setActiveSec(0)
    setTotalElapsedSec(0)
    setCurrentSpeedKmh(null)
    setGpsError(null)
    setGpsWarning(null)
    setRecoveredSession(false)
    setConfirmCancel(false)
    setStatus('active')
    persistSessionSnapshot('active', now, null, [], [], activity)
  }

  const handlePause = () => {
    if (status !== 'active') return
    const now = Date.now()
    const nextPauses = [...pausesRef.current, { start: now, end: null }]
    pausesRef.current = nextPauses
    setPauses(nextPauses)
    setCurrentSpeedKmh(null)
    setStatus('paused')
    persistSessionSnapshot('paused', startTimeMsRef.current, null, nextPauses, coordinatesRef.current, activity)
  }

  const handleResume = () => {
    if (status !== 'paused') return
    const now = Date.now()
    const nextPauses = pausesRef.current.map((p, idx) =>
      idx === pausesRef.current.length - 1 && p.end == null ? { ...p, end: now } : p
    )
    pausesRef.current = nextPauses
    // Mark that the next accepted GPS fix must NOT draw a straight line or add distance from the pre-pause fix
    pendingSegmentBreakRef.current = true
    setPauses(nextPauses)
    setStatus('active')
    persistSessionSnapshot('active', startTimeMsRef.current, null, nextPauses, coordinatesRef.current, activity)
  }

  const handleStop = () => {
    if (status !== 'active' && status !== 'paused') return
    const now = Date.now()
    endTimeMsRef.current = now

    // Close any open pause window
    const nextPauses = pausesRef.current.map(p => (p.end == null ? { ...p, end: now } : p))
    pausesRef.current = nextPauses
    setPauses(nextPauses)
    setCurrentSpeedKmh(null)

    const finalActive = calculateActiveElapsedSeconds(startTimeMsRef.current, nextPauses, 'stopped', now, now)
    const finalTotal = calculateTotalElapsedSeconds(startTimeMsRef.current, now, now)
    setActiveSec(finalActive)
    setTotalElapsedSec(finalTotal)
    setStatus('stopped')
    persistSessionSnapshot('stopped', startTimeMsRef.current, now, nextPauses, coordinatesRef.current, activity)
  }

  const handleSave = async () => {
    if (isSavingRef.current || status === 'completed') return
    isSavingRef.current = true
    setSaving(true)

    const nowMs = endTimeMsRef.current || Date.now()
    const finalActiveSec = Math.max(1, Math.round(calculateActiveElapsedSeconds(startTimeMsRef.current, pausesRef.current, 'stopped', nowMs, nowMs)))
    const finalTotalSec = Math.max(finalActiveSec, Math.round(calculateTotalElapsedSeconds(startTimeMsRef.current, nowMs, nowMs)))
    const finalDurationMin = Math.max(1, Math.round(finalActiveSec / 60))
    const exactDistKm = calculateExactRouteDistanceKm(coordinatesRef.current)
    const roundedDistKm = Math.round(exactDistKm * 100) / 100
    const avgSpeedKmh = finalActiveSec > 0 && exactDistKm > 0
      ? Math.round((exactDistKm / (finalActiveSec / 3600)) * 10) / 10
      : 0
    const estKcal = calculateMETCalories(activity, finalActiveSec / 3600, userWeight)
    const startIso = startTimeMsRef.current ? new Date(startTimeMsRef.current).toISOString() : new Date().toISOString()
    const endIso = new Date(nowMs).toISOString()
    const sessionDate = todayISO()

    const payload = {
      id: sessionIdRef.current,
      date: sessionDate,
      activity_type: activity,
      duration_min: finalDurationMin,
      active_duration_sec: finalActiveSec,
      total_elapsed_sec: finalTotalSec,
      distance_km: roundedDistKm,
      avg_speed_kmh: avgSpeedKmh,
      calories_burned: estKcal,
      start_time: startIso,
      end_time: endIso,
      pauses: pausesRef.current,
      coordinates: coordinatesRef.current,
      distance_method: 'gps_haversine',
      calorie_method: 'met_estimate',
      source: 'gps',
      status: 'completed',
      notes: sessionNotes.trim() || `GPS ${activity}: ${roundedDistKm} km (${splitCoordinatesIntoSegments(coordinatesRef.current).length} segment(s))`
    }

    try {
      let synced = false
      if (!isOffline) {
        const res = await api('/api/nutrition/cardio/save', {
          method: 'POST',
          body: JSON.stringify(payload)
        })
        if (res?.ok) synced = true
      }

      logCardio({
        ...payload,
        syncStatus: synced ? 'synced' : 'pending_sync',
        createdAt: endIso
      })

      try { localStorage.removeItem(ACTIVE_CARDIO_STORAGE_KEY) } catch {}
      setStatus('completed')
      toast(
        synced
          ? t('Saved {0} ({1} km) via GPS', activity, roundedDistKm)
          : t('Saved offline locally ({0} km) — will sync later', roundedDistKm)
      )
      if (onSaved) onSaved(payload)
      if (onClose) onClose()
    } catch {
      logCardio({
        ...payload,
        syncStatus: 'pending_sync',
        createdAt: endIso
      })
      try { localStorage.removeItem(ACTIVE_CARDIO_STORAGE_KEY) } catch {}
      setStatus('completed')
      toast(t('Saved locally — backend sync failed'))
      if (onSaved) onSaved(payload)
      if (onClose) onClose()
    } finally {
      isSavingRef.current = false
      setSaving(false)
    }
  }

  const handleCancel = () => {
    if ((activeSec > 5 || coordinates.length > 0) && !confirmCancel) {
      setConfirmCancel(true)
      return
    }
    try { localStorage.removeItem(ACTIVE_CARDIO_STORAGE_KEY) } catch {}
    startTimeMsRef.current = null
    endTimeMsRef.current = null
    pausesRef.current = []
    coordinatesRef.current = []
    setStatus('cancelled')
    toast(t('Cardio session cancelled'))
    if (onClose) onClose()
  }

  const avgSpeedDisplay = activeSec > 0 && distanceKm > 0
    ? Math.round((distanceKm / (activeSec / 3600)) * 10) / 10
    : 0
  const paceDisplay = formatPace(distanceKm, activeSec)
  const caloriesDisplay = calculateMETCalories(activity, activeSec / 3600, userWeight)
  const segments = useMemo(() => splitCoordinatesIntoSegments(coordinates), [coordinates])

  return (
    <div style={{ padding: '4px 4px 16px', maxWidth: 460, margin: '0 auto', color: 'var(--label, #F5F5F5)' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#FFFFFF' }}>
            {t('Outdoor GPS Cardio')}
          </h3>
          <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
            {status === 'idle' && t('Browser GPS · Ready to start')}
            {status === 'active' && t('Live GPS tracking active')}
            {status === 'paused' && t('Tracking paused · GPS watcher stopped')}
            {status === 'stopped' && t('Session stopped · Review & Save')}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            className="iconbtn"
            onClick={onClose}
            aria-label={t('Close')}
            style={{ background: '#242429', border: '1px solid #303036', color: '#F5F5F5' }}
          >
            <Icon name="xmark" size={16} />
          </button>
        )}
      </div>

      {/* Recovery Notice */}
      {recoveredSession && status !== 'idle' && (
        <div style={{ background: '#242429', border: '1px solid #3F3F46', borderRadius: 10, padding: '8px 12px', fontSize: 11, color: '#E4E4E7', marginBottom: 10 }}>
          {t('Recovered in-progress session ({0} points kept safely).', coordinates.length)}
        </div>
      )}

      {/* Offline Fallback Notice */}
      {isOffline && (
        <div style={{ background: '#242429', border: '1px solid #52525B', borderRadius: 10, padding: '8px 12px', fontSize: 11, color: '#F5F5F5', marginBottom: 10 }}>
          {t('Offline mode: GPS route still works outdoors using the offline vector canvas and saves locally.')}
        </div>
      )}

      {/* iPhone Safari Foreground Warning before Start */}
      {status === 'idle' && (
        <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px', fontSize: 11, color: '#D4D4D8', marginBottom: 12, lineHeight: 1.45 }}>
          <strong style={{ color: '#FFFFFF' }}>{t('iPhone Safari PWA Tip:')}</strong>{' '}
          {t('Keep IRONX open in the foreground during your outdoor workout. Locking your screen or switching apps pauses iOS browser GPS updates.')}
        </div>
      )}

      {/* Activity Type Selector (locked while active/paused/stopped) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginBottom: 14 }}>
        {ACTIVITIES.map(act => {
          const isSelected = activity === act.id
          const disabled = status !== 'idle'
          return (
            <button
              key={act.id}
              type="button"
              disabled={disabled}
              onClick={() => setActivity(act.id)}
              style={{
                padding: '9px 6px',
                borderRadius: 10,
                background: isSelected ? '#F5F5F5' : '#18181C',
                color: isSelected ? '#09090B' : '#A1A1AA',
                border: `1px solid ${isSelected ? '#FFFFFF' : '#303036'}`,
                fontSize: 11,
                fontWeight: isSelected ? 800 : 600,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 4,
                opacity: disabled && !isSelected ? 0.45 : 1,
                cursor: disabled ? 'not-allowed' : 'pointer'
              }}
            >
              <Icon name={act.icon} size={15} />
              <span>{t(act.label)}</span>
            </button>
          )
        })}
      </div>

      {/* Primary Hero Distance & Duration Readout */}
      <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 14, padding: '14px 16px', marginBottom: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div>
            <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase' }}>{t('Distance (GPS)')}</div>
            <div style={{ fontSize: 30, fontWeight: 900, color: '#FFFFFF', lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>
              {distanceKm.toFixed(2)} <span style={{ fontSize: 13, fontWeight: 700, color: '#A1A1AA' }}>km</span>
            </div>
          </div>

          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase' }}>{t('Active Time')}</div>
            <div style={{ fontSize: 28, fontWeight: 800, color: '#FFFFFF', lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>
              {formatDurationClock(activeSec)}
            </div>
            {totalElapsedSec > activeSec + 1 && (
              <div style={{ fontSize: 10, color: '#9CA3AF', marginTop: 2 }}>
                {t('Elapsed:')} {formatDurationClock(totalElapsedSec)}
              </div>
            )}
          </div>
        </div>

        {/* GPS Signal Status Bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, paddingTop: 8, borderTop: '1px solid #27272A' }}>
          <span style={{ color: '#A1A1AA' }}>
            {status === 'active'
              ? (gpsAccuracy != null ? `${t('GPS Accuracy')}: ±${gpsAccuracy}m` : t('Waiting for GPS fix...'))
              : status === 'paused'
                ? t('Paused — GPS stopped')
                : status === 'stopped'
                  ? `${segments.length} ${t('route segment(s) recorded')}`
                  : t('GPS starts when you press Start')}
          </span>
          <span style={{ color: gpsAccuracy != null && gpsAccuracy <= 20 ? '#E4E4E7' : '#A1A1AA', fontWeight: 700 }}>
            {gpsAccuracy != null ? (gpsAccuracy <= 20 ? t('Strong Lock') : gpsAccuracy <= 30 ? t('Fair Lock') : t('Weak Signal')) : '—'}
          </span>
        </div>
      </div>

      {/* GPS Errors / Warnings */}
      {gpsError && (
        <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.4)', borderRadius: 10, padding: '8px 12px', fontSize: 11, color: '#FCA5A5', marginBottom: 10 }}>
          {gpsError}
        </div>
      )}
      {!gpsError && gpsWarning && (
        <div style={{ background: '#242429', border: '1px solid #52525B', borderRadius: 10, padding: '7px 12px', fontSize: 11, color: '#E4E4E7', marginBottom: 10 }}>
          {gpsWarning}
        </div>
      )}

      {/* Multi-Segment Offline Vector Route Map */}
      <div style={{ marginBottom: 12 }}>
        <CardioRouteSvg coordinates={coordinates} height={155} />
      </div>

      {/* Live Metrics Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 14, textAlign: 'center' }}>
        <div style={{ background: '#18181C', padding: '10px 4px', borderRadius: 10, border: '1px solid #303036' }}>
          <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', fontWeight: 700 }}>{t('Pace')}</div>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#FFFFFF', marginTop: 4 }}>{paceDisplay}</div>
        </div>

        <div style={{ background: '#18181C', padding: '10px 4px', borderRadius: 10, border: '1px solid #303036' }}>
          <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', fontWeight: 700 }}>{t('Speed')}</div>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#FFFFFF', marginTop: 4 }}>
            {currentSpeedKmh != null ? <>{currentSpeedKmh} <span style={{ fontSize: 9 }}>km/h</span></> : '—'}
          </div>
        </div>

        <div style={{ background: '#18181C', padding: '10px 4px', borderRadius: 10, border: '1px solid #303036' }}>
          <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', fontWeight: 700 }}>{t('Avg Speed')}</div>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#FFFFFF', marginTop: 4 }}>
            {avgSpeedDisplay > 0 ? <>{avgSpeedDisplay} <span style={{ fontSize: 9 }}>km/h</span></> : '—'}
          </div>
        </div>

        <div style={{ background: '#18181C', padding: '10px 4px', borderRadius: 10, border: '1px solid #303036' }}>
          <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase', fontWeight: 700 }}>{t('Calories')}</div>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#FFFFFF', marginTop: 4 }}>
            {caloriesDisplay} <span style={{ fontSize: 9 }}>kcal</span>
          </div>
        </div>
      </div>

      {/* Optional Session Note during Stop Review */}
      {status === 'stopped' && (
        <div style={{ marginBottom: 12 }}>
          <input
            type="text"
            value={sessionNotes}
            onChange={(e) => setSessionNotes(e.target.value)}
            placeholder={t('Optional workout note (e.g., Morning park loop)')}
            style={{
              width: '100%',
              background: '#111114',
              border: '1px solid #303036',
              borderRadius: 10,
              padding: '9px 12px',
              color: '#F5F5F5',
              fontSize: 12
            }}
          />
        </div>
      )}

      {/* Cancel Confirmation Prompt */}
      {confirmCancel && (
        <div style={{ background: '#242429', border: '1px solid #EF4444', borderRadius: 10, padding: '10px 12px', marginBottom: 12, fontSize: 12 }}>
          <div style={{ fontWeight: 700, color: '#FFFFFF', marginBottom: 6 }}>
            {t('Discard this cardio session? GPS data will be cleared.')}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="secondary" onClick={() => setConfirmCancel(false)} style={{ flex: 1, fontSize: 12 }}>
              {t('Keep Session')}
            </Button>
            <Button
              variant="secondary"
              onClick={handleCancel}
              style={{ flex: 1, fontSize: 12, background: 'rgba(239,68,68,0.18)', color: '#FCA5A5', borderColor: '#EF4444' }}
            >
              {t('Confirm Cancel')}
            </Button>
          </div>
        </div>
      )}

      {/* Explicit Action Controls: Start / Pause / Resume / Stop / Save / Cancel */}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
        {status === 'idle' && (
          <Button
            variant="acc"
            onClick={handleStart}
            style={{ width: '100%', padding: '12px 18px', fontWeight: 800, fontSize: 15 }}
          >
            ▶ {t('Start')}
          </Button>
        )}

        {status === 'active' && (
          <>
            <Button
              variant="secondary"
              onClick={handlePause}
              style={{ flex: 1, padding: '12px 12px', fontWeight: 700 }}
            >
              ⏸ {t('Pause')}
            </Button>
            <Button
              variant="acc"
              onClick={handleStop}
              style={{ flex: 1.2, padding: '12px 12px', fontWeight: 800 }}
            >
              ■ {t('Stop')}
            </Button>
            <Button
              variant="secondary"
              onClick={handleCancel}
              style={{ padding: '12px 12px', fontWeight: 600, color: '#FCA5A5' }}
            >
              {t('Cancel')}
            </Button>
          </>
        )}

        {status === 'paused' && (
          <>
            <Button
              variant="secondary"
              onClick={handleResume}
              style={{ flex: 1.2, padding: '12px 12px', fontWeight: 800 }}
            >
              ▶ {t('Resume')}
            </Button>
            <Button
              variant="acc"
              onClick={handleStop}
              style={{ flex: 1.2, padding: '12px 12px', fontWeight: 800 }}
            >
              ■ {t('Stop')}
            </Button>
            <Button
              variant="secondary"
              onClick={handleCancel}
              style={{ padding: '12px 12px', fontWeight: 600, color: '#FCA5A5' }}
            >
              {t('Cancel')}
            </Button>
          </>
        )}

        {status === 'stopped' && (
          <>
            <Button
              variant="secondary"
              onClick={handleCancel}
              disabled={saving}
              style={{ flex: 1, padding: '12px 12px', fontWeight: 700, color: '#FCA5A5' }}
            >
              {t('Cancel')}
            </Button>
            <Button
              variant="acc"
              onClick={handleSave}
              disabled={saving}
              style={{ flex: 2, padding: '12px 16px', fontWeight: 800 }}
            >
              {saving ? t('Saving...') : `✓ ${t('Save')}`}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
