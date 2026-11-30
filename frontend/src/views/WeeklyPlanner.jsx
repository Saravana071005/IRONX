import { useState, useMemo, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t, dateLocale } from '../lib/i18n.js'
import Icon from '../components/Icon.jsx'
import { Button } from '../components/ui.jsx'
import {
  getUserTemplates,
  getWeeklySchedule,
  saveWeeklySchedule,
  createSessionFromTemplate,
  getScheduleConfig,
  saveScheduleConfig,
  SCHEDULE_MODES,
  MISSED_WORKOUT_POLICIES,
  WORKOUT_STATUSES,
  PRESET_WORKOUT_GROUPS,
  CONFIGURABLE_MUSCLE_GROUPS,
  getResolvedWeekSchedule,
  skipCurrentWorkout,
  markWorkoutStatus,
  addSequenceGroup,
  removeSequenceGroup,
  reorderSequenceGroups,
  setSchedulingMode,
  setMissedWorkoutPolicy
} from '../lib/customPlanner.js'
import { todayISO, isoOf } from '../lib/format.js'
import { cardioSheet, confirmSheet } from '../sheets.jsx'
import { unlockAudio } from '../lib/sound.js'

export default function WeeklyPlanner() {
  const nav = useNavigate()
  const storeS = useStore(s => s.S)
  const S = (typeof window === 'undefined') ? (useStore.getState().S || storeS) : storeS
  const update = useStore(s => s.update)
  const { toast } = useUI()

  // User templates
  const userTemplates = useMemo(() => getUserTemplates(S), [S.workoutTemplates])

  // Schedule configuration (Flexible Rotation vs Fixed Weekly)
  const cfg = useMemo(() => getScheduleConfig(S), [S.scheduleConfig, S.weeklySchedule])
  const activeMode = cfg.mode

  // Local state for Fixed Weekly Schedule assignments
  const [fixedSchedule, setFixedSchedule] = useState(() => getWeeklySchedule(S))
  const [isDirty, setIsDirty] = useState(false)

  // Week offset for multi-week navigation: 0 = current week, 1 = next week, etc.
  const [weekOffset, setWeekOffset] = useState(0)

  // Modal states for Sequence Manager
  const [showAddGroupModal, setShowAddGroupModal] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [newGroupSelectedMuscles, setNewGroupSelectedMuscles] = useState(['Chest'])
  const [newGroupTemplateId, setNewGroupTemplateId] = useState('')

  // Modal state for Day Status Override
  const [selectedDayForStatus, setSelectedDayForStatus] = useState(null)

  useEffect(() => {
    setFixedSchedule(getWeeklySchedule(S))
  }, [S.weeklySchedule])

  // Current dates for week (Monday through Sunday)
  const today = useMemo(() => new Date(), [])
  const todayStr = useMemo(() => todayISO(), [])
  const currentMonday = useMemo(() => {
    const d = new Date(today)
    d.setDate(today.getDate() - ((today.getDay() + 6) % 7))
    d.setHours(0, 0, 0, 0)
    return d
  }, [today])

  const displayedMonday = useMemo(() => {
    const d = new Date(currentMonday)
    d.setDate(currentMonday.getDate() + (weekOffset * 7))
    return d
  }, [currentMonday, weekOffset])

  const displayedSunday = useMemo(() => {
    const d = new Date(displayedMonday)
    d.setDate(displayedMonday.getDate() + 6)
    return d
  }, [displayedMonday])

  const weekRangeText = useMemo(() => {
    const startStr = displayedMonday.toLocaleDateString(dateLocale(), { month: 'short', day: 'numeric' })
    const endStr = displayedSunday.toLocaleDateString(dateLocale(), { month: 'short', day: 'numeric', year: 'numeric' })
    return `${startStr} – ${endStr}`
  }, [displayedMonday, displayedSunday])

  // Resolved 7-day schedule array using active scheduling engine
  const weekDays = useMemo(() => {
    return getResolvedWeekSchedule(S, displayedMonday)
  }, [S, displayedMonday, cfg, fixedSchedule])

  // Summary statistics
  const summary = useMemo(() => {
    let plannedCount = 0
    let restCount = 0
    let completedCount = 0

    weekDays.forEach(day => {
      if (day.isRest) {
        restCount++
      } else {
        plannedCount++
      }
      if (day.isCompleted) {
        completedCount++
      }
    })

    const pct = plannedCount > 0 ? Math.min(100, Math.round((completedCount / plannedCount) * 100)) : (completedCount > 0 ? 100 : 0)
    return { plannedCount, restCount, completedCount, pct }
  }, [weekDays])

  const handleModeChange = (newMode) => {
    setSchedulingMode(update, newMode)
    toast(newMode === SCHEDULE_MODES.FLEXIBLE_ROTATION
      ? t('Switched to Flexible Rolling Workout Rotation')
      : t('Switched to Fixed Weekly Schedule'))
  }

  const handleMissedPolicyChange = (policy) => {
    setMissedWorkoutPolicy(update, policy)
    toast(policy === MISSED_WORKOUT_POLICIES.SHIFT_REMAINING
      ? t('Missed workouts will shift to next training day')
      : t('Fixed schedule will be preserved on missed days'))
  }

  const handleRestDayChange = (newRestDay) => {
    const dayNum = parseInt(newRestDay, 10)
    saveScheduleConfig(update, { restDays: [dayNum] })
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
    toast(t('Weekly rest day set to {0}', t(dayNames[dayNum])))
  }

  const handleReschedule = (day) => {
    // Reschedule workout to next available training day
    markWorkoutStatus(update, day.iso, WORKOUT_STATUSES.RESCHEDULED, {
      workoutName: day.name,
      reason: 'Rescheduled by user'
    })
    toast(t('Workout on {0} marked Rescheduled', day.weekdayName))
    setSelectedDayForStatus(null)
  }

  const handleDayFixedTemplateChange = (dayNum, templateId) => {
    const updated = {
      ...fixedSchedule,
      [dayNum]: templateId
    }
    setFixedSchedule(updated)
    saveWeeklySchedule(update, updated)
    setIsDirty(true)
  }

  const handleSaveAll = () => {
    saveWeeklySchedule(update, fixedSchedule)
    saveScheduleConfig(update, cfg)
    setIsDirty(false)
    toast(t('Weekly workout plan saved successfully!'))
  }

  const handleStartWorkout = (day) => {
    unlockAudio()
    let tplId = day.templateId || (day.template ? day.template.id : null)

    // Fallback: match by name if templateId is generic
    if (!tplId && day.name) {
      const match = userTemplates.find(t => t.name.toLowerCase() === day.name.toLowerCase())
      if (match) tplId = match.id
    }

    if (tplId) {
      const session = createSessionFromTemplate(S, tplId, day.iso)
      if (session) {
        update(s => { s.active = session })
        nav('/workout')
        return
      }
    }

    // If no existing template is linked, navigate to exercise library to customize
    toast(t('Opening workout setup for {0}', day.name || t('Workout')))
    nav('/exercise-library')
  }

  // Sequence Reorder Helpers
  const handleMoveSequenceItem = (idx, direction) => {
    const seq = [...cfg.rotationSequence]
    const targetIdx = idx + direction
    if (targetIdx < 0 || targetIdx >= seq.length) return
    const temp = seq[idx]
    seq[idx] = seq[targetIdx]
    seq[targetIdx] = temp
    reorderSequenceGroups(update, seq)
  }

  const handleRemoveSequenceItem = (id) => {
    if (cfg.rotationSequence.length <= 1) {
      toast(t('Your sequence must have at least one workout group.'))
      return
    }
    removeSequenceGroup(update, id)
    toast(t('Workout group removed from rotation.'))
  }

  const handleAddGroupSubmit = (e) => {
    e.preventDefault()
    const name = newGroupName.trim() || newGroupSelectedMuscles.join(' + ')
    if (!name) return

    addSequenceGroup(update, {
      name,
      category: name,
      muscleGroups: newGroupSelectedMuscles,
      templateId: newGroupTemplateId || null
    })

    setNewGroupName('')
    setNewGroupTemplateId('')
    setShowAddGroupModal(false)
    toast(t('Added {0} to workout rotation!', name))
  }

  const handlePromptSkip = (day) => {
    confirmSheet({
      title: t('Skip this workout?'),
      message: t('Skipping {0} will advance your rotation sequence to the next workout group without logging this session.', day.name || t('this workout')),
      confirmText: t('Skip Workout'),
      cancelText: t('Cancel'),
      danger: true,
      onConfirm: () => {
        skipCurrentWorkout(update, day.iso, 'User explicitly skipped')
        toast(t('Workout skipped. Rotation advanced to next group.'))
        setSelectedDayForStatus(null)
      }
    })
  }

  const handleSetDayStatus = (status) => {
    if (!selectedDayForStatus) return
    const day = selectedDayForStatus

    if (status === WORKOUT_STATUSES.SKIPPED) {
      handlePromptSkip(day)
      return
    }

    markWorkoutStatus(update, day.iso, status, { workoutName: day.name })
    toast(t('Day marked as {0}', t(status)))
    setSelectedDayForStatus(null)
  }

  return (
    <div className="planner-layout" style={{ maxWidth: 1040, margin: '0 auto', padding: '0 16px 60px' }}>
      {/* Header with Title and Mode Actions */}
      <div className="hdr" style={{ alignItems: 'center', marginBottom: 20, flexWrap: 'wrap', gap: 14 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                width: 38,
                height: 38,
                borderRadius: 12,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'var(--surface-2)',
                color: 'var(--label)',
                border: '1px solid var(--borders)'
              }}
            >
              <Icon name="calendar" size={20} />
            </span>
            <h1
              style={{
                fontSize: 28,
                fontWeight: 800,
                margin: 0,
                letterSpacing: '-0.025em',
                color: 'var(--label)'
              }}
            >
              {t('Weekly Workout Planner')}
            </h1>
          </div>
          <div className="sub" style={{ fontSize: 13, color: 'var(--label-2)', marginTop: 4, marginLeft: 48 }}>
            {t('Advanced workout scheduling: Flexible Rolling Rotation and Fixed Weekly Schedule.')}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Button
            size="sm"
            variant="tinted"
            icon="list"
            onClick={() => nav('/exercise-library')}
          >
            {t('Templates & Library')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon="check"
            onClick={handleSaveAll}
          >
            {t('Save Plan')}
          </Button>
        </div>
      </div>

      {/* Mode Switcher Segmented Control */}
      <div
        className="card"
        style={{
          padding: '16px 20px',
          marginBottom: 20,
          borderRadius: 18,
          background: 'var(--surface-2)',
          border: '1px solid var(--borders)'
        }}
      >
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--label-2)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 10 }}>
          {t('Workout Scheduling Mode')}
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => handleModeChange(SCHEDULE_MODES.FLEXIBLE_ROTATION)}
            style={{
              flex: 1,
              minWidth: 260,
              padding: '14px 18px',
              borderRadius: 14,
              border: activeMode === SCHEDULE_MODES.FLEXIBLE_ROTATION ? '2px solid var(--label)' : '1px solid var(--borders)',
              background: activeMode === SCHEDULE_MODES.FLEXIBLE_ROTATION ? 'var(--surface-3)' : 'var(--surface)',
              color: 'var(--label)',
              textAlign: 'left',
              cursor: 'pointer',
              transition: 'all 0.2s ease'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
              <span style={{ fontSize: 16, fontWeight: 800 }}>
                {t('Flexible Rotation')}
              </span>
              {activeMode === SCHEDULE_MODES.FLEXIBLE_ROTATION && (
                <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 9999, background: 'var(--label)', color: 'var(--bg)' }}>
                  ACTIVE
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, color: 'var(--label-2)', lineHeight: 1.4 }}>
              {t('Follow your workout sequence continuously. Missed workouts move to the next available training day.')}
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleModeChange(SCHEDULE_MODES.FIXED_WEEKLY)}
            style={{
              flex: 1,
              minWidth: 260,
              padding: '14px 18px',
              borderRadius: 14,
              border: activeMode === SCHEDULE_MODES.FIXED_WEEKLY ? '2px solid var(--label)' : '1px solid var(--borders)',
              background: activeMode === SCHEDULE_MODES.FIXED_WEEKLY ? 'var(--surface-3)' : 'var(--surface)',
              color: 'var(--label)',
              textAlign: 'left',
              cursor: 'pointer',
              transition: 'all 0.2s ease'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
              <span style={{ fontSize: 16, fontWeight: 800 }}>
                {t('Fixed Weekly Schedule')}
              </span>
              {activeMode === SCHEDULE_MODES.FIXED_WEEKLY && (
                <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 9999, background: 'var(--label)', color: 'var(--bg)' }}>
                  ACTIVE
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, color: 'var(--label-2)', lineHeight: 1.4 }}>
              {t('Assign a specific workout to each weekday. Optional shifting for missed sessions.')}
            </div>
          </button>
        </div>

        {/* Fixed Mode Policy Selector */}
        {activeMode === SCHEDULE_MODES.FIXED_WEEKLY && (
          <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--borders)' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--label-2)', marginBottom: 8 }}>
              {t('Missed Workout Handling')}:
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => handleMissedPolicyChange(MISSED_WORKOUT_POLICIES.KEEP_FIXED)}
                style={{
                  padding: '8px 14px',
                  borderRadius: 10,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  border: cfg.missedWorkoutPolicy === MISSED_WORKOUT_POLICIES.KEEP_FIXED ? '1px solid var(--label)' : '1px solid var(--borders)',
                  background: cfg.missedWorkoutPolicy === MISSED_WORKOUT_POLICIES.KEEP_FIXED ? 'var(--surface-3)' : 'transparent',
                  color: 'var(--label)'
                }}
              >
                {t('Keep fixed schedule')}
              </button>
              <button
                type="button"
                onClick={() => handleMissedPolicyChange(MISSED_WORKOUT_POLICIES.SHIFT_REMAINING)}
                style={{
                  padding: '8px 14px',
                  borderRadius: 10,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                  border: cfg.missedWorkoutPolicy === MISSED_WORKOUT_POLICIES.SHIFT_REMAINING ? '1px solid var(--label)' : '1px solid var(--borders)',
                  background: cfg.missedWorkoutPolicy === MISSED_WORKOUT_POLICIES.SHIFT_REMAINING ? 'var(--surface-3)' : 'transparent',
                  color: 'var(--label)'
                }}
              >
                {t('Shift remaining workouts')}
              </button>
            </div>
          </div>
        )}

        {/* Weekly Rest Day Selector (Module 6: Configurable Rest Day) */}
        <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--borders)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--label)' }}>
              {t('Weekly Rest Day')}
            </div>
            <div style={{ fontSize: 11, color: 'var(--label-2)', marginTop: 2 }}>
              {t('The 4-group sequence rolls continuously across the other 6 training days.')}
            </div>
          </div>
          <select
            className="input"
            value={cfg.restDays[0] !== undefined ? cfg.restDays[0] : 0}
            onChange={e => handleRestDayChange(e.target.value)}
            style={{
              padding: '8px 14px',
              borderRadius: 10,
              fontSize: 13,
              fontWeight: 600,
              background: 'var(--surface-3)',
              color: 'var(--label)',
              border: '1px solid var(--borders)',
              minWidth: 150
            }}
          >
            <option value="0">{t('Sunday (Default)')}</option>
            <option value="1">{t('Monday')}</option>
            <option value="2">{t('Tuesday')}</option>
            <option value="3">{t('Wednesday')}</option>
            <option value="4">{t('Thursday')}</option>
            <option value="5">{t('Friday')}</option>
            <option value="6">{t('Saturday')}</option>
          </select>
        </div>
      </div>

      {/* Flexible Mode: Sequence Manager Card */}
      {activeMode === SCHEDULE_MODES.FLEXIBLE_ROTATION && (
        <div
          className="card"
          style={{
            padding: '20px 22px',
            marginBottom: 20,
            borderRadius: 18,
            background: 'var(--surface)',
            border: '1px solid var(--borders)'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--label)' }}>
                {t('Rolling Workout Sequence')} ({cfg.rotationSequence.length} {t('Groups')})
              </div>
              <div style={{ fontSize: 12, color: 'var(--label-2)', marginTop: 2 }}>
                {t('Rolls continuously across week boundaries. Missed workouts move to next training day.')}
              </div>
            </div>
            <Button
              size="sm"
              variant="tinted"
              icon="plus"
              onClick={() => setShowAddGroupModal(true)}
            >
              {t('Add Workout Group')}
            </Button>
          </div>

          {/* Sequence List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {cfg.rotationSequence.map((item, idx) => {
              const isCurrentPending = idx === cfg.cursor
              return (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: 12,
                    background: isCurrentPending ? 'var(--surface-3)' : 'var(--surface-2)',
                    border: isCurrentPending ? '1px solid var(--label)' : '1px solid var(--borders)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: isCurrentPending ? 'var(--label)' : 'var(--surface)',
                        color: isCurrentPending ? 'var(--bg)' : 'var(--label-2)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 12,
                        fontWeight: 800
                      }}
                    >
                      {idx + 1}
                    </span>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--label)' }}>
                          {item.name}
                        </span>
                        {isCurrentPending && (
                          <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 9999, background: 'var(--label)', color: 'var(--bg)' }}>
                            NEXT UP
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--label-2)' }}>
                        {item.muscleGroups?.join(', ')}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMoveSequenceItem(idx, -1)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: idx === 0 ? 'var(--label-3)' : 'var(--label-2)',
                        cursor: idx === 0 ? 'default' : 'pointer',
                        padding: 6
                      }}
                      aria-label="Move Up"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={idx === cfg.rotationSequence.length - 1}
                      onClick={() => handleMoveSequenceItem(idx, 1)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: idx === cfg.rotationSequence.length - 1 ? 'var(--label-3)' : 'var(--label-2)',
                        cursor: idx === cfg.rotationSequence.length - 1 ? 'default' : 'pointer',
                        padding: 6
                      }}
                      aria-label="Move Down"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveSequenceItem(item.id)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--label-2)',
                        cursor: 'pointer',
                        padding: 6,
                        marginLeft: 4
                      }}
                      aria-label="Remove"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Multi-Week Navigation Toolbar (Module 3: Week selector & Range controls) */}
      <div
        className="card"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 18px',
          marginBottom: 16,
          borderRadius: 16,
          background: 'var(--surface-2)',
          border: '1px solid var(--borders)',
          flexWrap: 'wrap',
          gap: 12
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn sm"
            onClick={() => setWeekOffset(o => o - 1)}
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--borders)',
              color: 'var(--label)',
              borderRadius: 10,
              padding: '6px 12px',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            ‹ {t('Previous Week')}
          </button>

          {weekOffset !== 0 && (
            <button
              type="button"
              className="btn sm"
              onClick={() => setWeekOffset(0)}
              style={{
                background: 'var(--label)',
                color: 'var(--bg)',
                border: 'none',
                borderRadius: 10,
                padding: '6px 12px',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              {t('Current Week')}
            </button>
          )}

          <button
            type="button"
            className="btn sm"
            onClick={() => setWeekOffset(o => o + 1)}
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--borders)',
              color: 'var(--label)',
              borderRadius: 10,
              padding: '6px 12px',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            {t('Next Week')} ›
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--label)' }}>
            {t('Week of {0}', weekRangeText)}
          </span>
          {weekOffset === 0 ? (
            <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 9999, background: 'var(--surface-3)', color: 'var(--label)', border: '1px solid var(--borders)' }}>
              {t('THIS WEEK')}
            </span>
          ) : weekOffset > 0 ? (
            <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 9999, background: 'var(--surface-3)', color: 'var(--label-2)' }}>
              +{weekOffset} {t('WEEKS')}
            </span>
          ) : (
            <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 9999, background: 'var(--surface-3)', color: 'var(--label-2)' }}>
              {weekOffset} {t('WEEKS')}
            </span>
          )}
        </div>
      </div>

      {/* Top Weekly Summary Bar */}
      <div
        className="card"
        style={{
          padding: '18px 24px',
          marginBottom: 24,
          borderRadius: 20,
          background: 'var(--surface-2)',
          border: '1px solid var(--borders)'
        }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 16, alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--label-3)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              {t('Workouts Planned')}
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--label)', marginTop: 2 }}>
              {summary.plannedCount} <span style={{ fontSize: 13, color: 'var(--label-2)' }}>/ 7 {t('days')}</span>
            </div>
          </div>

          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--label-3)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              {t('Rest Days')}
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--label)', marginTop: 2 }}>
              {summary.restCount} <span style={{ fontSize: 13, color: 'var(--label-2)' }}>{t('days')}</span>
            </div>
          </div>

          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--label-3)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              {t('Completed')}
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--label)', marginTop: 2 }}>
              {summary.completedCount} <span style={{ fontSize: 13, color: 'var(--label-2)' }}>/ {summary.plannedCount}</span>
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--label-3)', textTransform: 'uppercase' }}>
                {t('Plan Completion')}
              </span>
              <span style={{ fontSize: 13, fontWeight: 800, color: 'var(--label)' }}>
                {summary.pct}%
              </span>
            </div>
            <div style={{ height: 8, borderRadius: 9999, background: 'var(--surface-3)', overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${summary.pct}%`, background: 'var(--label)', borderRadius: 9999 }} />
            </div>
          </div>
        </div>
      </div>

      {/* 7 Days Responsive Grid: Monday through Sunday */}
      <div className="planner-days-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
        {weekDays.map(day => {
          const isToday = day.isToday
          const dayDateFormatted = `${day.date.getDate()} ${day.date.toLocaleDateString(dateLocale(), { month: 'short' })}`

          let statusBadge = null
          if (day.status === WORKOUT_STATUSES.COMPLETED) {
            statusBadge = <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 9999, background: 'var(--surface-3)', color: 'var(--label)', border: '1px solid var(--borders)' }}>✓ Completed</span>
          } else if (day.status === WORKOUT_STATUSES.MISSED) {
            statusBadge = <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 9999, background: 'rgba(239, 68, 68, 0.15)', color: '#EF4444', border: '1px solid rgba(239, 68, 68, 0.3)' }}>⚠️ Missed</span>
          } else if (day.status === WORKOUT_STATUSES.SKIPPED) {
            statusBadge = <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 9999, background: 'var(--surface-2)', color: 'var(--label-2)', border: '1px solid var(--borders)' }}>⏭️ Skipped</span>
          } else if (day.isRest) {
            statusBadge = <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 9999, background: 'var(--surface-2)', color: 'var(--label-2)', border: '1px solid var(--borders)' }}>☕ Rest Day</span>
          } else {
            statusBadge = <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 9999, background: isToday ? 'var(--label)' : 'var(--surface-2)', color: isToday ? 'var(--bg)' : 'var(--label)', border: '1px solid var(--borders)' }}>▶ {isToday ? 'Today' : 'Pending'}</span>
          }

          return (
            <div
              key={day.iso}
              className="card planner-day-card"
              style={{
                padding: '18px 20px',
                borderRadius: 18,
                background: isToday ? 'var(--surface-2)' : 'var(--surface)',
                border: isToday ? '2px solid var(--label)' : '1px solid var(--borders)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 12
              }}
            >
              <div>
                {/* Header row */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 18, fontWeight: 800, color: 'var(--label)' }}>
                      {t(day.weekdayName)}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--label-2)', fontWeight: 600 }}>
                      {dayDateFormatted}
                    </span>
                  </div>
                  {statusBadge}
                </div>

                {/* Workout Name / Assigned Group */}
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--label)' }}>
                    {day.name}
                  </div>
                  {day.category && (
                    <div style={{ fontSize: 11, color: 'var(--label-2)', marginTop: 2 }}>
                      {day.category}
                    </div>
                  )}
                </div>

                {/* Fixed mode template selector */}
                {activeMode === SCHEDULE_MODES.FIXED_WEEKLY && (
                  <div style={{ marginBottom: 12 }}>
                    <select
                      className="input"
                      value={fixedSchedule[day.dayNum] || ''}
                      onChange={e => handleDayFixedTemplateChange(day.dayNum, e.target.value || null)}
                      style={{
                        width: '100%',
                        fontSize: 13,
                        fontWeight: 600,
                        background: 'var(--surface-2)',
                        borderRadius: 10,
                        padding: '8px 12px',
                        color: 'var(--label)',
                        border: '1px solid var(--borders)'
                      }}
                    >
                      <option value="">{t('Not Scheduled')}</option>
                      <option value="rest">{t('Rest Day')}</option>
                      {userTemplates.map(tpl => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.name} ({tpl.exercises.length} {t('exercises')})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Action buttons row */}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', paddingTop: 10, borderTop: '1px solid var(--borders)' }}>
                {!day.isRest && day.status !== WORKOUT_STATUSES.COMPLETED && (
                  <Button
                    size="sm"
                    variant="primary"
                    icon="play"
                    onClick={() => handleStartWorkout(day)}
                    style={{ flex: 1 }}
                  >
                    {t('Start Workout')}
                  </Button>
                )}
                {day.isRest && (
                  <button
                    type="button"
                    className="btn sm ghost"
                    onClick={() => cardioSheet(null, day.iso)}
                    style={{ flex: 1, border: '1px solid var(--borders)', borderRadius: 10, padding: '7px 12px', fontSize: 12, color: 'var(--label)' }}
                  >
                    {t('Log Cardio')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedDayForStatus(day)}
                  style={{
                    background: 'var(--surface-2)',
                    border: '1px solid var(--borders)',
                    color: 'var(--label)',
                    borderRadius: 10,
                    padding: '7px 12px',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {t('Status')}
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {/* Modal: Add Workout Group to Rotation */}
      {showAddGroupModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16
          }}
        >
          <div
            className="card"
            style={{
              width: '100%',
              maxWidth: 480,
              padding: 24,
              borderRadius: 20,
              background: 'var(--surface)',
              border: '1px solid var(--borders)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: 'var(--label)' }}>
                {t('Add Workout Group to Rotation')}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddGroupModal(false)}
                style={{ background: 'none', border: 'none', color: 'var(--label-2)', fontSize: 18, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddGroupSubmit}>
              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--label-2)', marginBottom: 6 }}>
                  {t('Quick Preset Workout Groups')}:
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {PRESET_WORKOUT_GROUPS.map(grp => (
                    <button
                      key={grp.id}
                      type="button"
                      onClick={() => {
                        setNewGroupName(grp.name)
                        setNewGroupSelectedMuscles(grp.muscleGroups)
                      }}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 8,
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer',
                        border: newGroupName === grp.name ? '1px solid var(--label)' : '1px solid var(--borders)',
                        background: newGroupName === grp.name ? 'var(--surface-3)' : 'var(--surface-2)',
                        color: 'var(--label)'
                      }}
                    >
                      {grp.name}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--label-2)', marginBottom: 6 }}>
                  {t('Workout Group Name')}:
                </label>
                <input
                  type="text"
                  className="input"
                  placeholder="e.g. Chest + Triceps, Legs + Abs"
                  value={newGroupName}
                  onChange={e => setNewGroupName(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: 'var(--surface-2)',
                    color: 'var(--label)',
                    border: '1px solid var(--borders)'
                  }}
                />
              </div>

              <div style={{ marginBottom: 18 }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--label-2)', marginBottom: 6 }}>
                  {t('Link to Existing Workout Template (Optional)')}:
                </label>
                <select
                  className="input"
                  value={newGroupTemplateId}
                  onChange={e => setNewGroupTemplateId(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: 'var(--surface-2)',
                    color: 'var(--label)',
                    border: '1px solid var(--borders)'
                  }}
                >
                  <option value="">{t('None / Auto-Match by Name')}</option>
                  {userTemplates.map(tpl => (
                    <option key={tpl.id} value={tpl.id}>{tpl.name}</option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setShowAddGroupModal(false)}
                >
                  {t('Cancel')}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                >
                  {t('Add to Sequence')}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Mark Workout Status */}
      {selectedDayForStatus && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16
          }}
        >
          <div
            className="card"
            style={{
              width: '100%',
              maxWidth: 420,
              padding: 24,
              borderRadius: 20,
              background: 'var(--surface)',
              border: '1px solid var(--borders)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: 'var(--label)' }}>
                  {t('Update Day Status')}
                </h3>
                <div style={{ fontSize: 12, color: 'var(--label-2)', marginTop: 2 }}>
                  {selectedDayForStatus.weekdayName} &bull; {selectedDayForStatus.name}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDayForStatus(null)}
                style={{ background: 'none', border: 'none', color: 'var(--label-2)', fontSize: 18, cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                type="button"
                onClick={() => handleSetDayStatus(WORKOUT_STATUSES.COMPLETED)}
                style={{
                  padding: '12px 16px',
                  borderRadius: 12,
                  background: 'var(--surface-2)',
                  border: '1px solid var(--borders)',
                  color: 'var(--label)',
                  textAlign: 'left',
                  cursor: 'pointer',
                  fontWeight: 600
                }}
              >
                ✓ {t('Mark Completed')}
              </button>
              <button
                type="button"
                onClick={() => handleSetDayStatus(WORKOUT_STATUSES.MISSED)}
                style={{
                  padding: '12px 16px',
                  borderRadius: 12,
                  background: 'var(--surface-2)',
                  border: '1px solid var(--borders)',
                  color: '#EF4444',
                  textAlign: 'left',
                  cursor: 'pointer',
                  fontWeight: 600
                }}
              >
                ⚠️ {t('Mark Missed (Workout rolls to next training day)')}
              </button>
              <button
                type="button"
                onClick={() => handleSetDayStatus(WORKOUT_STATUSES.REST)}
                style={{
                  padding: '12px 16px',
                  borderRadius: 12,
                  background: 'var(--surface-2)',
                  border: '1px solid var(--borders)',
                  color: 'var(--label)',
                  textAlign: 'left',
                  cursor: 'pointer',
                  fontWeight: 600
                }}
              >
                ☕ {t('Mark Rest Day')}
              </button>
              <button
                type="button"
                onClick={() => handleSetDayStatus(WORKOUT_STATUSES.SKIPPED)}
                style={{
                  padding: '12px 16px',
                  borderRadius: 12,
                  background: 'var(--surface-2)',
                  border: '1px solid var(--borders)',
                  color: 'var(--label)',
                  textAlign: 'left',
                  cursor: 'pointer',
                  fontWeight: 600
                }}
              >
                ⏭️ {t('Skip Workout (Advance sequence without logging)')}
              </button>
              <button
                type="button"
                onClick={() => handleReschedule(selectedDayForStatus)}
                style={{
                  padding: '12px 16px',
                  borderRadius: 12,
                  background: 'var(--surface-2)',
                  border: '1px solid var(--borders)',
                  color: 'var(--label)',
                  textAlign: 'left',
                  cursor: 'pointer',
                  fontWeight: 600
                }}
              >
                🔄 {t('Reschedule Workout (Move to next session)')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
