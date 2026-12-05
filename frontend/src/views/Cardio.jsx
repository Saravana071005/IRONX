import { useState, useEffect, useMemo, useCallback } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { api } from '../lib/api.js'
import { todayISO } from '../lib/format.js'
import { t } from '../lib/i18n.js'
import Icon from '../components/Icon.jsx'
import { Button } from '../components/ui.jsx'
import {
  gpsCardioTrackerSheet,
  cardioSheet,
  cardioRouteDetailSheet,
  aiCameraWorkoutSheet
} from '../sheets.jsx'
import { AI_EXERCISES, AI_EXERCISE_CATEGORIES } from '../lib/aiExercises.js'
import { POSE_MODEL_INFO } from '../lib/poseEngine.js'
import FatLossCoachSection from '../components/FatLossCoachSection.jsx'
import IronxAiCoachDashboard from '../components/IronxAiCoachDashboard.jsx'

const GPS_ACTIVITIES = [
  { id: 'Walking', label: 'Walking', icon: 'figureRun', hint: 'Pace & lap route' },
  { id: 'Jogging', label: 'Jogging', icon: 'figureRun', hint: 'Steady aerobic pace' },
  { id: 'Running', label: 'Running', icon: 'flame', hint: 'Speed & interval GPS' },
  { id: 'Cycling', label: 'Cycling', icon: 'bike', hint: 'Route & avg speed' }
]

export default function Cardio() {
  const hookS = useStore(s => s.S)
  const hookUser = useStore(s => s.user)
  const S = (typeof window === 'undefined' && useStore.getState().S) ? useStore.getState().S : hookS
  const user = (typeof window === 'undefined' && useStore.getState().user) ? useStore.getState().user : hookUser
  const deleteAiWorkout = useStore(s => s.deleteAiWorkout)
  const { toast } = useUI()

  const [sectionFilter, setSectionFilter] = useState('all') // 'all' | 'gps' | 'ai'
  const [aiCategory, setAiCategory] = useState('All')
  const [gpsHistory, setGpsHistory] = useState([])
  const [aiHistory, setAiHistory] = useState([])

  const loadHistories = useCallback(async () => {
    if (!user) return
    const [gpsRes, aiRes] = await Promise.allSettled([
      api('/api/nutrition/cardio/history?limit=12'),
      api('/api/ai-workouts/history?limit=20')
    ])
    if (gpsRes.status === 'fulfilled' && gpsRes.value?.ok) {
      setGpsHistory(gpsRes.value.logs || [])
    }
    if (aiRes.status === 'fulfilled' && aiRes.value?.ok) {
      setAiHistory(aiRes.value.sessions || [])
    }
  }, [user])

  useEffect(() => {
    loadHistories().catch(() => {})
  }, [loadHistories])

  const mergedGpsHistory = useMemo(() => {
    const map = new Map()
    for (const c of (S.cardioLogs || [])) {
      if (!c?.id) continue
      map.set(c.id, {
        ...c,
        activity_type: c.activity_type || c.activity || 'Cardio',
        date: c.date || c.d || todayISO(),
        duration_min: c.duration_min || c.totalDurationMinutes || 0,
        distance_km: c.distance_km != null ? c.distance_km : c.distanceKm
      })
    }
    for (const c of gpsHistory) {
      if (c?.id) map.set(c.id, c)
    }
    return Array.from(map.values())
      .sort((a, b) => String(b.created_at || b.date || '').localeCompare(String(a.created_at || a.date || '')))
      .slice(0, 8)
  }, [S.cardioLogs, gpsHistory])

  const mergedAiHistory = useMemo(() => {
    const map = new Map()
    for (const s of (S.aiWorkoutSessions || [])) {
      if (s?.id) map.set(s.id, s)
    }
    for (const s of aiHistory) {
      if (s?.id) map.set(s.id, s)
    }
    return Array.from(map.values())
      .sort((a, b) => String(b.created_at || b.date || '').localeCompare(String(a.created_at || a.date || '')))
      .slice(0, 15)
  }, [S.aiWorkoutSessions, aiHistory])

  const filteredAiExercises = useMemo(() => {
    if (aiCategory === 'All') return AI_EXERCISES
    return AI_EXERCISES.filter(e => e.category === aiCategory)
  }, [aiCategory])

  const cameraReadyCount = useMemo(() => AI_EXERCISES.filter(e => e.cameraReady).length, [])
  const unsupportedCount = AI_EXERCISES.length - cameraReadyCount

  const handleDeleteAiSession = async (session) => {
    deleteAiWorkout(session.id)
    setAiHistory(prev => prev.filter(x => x.id !== session.id))
    if (user) {
      await api('/api/ai-workouts/delete', {
        method: 'POST',
        body: JSON.stringify({ id: session.id })
      }).catch(() => {})
    }
    toast(t('Removed {0} session', session.exercise_name))
  }

  return (
    <div style={{ maxWidth: 880, margin: '0 auto', padding: '14px 14px 104px', display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Prominent AI Home Workout Coach Hero Banner */}
      <div
        className="card"
        style={{
          background: 'linear-gradient(145deg, #1E1E24 0%, #121216 100%)',
          border: '1px solid #3F3F46',
          borderRadius: 18,
          padding: '18px 18px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: 12
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.12em', color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 4 }}>
              IRONX ON-DEVICE VISION
            </div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 900, letterSpacing: '-0.02em', color: '#FFFFFF' }}>
              {t('AI HOME WORKOUT COACH')}
            </h1>
            <div style={{ fontSize: 12, color: '#D4D4D8', marginTop: 4, lineHeight: 1.45 }}>
              {t('Full-screen live AI camera coaching, real-time rep counting & workout video recording')}
            </div>
          </div>

          <Button
            variant="acc"
            onClick={() => aiCameraWorkoutSheet('squats', () => loadHistories())}
            style={{ fontWeight: 800, padding: '10px 16px' }}
          >
            <Icon name="camera" size={14} /> {t('Quick Start Squats')}
          </Button>
        </div>

        {/* Filter & Section Switcher */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingTop: 6, borderTop: '1px solid #27272A' }}>
          <span style={{ fontSize: 11, color: '#A1A1AA' }}>
            {t('{0} Camera-Ready Exercises · GPS Tracking Preserved Below', cameraReadyCount)}
          </span>

          <div style={{ display: 'flex', gap: 6, background: '#111114', border: '1px solid #303036', borderRadius: 9999, padding: 3 }}>
            {[
              { id: 'all', label: 'All' },
              { id: 'ai', label: 'AI Coach' },
              { id: 'gps', label: 'GPS Activities' }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSectionFilter(tab.id)}
                style={{
                  padding: '5px 11px',
                  borderRadius: 9999,
                  fontSize: 11,
                  fontWeight: sectionFilter === tab.id ? 800 : 600,
                  background: sectionFilter === tab.id ? '#FFFFFF' : 'transparent',
                  color: sectionFilter === tab.id ? '#09090B' : '#A1A1AA',
                  cursor: 'pointer'
                }}
              >
                {t(tab.label)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* SECTION 1 (PRIMARY): AI HOME WORKOUT COACH */}
      {(sectionFilter === 'all' || sectionFilter === 'ai') && (
        <section aria-label={t('AI HOME WORKOUT COACH')} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Prominent Claude-Powered AI Personal Fitness Coach Agent */}
          <IronxAiCoachDashboard onCardioLogged={loadHistories} />

          {/* 30-Day Adaptive Fat-Loss Coach (Beginner Program) */}
          <FatLossCoachSection aiHistory={mergedAiHistory} onAiSessionSaved={loadHistories} />

          <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ width: 34, height: 34, borderRadius: 10, background: '#242429', border: '1px solid #303036', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#FFFFFF' }}>
                  <Icon name="camera" size={17} />
                </div>
                <div>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#FFFFFF' }}>{t('Choose AI Coach Exercise')}</h2>
                  <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                    {t('{0} Camera-Ready Detectors · {1} Manual-Only (Transparency Gate)', cameraReadyCount, unsupportedCount)}
                  </div>
                </div>
              </div>

              <span style={{ fontSize: 10, color: '#D4D4D8', background: '#111114', border: '1px solid #303036', padding: '4px 9px', borderRadius: 9999 }}>
                {POSE_MODEL_INFO.modelName} · On-Device
              </span>
            </div>

            {/* Category Filter Chips */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
              {AI_EXERCISE_CATEGORIES.map(cat => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setAiCategory(cat)}
                  style={{
                    padding: '6px 11px',
                    borderRadius: 9999,
                    fontSize: 11,
                    fontWeight: aiCategory === cat ? 800 : 600,
                    background: aiCategory === cat ? '#F5F5F5' : '#242429',
                    color: aiCategory === cat ? '#09090B' : '#A1A1AA',
                    border: '1px solid #303036',
                    cursor: 'pointer'
                  }}
                >
                  {t(cat)}
                </button>
              ))}
            </div>

            {/* 22-Exercise Registry Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 10 }}>
              {filteredAiExercises.map(ex => (
                <div
                  key={ex.id}
                  style={{
                    background: '#242429',
                    border: `1px solid ${ex.cameraReady ? '#303036' : '#27272A'}`,
                    borderRadius: 12,
                    padding: '13px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 10,
                    opacity: ex.cameraReady ? 1 : 0.78
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <strong style={{ fontSize: 14, color: '#FFFFFF' }}>{t(ex.name)}</strong>
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '2px 7px',
                          borderRadius: 6,
                          background: ex.cameraReady ? '#F5F5F5' : '#111114',
                          color: ex.cameraReady ? '#09090B' : '#A1A1AA',
                          border: '1px solid #303036',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {ex.cameraReady ? t('AI Ready') : t('Manual Only')}
                      </span>
                    </div>

                    <div style={{ fontSize: 11, color: '#A1A1AA', marginBottom: 4 }}>
                      {t(ex.category)} · {ex.mode === 'hold'
                        ? `${ex.defaultSets} × ${ex.defaultDurationSec}s hold`
                        : `${ex.defaultSets} sets × ${ex.defaultReps} reps`}
                    </div>

                    <div style={{ fontSize: 11, color: '#9CA3AF', lineHeight: 1.4 }}>
                      {ex.cameraReady ? t(ex.cameraAngle) : t(ex.placementGuide)}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => aiCameraWorkoutSheet(ex.id, () => loadHistories())}
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      borderRadius: 9,
                      background: ex.cameraReady ? '#F5F5F5' : '#111114',
                      border: '1px solid #3F3F46',
                      color: ex.cameraReady ? '#09090B' : '#F5F5F5',
                      fontSize: 12,
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      cursor: 'pointer'
                    }}
                  >
                    <Icon name={ex.cameraReady ? 'camera' : 'info'} size={13} />
                    {ex.cameraReady ? t('Start Camera') : t('Compatibility & Manual')}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* AI Home Workout History */}
          <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>
                {t('AI Home Workout History')}
              </div>
              <span style={{ fontSize: 11, color: '#9CA3AF' }}>{mergedAiHistory.length} {t('sessions')}</span>
            </div>

            {mergedAiHistory.length === 0 ? (
              <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 12, padding: '20px 14px', textAlign: 'center', color: '#9CA3AF', fontSize: 12 }}>
                {t('No AI camera sessions saved yet. Pick an exercise above to begin.')}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {mergedAiHistory.map(sess => {
                  const aiReps = Number(sess.ai_counted_reps) || 0
                  const manReps = Number(sess.manual_adjusted_reps) || 0
                  const confPct = Math.round(((sess.tracking_quality?.avg_confidence) || 0) * 100)
                  return (
                    <div key={sess.id} style={{ background: '#242429', border: '1px solid #303036', borderRadius: 12, padding: '11px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 14, color: '#FFFFFF' }}>{sess.exercise_name}</strong>
                          <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 5, background: '#111114', border: '1px solid #303036', color: '#A1A1AA' }}>
                            {sess.status || 'completed'}
                          </span>
                          <span style={{ fontSize: 11, color: '#9CA3AF' }}>{sess.date}</span>
                        </div>
                        <div style={{ fontSize: 11, color: '#D4D4D8', marginTop: 4 }}>
                          {sess.set_count}/{sess.target_sets} {t('sets')} · <strong>{sess.total_completed_reps}</strong> {sess.mode === 'hold' ? t('reps/sets') : t('reps')} ({t('AI: {0}', aiReps)}{manReps !== 0 ? ` · ${t('Manual: {0}', manReps >= 0 ? `+${manReps}` : manReps)}` : ''}) · {Math.max(1, Math.round((sess.total_duration_sec || 0) / 60))}m
                          {confPct > 0 ? ` · ${confPct}% conf` : ''}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDeleteAiSession(sess)}
                        aria-label={t('Delete AI session')}
                        style={{ width: 28, height: 28, borderRadius: 6, background: 'rgba(239,68,68,0.1)', color: '#EF4444', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Icon name="trash" size={12} />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* SECTION 2: GPS ACTIVITIES (Preserved Intact) */}
      {(sectionFilter === 'all' || sectionFilter === 'gps') && (
        <section aria-label={t('GPS Activities')} className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px 18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 34, height: 34, borderRadius: 10, background: '#242429', border: '1px solid #303036', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#FFFFFF' }}>
                <Icon name="figureRun" size={17} />
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#FFFFFF' }}>{t('GPS Activities')}</h2>
                <div style={{ fontSize: 11, color: '#A1A1AA' }}>{t('Live outdoor GPS route, pace, active timer & route history')}</div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <Button
                variant="acc"
                size="small"
                onClick={() => gpsCardioTrackerSheet(() => loadHistories())}
                style={{ fontWeight: 800 }}
              >
                <Icon name="play" size={12} /> {t('Open GPS Tracker')}
              </Button>
              <Button
                variant="secondary"
                size="small"
                onClick={() => cardioSheet(null, todayISO(), () => loadHistories())}
              >
                <Icon name="plus" size={12} /> {t('Manual')}
              </Button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: mergedGpsHistory.length > 0 ? 14 : 0 }}>
            {GPS_ACTIVITIES.map(act => (
              <button
                key={act.id}
                type="button"
                onClick={() => gpsCardioTrackerSheet(() => loadHistories())}
                style={{
                  textAlign: 'left',
                  background: '#242429',
                  border: '1px solid #303036',
                  borderRadius: 12,
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  cursor: 'pointer'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                  <Icon name={act.icon} size={18} style={{ color: '#FFFFFF' }} />
                  <span style={{ fontSize: 10, color: '#A1A1AA', border: '1px solid #303036', padding: '1px 6px', borderRadius: 6, background: '#111114' }}>GPS</span>
                </div>
                <strong style={{ fontSize: 14, color: '#FFFFFF' }}>{t(act.label)}</strong>
                <span style={{ fontSize: 11, color: '#9CA3AF' }}>{t(act.hint)}</span>
              </button>
            ))}
          </div>

          {/* Preserved Recent GPS Sessions Strip */}
          {mergedGpsHistory.length > 0 && (
            <div style={{ borderTop: '1px solid #303036', paddingTop: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 8 }}>
                {t('Recent GPS & Outdoor History')}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {mergedGpsHistory.slice(0, 4).map(c => (
                  <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, background: '#242429', border: '1px solid #303036', borderRadius: 10, padding: '9px 12px' }}>
                    <div>
                      <strong style={{ fontSize: 13, color: '#FFFFFF', textTransform: 'capitalize' }}>{c.activity_type}</strong>
                      <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                        {c.date} · {c.duration_min} min · {c.distance_km != null ? `${c.distance_km} km` : 'Distance N/A'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => cardioRouteDetailSheet(c)}
                      style={{ background: '#18181C', border: '1px solid #303036', color: '#F5F5F5', padding: '5px 10px', borderRadius: 8, fontSize: 11, fontWeight: 700 }}
                    >
                      {Array.isArray(c.coordinates) && c.coordinates.length > 0 ? t('View Route') : t('View')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
