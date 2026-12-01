import { useState, useEffect, useMemo, useCallback } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { api } from '../lib/api.js'
import { todayISO } from '../lib/format.js'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'
import { aiCameraWorkoutSheet } from '../sheets.jsx'
import ExerciseDemoModal, { BeginnerExerciseThumb } from './ExerciseDemoModal.jsx'
import {
  BODY_FAT_CHART_LEVELS,
  RECOVERY_STATUS_OPTIONS,
  SORENESS_OPTIONS,
  PREVIOUS_WORKOUT_OPTIONS,
  extractExistingUserContext,
  calculate30DayTarget,
  generateDailyWorkout,
  buildProgramDashboard,
  generateDay30Report,
  diffDaysISO
} from '../lib/fatLossCoach.js'

const cardStyle = {
  background: '#1C1C20',
  border: '1px solid #303036',
  borderRadius: 18,
  padding: '18px 18px'
}

const subCardStyle = {
  background: '#242429',
  border: '1px solid #303036',
  borderRadius: 14,
  padding: '14px 14px'
}

const inputStyle = {
  width: '100%',
  marginTop: 6,
  background: '#111114',
  border: '1px solid #303036',
  borderRadius: 10,
  padding: '10px 12px',
  color: '#FFFFFF',
  fontSize: 14,
  fontWeight: 700
}

/** Displays the exact supplied Male Body-Fat Comparison chart cleanly with full uncropped labels */
function MaleBodyFatChartPicture() {
  return (
    <div style={{ background: '#FFFFFF', borderRadius: 12, padding: 6, border: '1px solid #303036', overflow: 'hidden' }}>
      <picture>
        <source srcSet="/assets/male-bodyfat-chart.avif" type="image/avif" />
        <source srcSet="/assets/male-bodyfat-chart.webp" type="image/webp" />
        <img
          src="/assets/male-bodyfat-chart.png"
          alt={t('Male Body Fat Comparison Chart showing 8%, 10%, 15%, 20%, 25%, 30%, 35%, and 40%')}
          style={{ width: '100%', height: 'auto', display: 'block', objectFit: 'contain' }}
        />
      </picture>
    </div>
  )
}

function WeightTrendSvg({ points = [] }) {
  if (!points || points.length === 0) {
    return (
      <div style={{ ...subCardStyle, textAlign: 'center', color: '#9CA3AF', fontSize: 12, padding: '20px 12px' }}>
        {t('No daily weight logs yet. Log weight below to see your trend.')}
      </div>
    )
  }

  const W = 400
  const H = 132
  const PAD_X = 22
  const PAD_Y = 18

  const allVals = points.flatMap(p => [p.weightKg, p.weeklyAvgKg]).filter(v => Number.isFinite(v))
  const minVal = Math.min(...allVals) - 0.8
  const maxVal = Math.max(...allVals) + 0.8
  const span = Math.max(1, maxVal - minVal)

  const xFor = idx => points.length === 1
    ? W / 2
    : PAD_X + (idx / (points.length - 1)) * (W - PAD_X * 2)
  const yFor = v => H - PAD_Y - ((v - minVal) / span) * (H - PAD_Y * 2)

  const avgPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.weeklyAvgKg).toFixed(1)}`).join(' ')

  return (
    <div style={{ background: '#111114', border: '1px solid #303036', borderRadius: 12, padding: '10px 12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#A1A1AA', marginBottom: 4 }}>
        <span>{t('Overall Weight Trend')}</span>
        <span>{minVal.toFixed(1)} – {maxVal.toFixed(1)} kg</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="122" role="img" aria-label={t('Overall weight trend chart')}>
        <line x1={PAD_X} y1={H - PAD_Y} x2={W - PAD_X} y2={H - PAD_Y} stroke="#27272A" strokeWidth="1" />
        {points.length > 1 && (
          <path d={avgPath} fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        )}
        {points.map((p, idx) => (
          <circle key={p.date + idx} cx={xFor(idx)} cy={yFor(p.weightKg)} r="3.2" fill="#A1A1AA" />
        ))}
      </svg>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#9CA3AF', marginTop: 4 }}>
        <span>{points[0]?.date}</span>
        <span>{points[points.length - 1]?.date}</span>
      </div>
    </div>
  )
}

function RecoveryCheckCard({
  feeling,
  onSelectFeeling,
  soreness,
  onSelectSoreness,
  previousWorkout,
  onSelectPreviousWorkout,
  onSubmit,
  saving,
  submitLabel = "Update Today's Workout",
  onCancel
}) {
  return (
    <div style={{ ...subCardStyle, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0, fontSize: 17, fontWeight: 900, color: '#FFFFFF' }}>
          {t('How are you feeling today?')}
        </h3>
        {onCancel && (
          <button type="button" onClick={onCancel} style={{ fontSize: 12, color: '#A1A1AA', background: 'transparent' }}>
            {t('Cancel')}
          </button>
        )}
      </div>

      {/* 3 Large Selectable Feeling Cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {RECOVERY_STATUS_OPTIONS.map(opt => {
          const active = feeling === opt.id
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSelectFeeling(opt.id)}
              style={{
                width: '100%',
                textAlign: 'left',
                padding: '13px 14px',
                borderRadius: 12,
                background: active ? '#FFFFFF' : '#18181C',
                color: active ? '#09090B' : '#FFFFFF',
                border: `1px solid ${active ? '#FFFFFF' : '#303036'}`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10
              }}
            >
              <div>
                <div style={{ fontSize: 14, fontWeight: 800 }}>{t(opt.label)}</div>
                <div style={{ fontSize: 12, opacity: active ? 0.78 : 0.72, marginTop: 2 }}>{t(opt.subtitle)}</div>
              </div>
              {active && <Icon name="check" size={16} />}
            </button>
          )
        })}
      </div>

      {/* Optional Soreness Question */}
      <div>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#D4D4D8', marginBottom: 6 }}>
          {t('Are your muscles sore or painful?')}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 }}>
          {SORENESS_OPTIONS.map(opt => {
            const active = soreness === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelectSoreness(opt.id)}
                style={{
                  padding: '9px 10px',
                  borderRadius: 10,
                  background: active ? '#FFFFFF' : '#18181C',
                  color: active ? '#09090B' : '#D4D4D8',
                  border: '1px solid #303036',
                  fontSize: 12,
                  fontWeight: active ? 800 : 600
                }}
              >
                {t(opt.label)}
              </button>
            )
          })}
        </div>
      </div>

      {soreness === 'pain' && (
        <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', borderRadius: 10, padding: '10px 12px', fontSize: 12, color: '#FCA5A5', lineHeight: 1.45 }}>
          {t('Never push through pain. We will set today to safe recovery—avoid painful movements and speak with a healthcare professional if pain continues.')}
        </div>
      )}

      {/* Previous Workout Question */}
      <div>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#D4D4D8', marginBottom: 6 }}>
          {t('Did you complete your previous workout?')}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
          {PREVIOUS_WORKOUT_OPTIONS.map(opt => {
            const active = previousWorkout === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelectPreviousWorkout(opt.id)}
                style={{
                  padding: '9px 6px',
                  borderRadius: 10,
                  background: active ? '#FFFFFF' : '#18181C',
                  color: active ? '#09090B' : '#D4D4D8',
                  border: '1px solid #303036',
                  fontSize: 11,
                  fontWeight: active ? 800 : 600
                }}
              >
                {t(opt.label)}
              </button>
            )
          })}
        </div>
      </div>

      <Button variant="acc" onClick={onSubmit} disabled={saving} style={{ width: '100%', padding: '12px 16px', fontSize: 14, fontWeight: 800 }}>
        {saving ? t('Saving...') : t(submitLabel)}
      </Button>
    </div>
  )
}

export default function FatLossCoachSection({ aiHistory = [], onAiSessionSaved }) {
  const hookS = useStore(s => s.S)
  const hookUser = useStore(s => s.user)
  const S = (typeof window === 'undefined' && useStore.getState().S) ? useStore.getState().S : hookS
  const user = (typeof window === 'undefined' && useStore.getState().user) ? useStore.getState().user : hookUser
  const setFatLossProgram = useStore(s => s.setFatLossProgram)
  const { toast } = useUI()

  const today = todayISO()
  const [backendWeightLogs, setBackendWeightLogs] = useState([])
  const [canonicalGoals, setCanonicalGoals] = useState(null)
  const [program, setProgram] = useState(() => S?.fatLossProgram || null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  // Streamlined Beginner Views
  const [onboardStep, setOnboardStep] = useState(1) // 1..4
  const [activeView, setActiveView] = useState('today') // 'today' | 'progress' | 'settings'
  const [showMoreDetails, setShowMoreDetails] = useState(false)
  const [showLearnMore, setShowLearnMore] = useState(false)
  const [showDetailedCalendar, setShowDetailedCalendar] = useState(false)
  const [showBodyFatUpdater, setShowBodyFatUpdater] = useState(false)
  const [selectedDayInspect, setSelectedDayInspect] = useState(null)
  const [demoModalExercise, setDemoModalExercise] = useState(null)
  const [editingRecoveryToday, setEditingRecoveryToday] = useState(false)

  // Quick weigh-in
  const [quickWeightInput, setQuickWeightInput] = useState('')
  const [loggingWeight, setLoggingWeight] = useState(false)

  // Onboarding / Settings Form Fields
  const [permissionGranted, setPermissionGranted] = useState(true)
  const [missingWeightInput, setMissingWeightInput] = useState('')
  const [missingHeightInput, setMissingHeightInput] = useState('')
  const [goalChoice, setGoalChoice] = useState('fat_loss')
  const [levelChoice, setLevelChoice] = useState('beginner')
  const [daysPerWeekChoice, setDaysPerWeekChoice] = useState(4)
  const [minutesPerDayChoice, setMinutesPerDayChoice] = useState(20)
  const [limitationsInput, setLimitationsInput] = useState('')
  const [equipmentChoice, setEquipmentChoice] = useState('none')
  const [customTargetDraft, setCustomTargetDraft] = useState('')

  // 8-Level Body Fat Chart Selection State
  const [bfCandidate, setBfCandidate] = useState(null) // { id, label, value } | null
  const [bfConfirmedObj, setBfConfirmedObj] = useState(null) // saved object or null

  // Simplified Recovery State
  const [recFeeling, setRecFeeling] = useState('feeling_good')
  const [recSoreness, setRecSoreness] = useState('none')
  const [recPrevious, setRecPrevious] = useState('first')

  const loadCoachData = useCallback(async () => {
    if (!user) return
    setLoading(true)
    try {
      const [progRes, weightRes, goalsRes] = await Promise.allSettled([
        api('/api/fat-loss/program'),
        api('/api/nutrition/weight-logs?limit=90'),
        api('/api/nutrition/canonical-goal')
      ])
      if (weightRes.status === 'fulfilled' && weightRes.value?.ok) {
        setBackendWeightLogs(weightRes.value.logs || [])
      }
      if (goalsRes.status === 'fulfilled' && goalsRes.value?.ok) {
        setCanonicalGoals(goalsRes.value.targets || goalsRes.value.canonical_goals || null)
      }
      if (progRes.status === 'fulfilled' && progRes.value?.ok && progRes.value.program) {
        const p = progRes.value.program
        setProgram(p)
        setFatLossProgram(p)
      }
    } finally {
      setLoading(false)
    }
  }, [user, setFatLossProgram])

  useEffect(() => {
    loadCoachData().catch(() => {})
  }, [loadCoachData])

  useEffect(() => {
    if (S?.fatLossProgram && !program) {
      setProgram(S.fatLossProgram)
    }
  }, [S?.fatLossProgram, program])

  const userContext = useMemo(() => extractExistingUserContext({
    user,
    S,
    backendWeightLogs,
    canonicalGoals,
    backendAiHistory: aiHistory
  }), [user, S, backendWeightLogs, canonicalGoals, aiHistory])

  useEffect(() => {
    if (program?.onboarding) {
      const o = program.onboarding
      if (o.goal) setGoalChoice(o.goal)
      if (o.level) setLevelChoice(o.level)
      if (o.daysPerWeek) setDaysPerWeekChoice(o.daysPerWeek)
      if (o.minutesPerDay) setMinutesPerDayChoice(o.minutesPerDay)
      if (o.limitations != null) setLimitationsInput(o.limitations)
      if (o.equipment) setEquipmentChoice(o.equipment)
      if (o.profilePermissionGranted != null) setPermissionGranted(!!o.profilePermissionGranted)
      setCustomTargetDraft(program.customTargetKg ? String(program.customTargetKg) : '')
      if (program.bodyFatEstimate) {
        setBfConfirmedObj(program.bodyFatEstimate)
        const match = BODY_FAT_CHART_LEVELS.find(x => x.label === program.bodyFatEstimate.rangeLabel)
        if (match) setBfCandidate(match)
      }
      // Once user has started before, default recovery check previous-workout question away from 'first'
      if (Object.keys(program.completedDays || {}).length > 0 && recPrevious === 'first') {
        setRecPrevious('yes')
      }
    } else if (userContext) {
      if (userContext.existingGoal === 'recomposition' || userContext.existingGoal === 'general_fitness') {
        setGoalChoice('lean_fit')
      }
      if (userContext.fitnessExperience && ['beginner', 'intermediate', 'advanced'].includes(userContext.fitnessExperience)) {
        setLevelChoice(userContext.fitnessExperience)
      }
    }
  }, [program, userContext.existingGoal, userContext.fitnessExperience])

  const saveProgramState = useCallback(async (patch) => {
    setSaving(true)
    try {
      const mergedLocal = {
        ...(program || {}),
        ...patch,
        onboarding: patch.onboarding ? { ...(program?.onboarding || {}), ...patch.onboarding } : (program?.onboarding || {}),
        dailyCheckins: patch.dailyCheckins ? { ...(program?.dailyCheckins || {}), ...patch.dailyCheckins } : (program?.dailyCheckins || {}),
        dailyPlans: patch.dailyPlans ? { ...(program?.dailyPlans || {}), ...patch.dailyPlans } : (program?.dailyPlans || {}),
        completedDays: patch.completedDays ? { ...(program?.completedDays || {}), ...patch.completedDays } : (program?.completedDays || {})
      }

      let finalProg = mergedLocal
      if (user) {
        const res = await api('/api/fat-loss/program', {
          method: 'POST',
          body: JSON.stringify(patch)
        })
        if (res?.ok && res.program) finalProg = res.program
      }
      setProgram(finalProg)
      setFatLossProgram(finalProg)
      return finalProg
    } finally {
      setSaving(false)
    }
  }, [program, user, setFatLossProgram])

  const programDay = useMemo(() => {
    if (!program?.programStartDate) return 1
    return Math.max(1, Math.min(30, diffDaysISO(program.programStartDate, today) + 1))
  }, [program?.programStartDate, today])

  const dashboard = useMemo(() => buildProgramDashboard({
    program: program || {},
    unifiedWeightLogs: userContext.weightHistory,
    todayDate: today
  }), [program, userContext.weightHistory, today])

  const targetSummary = useMemo(() => calculate30DayTarget({
    startingWeightKg: program?.startingWeightKg ?? userContext.latestWeight,
    currentWeightKg: userContext.latestWeight,
    heightCm: program?.onboarding?.heightCm ?? userContext.heightCm,
    age: userContext.age,
    sex: userContext.sex || 'male',
    goal: program?.onboarding?.goal || goalChoice,
    level: program?.onboarding?.level || levelChoice,
    daysPerWeek: program?.onboarding?.daysPerWeek || daysPerWeekChoice,
    daysCompleted: dashboard.totals.completedWorkoutsCount,
    programStartDate: program?.programStartDate || today,
    todayDate: today,
    customTargetKg: program?.customTargetKg
  }), [program, userContext, goalChoice, levelChoice, daysPerWeekChoice, dashboard.totals.completedWorkoutsCount, today])

  const recentAiSessions = useMemo(() => {
    const merged = [...(S?.aiWorkoutSessions || []), ...(aiHistory || [])]
    return merged.sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, 10)
  }, [S?.aiWorkoutSessions, aiHistory])

  const todayCheckin = program?.dailyCheckins?.[today] || null

  const todayPlan = useMemo(() => {
    if (!program) return null
    if (program.dailyPlans?.[today] && !editingRecoveryToday) {
      return program.dailyPlans[today]
    }
    return generateDailyWorkout({
      programDay,
      date: today,
      onboarding: program.onboarding || {},
      recoveryCheck: todayCheckin || { status: recFeeling, soreness: recSoreness, previousWorkout: recPrevious },
      completedDaysCount: dashboard.totals.completedWorkoutsCount,
      recentSessions: recentAiSessions,
      weightAnalysis: userContext.weightAnalysis,
      bodyFatEstimate: program.bodyFatEstimate || bfConfirmedObj,
      userContext
    })
  }, [program, today, editingRecoveryToday, programDay, todayCheckin, recFeeling, recSoreness, recPrevious, dashboard.totals.completedWorkoutsCount, recentAiSessions, userContext, bfConfirmedObj])

  const day30Report = useMemo(() => generateDay30Report({
    program: program || {},
    unifiedWeightLogs: userContext.weightHistory,
    todayDate: today
  }), [program, userContext.weightHistory, today])

  // Step 1 Validation
  const handleAdvanceFromStep1 = () => {
    if (!permissionGranted) {
      toast(t('Please confirm permission so we can read your IRONX profile and weight trend.'))
      return
    }
    if (userContext.missingWeight) {
      const w = Number(missingWeightInput)
      if (!w || w < 20 || w > 400) {
        toast(t('Enter your current weight (20–400 kg).'))
        return
      }
    }
    if (userContext.missingHeight) {
      const h = Number(missingHeightInput)
      if (!h || h < 50 || h > 260) {
        toast(t('Enter your height (50–260 cm).'))
        return
      }
    }
    setOnboardStep(2)
  }

  // Finalize 4-step Onboarding -> create plan + save initial recovery check-in + show Today's Workout!
  const handleCompleteOnboarding = async () => {
    const enteredW = Number(missingWeightInput)
    const enteredH = Number(missingHeightInput)
    const startWeight = userContext.missingWeight ? Math.round(enteredW * 100) / 100 : userContext.latestWeight
    const heightToUse = userContext.missingHeight ? Math.round(enteredH) : userContext.heightCm

    if (userContext.missingWeight && startWeight && user) {
      await api('/api/nutrition/weight-logs', {
        method: 'POST',
        body: JSON.stringify({ date: today, weight_kg: startWeight, notes: 'Initial baseline from 30-Day Coach' })
      }).catch(() => {})
      const loadW = await api('/api/nutrition/weight-logs?limit=90').catch(() => null)
      if (loadW?.ok) setBackendWeightLogs(loadW.logs || [])
    }

    const nowIso = new Date().toISOString()
    const onboardingObj = {
      goal: goalChoice,
      level: levelChoice,
      daysPerWeek: Number(daysPerWeekChoice) || 4,
      minutesPerDay: Number(minutesPerDayChoice) || 20,
      limitations: limitationsInput.trim(),
      equipment: equipmentChoice,
      heightCm: heightToUse,
      profilePermissionGranted: true,
      completedAt: nowIso
    }
    const checkinObj = {
      date: today,
      status: recFeeling,
      soreness: recSoreness,
      previousWorkout: recPrevious,
      updatedAt: nowIso
    }
    const firstPlan = generateDailyWorkout({
      programDay: 1,
      date: today,
      onboarding: onboardingObj,
      recoveryCheck: checkinObj,
      completedDaysCount: 0,
      recentSessions: recentAiSessions,
      weightAnalysis: userContext.weightAnalysis,
      bodyFatEstimate: bfConfirmedObj,
      userContext
    })

    const payload = {
      programStartDate: today,
      durationDays: 30,
      startingWeightKg: startWeight,
      onboarding: onboardingObj,
      bodyFatEstimate: bfConfirmedObj,
      bodyFatHistory: bfConfirmedObj ? [bfConfirmedObj] : [],
      dailyCheckins: { [today]: checkinObj },
      dailyPlans: { [today]: firstPlan }
    }

    await saveProgramState(payload)
    setActiveView('today')
    toast(t("Today's personalized workout is ready!"))
  }

  const handleSaveDailyRecovery = async () => {
    const checkinObj = {
      date: today,
      status: recFeeling,
      soreness: recSoreness,
      previousWorkout: recPrevious,
      updatedAt: new Date().toISOString()
    }
    const generated = generateDailyWorkout({
      programDay,
      date: today,
      onboarding: program?.onboarding || {},
      recoveryCheck: checkinObj,
      completedDaysCount: dashboard.totals.completedWorkoutsCount,
      recentSessions: recentAiSessions,
      weightAnalysis: userContext.weightAnalysis,
      bodyFatEstimate: program?.bodyFatEstimate || bfConfirmedObj,
      userContext
    })
    await saveProgramState({
      dailyCheckins: { [today]: checkinObj },
      dailyPlans: { [today]: generated }
    })
    setEditingRecoveryToday(false)
    toast(t("Updated today's workout."))
  }

  const handleUpdateBodyFatEstimate = async (selectedObj) => {
    const estimate = {
      rangeLabel: selectedObj.label,
      percentageValue: selectedObj.value,
      estimatedAt: today,
      source: 'male_bodyfat_comparison_chart',
      isApproximate: true
    }
    const history = Array.isArray(program?.bodyFatHistory) ? [...program.bodyFatHistory, estimate] : [estimate]
    await saveProgramState({
      bodyFatEstimate: estimate,
      bodyFatHistory: history
    })
    setBfConfirmedObj(estimate)
    setShowBodyFatUpdater(false)
    toast(t('Updated visual body-fat reference to {0}.', selectedObj.label))
  }

  const handleQuickLogWeight = async () => {
    const w = Number(quickWeightInput)
    if (!w || w < 20 || w > 400) {
      toast(t('Enter a weight between 20 and 400 kg.'))
      return
    }
    setLoggingWeight(true)
    try {
      if (user) {
        const res = await api('/api/nutrition/weight-logs', {
          method: 'POST',
          body: JSON.stringify({ date: today, weight_kg: w, notes: 'Daily Weight Log' })
        })
        if (res?.ok) {
          const histRes = await api('/api/nutrition/weight-logs?limit=90').catch(() => null)
          if (histRes?.ok) setBackendWeightLogs(histRes.logs || [])
        }
      }
      setQuickWeightInput('')
      toast(t('Logged {0} kg for today.', w))
    } finally {
      setLoggingWeight(false)
    }
  }

  const recordCoachExerciseCompletion = async (savedSession, coachExItem) => {
    if (!program || !savedSession) return
    const existingDay = program.completedDays?.[today] || {
      date: today,
      dayNumber: programDay,
      exercises: [],
      sessionIds: [],
      totalSets: 0,
      totalReps: 0,
      durationSec: 0
    }
    const nextExercises = Array.isArray(existingDay.exercises) ? [...existingDay.exercises] : []
    const exName = coachExItem?.name || savedSession.exercise_name
    if (!nextExercises.includes(exName)) nextExercises.push(exName)

    const nextIds = Array.isArray(existingDay.sessionIds) ? [...existingDay.sessionIds] : []
    if (!nextIds.includes(savedSession.id)) nextIds.push(savedSession.id)

    await saveProgramState({
      completedDays: {
        [today]: {
          ...existingDay,
          exercises: nextExercises,
          sessionIds: nextIds,
          totalSets: (Number(existingDay.totalSets) || 0) + (Number(savedSession.set_count) || 0),
          totalReps: (Number(existingDay.totalReps) || 0) + (Number(savedSession.total_completed_reps) || 0),
          durationSec: (Number(existingDay.durationSec) || 0) + (Number(savedSession.total_duration_sec) || 0),
          completedAt: new Date().toISOString()
        }
      }
    })
    if (onAiSessionSaved) onAiSessionSaved()
  }

  const handleCompleteRestDay = async () => {
    await saveProgramState({
      completedDays: {
        [today]: {
          date: today,
          dayNumber: programDay,
          isRestAcknowledged: true,
          exercises: [],
          totalSets: 0,
          totalReps: 0,
          durationSec: 0,
          completedAt: new Date().toISOString()
        }
      }
    })
    toast(t('Recovery day saved!'))
  }

  const handleSaveSettings = async () => {
    const val = customTargetDraft === '' ? null : Number(customTargetDraft)
    if (val != null && (isNaN(val) || val < 30 || val > 350)) {
      toast(t('Enter a valid target weight between 30 and 350 kg.'))
      return
    }
    await saveProgramState({
      customTargetKg: val,
      onboarding: {
        goal: goalChoice,
        level: levelChoice,
        daysPerWeek: Number(daysPerWeekChoice) || 4,
        minutesPerDay: Number(minutesPerDayChoice) || 20,
        limitations: limitationsInput.trim(),
        equipment: equipmentChoice
      }
    })
    setActiveView('today')
    toast(t('Settings updated.'))
  }

  const handleResetProgram = async () => {
    if (user) {
      await api('/api/fat-loss/reset', { method: 'POST', body: '{}' }).catch(() => {})
    }
    setProgram(null)
    setFatLossProgram(null)
    setOnboardStep(1)
    setActiveView('today')
    toast(t('30-Day program restarted. Weight logs and profile preserved.'))
  }

  const launchCoachExercise = (startIdx = 0) => {
    if (!todayPlan?.exercises?.length) return
    const targetEx = todayPlan.exercises[startIdx] || todayPlan.exercises[0]
    aiCameraWorkoutSheet(
      targetEx.exerciseId,
      recordCoachExerciseCompletion,
      {
        dayNumber: programDay,
        dayHeader: todayPlan.header,
        exercises: todayPlan.exercises,
        startIndex: startIdx
      }
    )
  }

  // ==================== STREAMLINED 4-STEP BEGINNER ONBOARDING ====================
  if (!program) {
    const stepTitles = [
      'Your Info & Goal',
      'Body Fat Reference',
      'Fitness & Time',
      'Daily Check-In'
    ]

    return (
      <section aria-label={t("Let's Build Your 30-Day Fat-Loss Plan")} style={{ ...cardStyle, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Clean Progress Indicator */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: '#A1A1AA', fontWeight: 700 }}>
            <span>{t('Step {0} of 4', onboardStep)} · {t(stepTitles[onboardStep - 1])}</span>
            <span>{onboardStep * 25}%</span>
          </div>
          <div style={{ height: 5, borderRadius: 9999, background: '#111114', marginTop: 6, overflow: 'hidden' }}>
            <div style={{ width: `${onboardStep * 25}%`, height: '100%', background: '#FFFFFF', transition: 'width 0.25s ease' }} />
          </div>
        </div>

        {/* STEP 1: Profile & Simple 30-Day Goal */}
        {onboardStep === 1 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 900, color: '#FFFFFF' }}>
                {t("Let's Build Your 30-Day Fat-Loss Plan")}
              </h2>
              <p style={{ margin: '5px 0 0', fontSize: 13, color: '#D4D4D8', lineHeight: 1.45 }}>
                {t("We'll start gently at beginner level and adjust automatically to how your body recovers.")}
              </p>
            </div>

            <div style={subCardStyle}>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 8 }}>
                {t('Your Profile Info')}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, fontSize: 13 }}>
                <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
                  <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Weight')}</span>
                  <strong style={{ color: '#FFFFFF' }}>{userContext.latestWeight != null ? `${userContext.latestWeight} kg` : t('Needed')}</strong>
                </div>
                <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
                  <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Height')}</span>
                  <strong style={{ color: '#FFFFFF' }}>{userContext.heightCm ? `${userContext.heightCm} cm` : t('Needed')}</strong>
                </div>
                <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
                  <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Age & Sex')}</span>
                  <strong style={{ color: '#FFFFFF', textTransform: 'capitalize' }}>
                    {userContext.age ? `${userContext.age} yrs` : '—'} · {userContext.sex || '—'}
                  </strong>
                </div>
                <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
                  <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('30-Day Est. Target')}</span>
                  <strong style={{ color: '#FFFFFF' }}>
                    {targetSummary.hasBaseline ? `${targetSummary.targetMinKg}–${targetSummary.targetMaxKg} kg` : t('After baseline')}
                  </strong>
                </div>
              </div>

              {(userContext.missingWeight || userContext.missingHeight) && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginTop: 12 }}>
                  {userContext.missingWeight && (
                    <label style={{ fontSize: 12, color: '#E4E4E7' }}>
                      {t('Enter Weight (kg)')}
                      <input type="number" step="0.1" placeholder="e.g. 80.0" value={missingWeightInput} onChange={e => setMissingWeightInput(e.target.value)} style={inputStyle} />
                    </label>
                  )}
                  {userContext.missingHeight && (
                    <label style={{ fontSize: 12, color: '#E4E4E7' }}>
                      {t('Enter Height (cm)')}
                      <input type="number" placeholder="e.g. 175" value={missingHeightInput} onChange={e => setMissingHeightInput(e.target.value)} style={inputStyle} />
                    </label>
                  )}
                </div>
              )}

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 12, color: '#D4D4D8', cursor: 'pointer' }}>
                <input type="checkbox" checked={permissionGranted} onChange={e => setPermissionGranted(e.target.checked)} />
                <span>{t('Use my IRONX profile and weight logs to personalize workouts')}</span>
              </label>
            </div>

            <Button variant="acc" onClick={handleAdvanceFromStep1} style={{ width: '100%', padding: '13px 16px', fontSize: 15, fontWeight: 800 }}>
              {t('Continue')} →
            </Button>
          </div>
        )}

        {/* STEP 2: Uploaded Male Body Fat Comparison Chart (Exact 8 Levels) */}
        {onboardStep === 2 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 19, fontWeight: 900, color: '#FFFFFF' }}>
                {t('Body Fat Reference')}
              </h2>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: '#A1A1AA' }}>
                {t('Visual estimate only — not a medical or scientific measurement.')}
              </p>
            </div>

            <MaleBodyFatChartPicture />

            <div>
              <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF', marginBottom: 8 }}>
                {t('Which body type looks closest to your current physique?')}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                {BODY_FAT_CHART_LEVELS.map(opt => {
                  const selected = bfCandidate?.id === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setBfCandidate(opt)}
                      style={{
                        padding: '10px 6px',
                        borderRadius: 10,
                        background: selected ? '#FFFFFF' : '#242429',
                        color: selected ? '#09090B' : '#FFFFFF',
                        border: `1px solid ${selected ? '#FFFFFF' : '#303036'}`,
                        fontSize: 14,
                        fontWeight: 800
                      }}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {bfCandidate ? (
              <div style={{ ...subCardStyle, borderColor: '#FFFFFF', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF' }}>
                  {t('Your estimated body-fat reference is {0}. Is this the closest match?', bfCandidate.label)}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Button
                    variant="acc"
                    onClick={() => {
                      setBfConfirmedObj({
                        rangeLabel: bfCandidate.label,
                        percentageValue: bfCandidate.value,
                        estimatedAt: today,
                        source: 'male_bodyfat_comparison_chart',
                        isApproximate: true
                      })
                      setOnboardStep(3)
                    }}
                    style={{ flex: 2, fontWeight: 800 }}
                  >
                    {t('Confirm')}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => setBfCandidate(null)}
                    style={{ flex: 1 }}
                  >
                    {t('Change selection')}
                  </Button>
                </div>
              </div>
            ) : null}

            <div style={{ display: 'flex', gap: 8 }}>
              <Button variant="secondary" onClick={() => setOnboardStep(1)} style={{ flex: 1 }}>
                ← {t('Back')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setBfConfirmedObj(null)
                  setOnboardStep(3)
                }}
                style={{ flex: 1, color: '#D4D4D8' }}
              >
                {t('Skip for now')}
              </Button>
            </div>
          </div>
        )}

        {/* STEP 3: Short Fitness & Schedule Questionnaire */}
        {onboardStep === 3 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h2 style={{ margin: 0, fontSize: 19, fontWeight: 900, color: '#FFFFFF' }}>
              {t('Tell Us About Your Routine')}
            </h2>

            <div style={{ ...subCardStyle, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#D4D4D8', marginBottom: 6 }}>{t('Main Goal')}</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {[{ id: 'fat_loss', label: 'Fat Loss' }, { id: 'lean_fit', label: 'Lean & Fit' }].map(g => (
                    <button key={g.id} type="button" onClick={() => setGoalChoice(g.id)} style={{ padding: '11px', borderRadius: 10, background: goalChoice === g.id ? '#FFFFFF' : '#18181C', color: goalChoice === g.id ? '#09090B' : '#FFFFFF', border: '1px solid #303036', fontSize: 13, fontWeight: 800 }}>
                      {t(g.label)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#D4D4D8', marginBottom: 6 }}>{t('Experience Level')}</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                  {[{ id: 'beginner', label: 'Beginner' }, { id: 'intermediate', label: 'Intermediate' }, { id: 'advanced', label: 'Advanced' }].map(l => (
                    <button key={l.id} type="button" onClick={() => setLevelChoice(l.id)} style={{ padding: '10px 6px', borderRadius: 10, background: levelChoice === l.id ? '#FFFFFF' : '#18181C', color: levelChoice === l.id ? '#09090B' : '#FFFFFF', border: '1px solid #303036', fontSize: 12, fontWeight: 800 }}>
                      {t(l.label)}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <label style={{ fontSize: 12, color: '#D4D4D8' }}>
                  {t('Days per week')}
                  <select value={daysPerWeekChoice} onChange={e => setDaysPerWeekChoice(Number(e.target.value))} style={inputStyle}>
                    {[2, 3, 4, 5, 6, 7].map(d => <option key={d} value={d}>{d} {t('days')}</option>)}
                  </select>
                </label>
                <label style={{ fontSize: 12, color: '#D4D4D8' }}>
                  {t('Minutes per day')}
                  <select value={minutesPerDayChoice} onChange={e => setMinutesPerDayChoice(Number(e.target.value))} style={inputStyle}>
                    {[10, 15, 20, 30, 45].map(m => <option key={m} value={m}>{m} {t('min')}</option>)}
                  </select>
                </label>
              </div>

              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#D4D4D8', marginBottom: 6 }}>{t('Equipment')}</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {[{ id: 'none', label: 'No Equipment' }, { id: 'basic_home', label: 'Mat / Chair' }].map(eq => (
                    <button key={eq.id} type="button" onClick={() => setEquipmentChoice(eq.id)} style={{ padding: '10px', borderRadius: 10, background: equipmentChoice === eq.id ? '#FFFFFF' : '#18181C', color: equipmentChoice === eq.id ? '#09090B' : '#FFFFFF', border: '1px solid #303036', fontSize: 12, fontWeight: 700 }}>
                      {t(eq.label)}
                    </button>
                  ))}
                </div>
              </div>

              <label style={{ fontSize: 12, color: '#D4D4D8' }}>
                {t('Any injuries or movements to avoid? (optional)')}
                <input type="text" placeholder={t('e.g. knee pain, lower back, no jumping')} value={limitationsInput} onChange={e => setLimitationsInput(e.target.value)} style={inputStyle} />
              </label>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <Button variant="secondary" onClick={() => setOnboardStep(2)} style={{ flex: 1 }}>← {t('Back')}</Button>
              <Button variant="acc" onClick={() => setOnboardStep(4)} style={{ flex: 2, fontWeight: 800 }}>{t('Continue')} →</Button>
            </div>
          </div>
        )}

        {/* STEP 4: Clean Daily Recovery Check */}
        {onboardStep === 4 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <RecoveryCheckCard
              feeling={recFeeling}
              onSelectFeeling={setRecFeeling}
              soreness={recSoreness}
              onSelectSoreness={setRecSoreness}
              previousWorkout={recPrevious}
              onSelectPreviousWorkout={setRecPrevious}
              onSubmit={handleCompleteOnboarding}
              saving={saving || loading}
              submitLabel="Get Today's Workout →"
            />
            <Button variant="ghost" onClick={() => setOnboardStep(3)} style={{ alignSelf: 'flex-start', color: '#A1A1AA' }}>
              ← {t('Back')}
            </Button>
          </div>
        )}
      </section>
    )
  }

  // ==================== CLEAN ACTIVE JOURNEY DASHBOARD ====================
  const inspectedDay = selectedDayInspect || dashboard.days[Math.min(29, programDay - 1)]

  return (
    <section aria-label={t('YOUR 30-DAY FAT-LOSS JOURNEY')} style={{ ...cardStyle, display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Clean Header Bar with Single Settings & Progress Buttons */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900, letterSpacing: '-0.01em', color: '#FFFFFF' }}>
              {t('YOUR 30-DAY FAT-LOSS JOURNEY')}
            </h2>
            <button
              type="button"
              onClick={() => setShowLearnMore(v => !v)}
              aria-label={t('Learn more about weight trends')}
              style={{ width: 22, height: 22, borderRadius: 9999, background: '#242429', border: '1px solid #303036', color: '#D4D4D8', fontSize: 11, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              i
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, background: '#111114', border: '1px solid #303036', borderRadius: 9999, padding: 3 }}>
          {[
            { id: 'today', label: 'Today' },
            { id: 'progress', label: 'Progress' },
            { id: 'settings', label: 'Settings' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveView(tab.id)}
              style={{
                padding: '5px 12px',
                borderRadius: 9999,
                fontSize: 11,
                fontWeight: activeView === tab.id ? 800 : 600,
                background: activeView === tab.id ? '#FFFFFF' : 'transparent',
                color: activeView === tab.id ? '#09090B' : '#A1A1AA',
                cursor: 'pointer'
              }}
            >
              {t(tab.label)}
            </button>
          ))}
        </div>
      </div>

      {/* Optional Calm Safety Info ("Learn More") — Tucked Away cleanly */}
      {showLearnMore && (
        <div style={{ background: '#111114', border: '1px solid #303036', borderRadius: 12, padding: '10px 12px', fontSize: 12, color: '#D4D4D8', lineHeight: 1.45 }}>
          <div>{t('Your weight can change daily because of water, sleep, and food. We track your overall trend instead.')}</div>
          <div style={{ color: '#9CA3AF', fontSize: 11, marginTop: 4 }}>{t('30-day target weights and visual body-fat selections are realistic guides, never guaranteed promises.')}</div>
        </div>
      )}

      {/* Clean Core Journey Metrics (Real User DB Values Only) */}
      {activeView === 'today' && (
        <div style={subCardStyle}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
            <div>
              <span style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', letterSpacing: '0.06em', display: 'block' }}>{t('STARTING WEIGHT')}</span>
              <strong style={{ fontSize: 17, color: '#FFFFFF' }}>
                {targetSummary.startingWeightKg != null ? `${targetSummary.startingWeightKg.toFixed(1)} kg` : '—'}
              </strong>
            </div>
            <div>
              <span style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', letterSpacing: '0.06em', display: 'block' }}>{t('CURRENT WEIGHT')}</span>
              <strong style={{ fontSize: 17, color: '#FFFFFF' }}>
                {targetSummary.currentWeightKg != null ? `${targetSummary.currentWeightKg.toFixed(1)} kg` : '—'}
              </strong>
            </div>
            <div>
              <span style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', letterSpacing: '0.06em', display: 'block' }}>{t('30-DAY TARGET')}</span>
              <strong style={{ fontSize: 15, color: '#FFFFFF' }}>
                {targetSummary.targetMinKg != null ? `${targetSummary.targetMinKg}–${targetSummary.targetMaxKg} kg` : t('Estimated range')}
              </strong>
            </div>
            <div>
              <span style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', letterSpacing: '0.06em', display: 'block' }}>
                {t('DAY {0} / 30', String(programDay).padStart(2, '0'))}
              </span>
              <strong style={{ fontSize: 15, color: '#FFFFFF' }}>
                {targetSummary.daysRemaining} {t('days left')}
              </strong>
            </div>
          </div>

          <div style={{ height: 6, borderRadius: 9999, background: '#111114', overflow: 'hidden', marginTop: 12 }}>
            <div style={{ width: `${targetSummary.progressPct}%`, height: '100%', background: '#FFFFFF', transition: 'width 0.3s ease' }} />
          </div>

          {/* Expandable Extra Details */}
          <div style={{ marginTop: 10 }}>
            <button
              type="button"
              onClick={() => setShowMoreDetails(v => !v)}
              style={{ fontSize: 11, fontWeight: 700, color: '#D4D4D8', background: 'transparent', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <span>{showMoreDetails ? t('Hide Details') : t('More Details')}</span>
              <Icon name={showMoreDetails ? 'chevronUp' : 'chevronDown'} size={12} />
            </button>

            {showMoreDetails && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, marginTop: 8, fontSize: 12 }}>
                <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '8px 10px' }}>
                  <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Weekly Avg Weight')}</span>
                  <strong style={{ color: '#FFFFFF' }}>
                    {userContext.weightAnalysis.currentWeekAvgKg != null ? `${userContext.weightAnalysis.currentWeekAvgKg} kg` : '—'}
                  </strong>
                </div>
                <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '8px 10px' }}>
                  <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Est. Body-Fat Ref')}</span>
                  <strong style={{ color: '#FFFFFF' }}>
                    {program.bodyFatEstimate?.rangeLabel ? `${program.bodyFatEstimate.rangeLabel} (approx.)` : t('Skipped')}
                  </strong>
                </div>
                <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '8px 10px' }}>
                  <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Consistency')}</span>
                  <strong style={{ color: '#FFFFFF' }}>{dashboard.indicators.consistency.value}</strong>
                </div>
                <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '8px 10px' }}>
                  <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Total Reps Logged')}</span>
                  <strong style={{ color: '#FFFFFF' }}>{dashboard.totals.totalRepsCompleted}</strong>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 1: TODAY'S RECOVERY & WORKOUT ==================== */}
      {activeView === 'today' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {(!todayCheckin || editingRecoveryToday) ? (
            <RecoveryCheckCard
              feeling={recFeeling}
              onSelectFeeling={setRecFeeling}
              soreness={recSoreness}
              onSelectSoreness={setRecSoreness}
              previousWorkout={recPrevious}
              onSelectPreviousWorkout={setRecPrevious}
              onSubmit={handleSaveDailyRecovery}
              saving={saving}
              submitLabel="Show Today's Workout"
              onCancel={todayCheckin ? () => setEditingRecoveryToday(false) : null}
            />
          ) : (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#111114', border: '1px solid #303036', borderRadius: 10, padding: '9px 12px', fontSize: 12 }}>
              <span style={{ color: '#D4D4D8' }}>
                {t("Today's Check-in")}: <strong style={{ color: '#FFFFFF', textTransform: 'capitalize' }}>{todayCheckin.status?.replace('_', ' ')}</strong>
              </span>
              <button type="button" onClick={() => setEditingRecoveryToday(true)} style={{ color: '#FFFFFF', textDecoration: 'underline', background: 'transparent', fontSize: 11 }}>
                {t('Update')}
              </button>
            </div>
          )}

          {/* TODAY'S WORKOUT CARD */}
          {todayPlan && (!editingRecoveryToday) && (
            <div style={subCardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 900, color: '#FFFFFF', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                    {t("TODAY'S WORKOUT")}
                  </div>
                  <div style={{ fontSize: 12, color: '#A1A1AA', marginTop: 2 }}>
                    {todayPlan.isRestDay
                      ? t('Recovery Focus')
                      : `~${todayPlan.estimatedMinutes} min · ${t('Rest')}: ${todayPlan.restSec}s ${t('between sets & exercises')}`}
                  </div>
                </div>
              </div>

              {todayPlan.medicalNotice && (
                <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', borderRadius: 10, padding: '10px 12px', fontSize: 12, color: '#FCA5A5', marginBottom: 10 }}>
                  {todayPlan.medicalNotice}
                </div>
              )}

              {todayPlan.isRestDay ? (
                <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 12, padding: '14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontSize: 13, color: '#E4E4E7', lineHeight: 1.45 }}>{todayPlan.adaptationReason}</div>
                  <Button variant="secondary" onClick={handleCompleteRestDay} disabled={saving}>
                    {t('Log Recovery Day')}
                  </Button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {todayPlan.exercises.map((ex, idx) => (
                    <div
                      key={ex.exerciseId}
                      style={{
                        background: '#18181C',
                        border: '1px solid #303036',
                        borderRadius: 12,
                        padding: '10px 12px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <BeginnerExerciseThumb exerciseId={ex.exerciseId} size={56} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 15, fontWeight: 800, color: '#FFFFFF' }}>
                            {idx + 1}. {t(ex.name)}
                          </div>
                          <div style={{ fontSize: 13, color: '#D4D4D8', marginTop: 2 }}>
                            {ex.mode === 'hold'
                              ? `${ex.targetSets} × ${ex.targetDurationSec}s hold`
                              : `${ex.targetSets} × ${ex.targetReps}`}
                            {ex.variation ? ` · ${ex.variation}` : ''}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <Button
                          variant="secondary"
                          size="small"
                          onClick={() => setDemoModalExercise(ex)}
                        >
                          <Icon name="play" size={12} /> {t('Watch Demo')}
                        </Button>
                        <Button
                          variant="secondary"
                          size="small"
                          onClick={() => launchCoachExercise(idx)}
                        >
                          <Icon name="camera" size={12} /> {t('Start Exercise')}
                        </Button>
                      </div>
                    </div>
                  ))}

                  <Button
                    variant="acc"
                    onClick={() => launchCoachExercise(0)}
                    style={{ width: '100%', padding: '14px 16px', fontSize: 15, fontWeight: 900, marginTop: 4 }}
                  >
                    <Icon name="camera" size={16} /> {t("START TODAY'S WORKOUT")}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: SIMPLE PROGRESS ==================== */}
      {activeView === 'progress' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
            <div style={subCardStyle}>
              <span style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>{t('Weight Trend')}</span>
              <strong style={{ display: 'block', fontSize: 15, color: '#FFFFFF', marginTop: 4 }}>{dashboard.indicators.weightTrend.value}</strong>
            </div>
            <div style={subCardStyle}>
              <span style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>{t('Workouts Done')}</span>
              <strong style={{ display: 'block', fontSize: 15, color: '#FFFFFF', marginTop: 4 }}>{dashboard.totals.completedWorkoutsCount} / 30</strong>
            </div>
            <div style={subCardStyle}>
              <span style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>{t('Exercise Improvement')}</span>
              <strong style={{ display: 'block', fontSize: 14, color: '#FFFFFF', marginTop: 4 }}>{dashboard.indicators.performance.value}</strong>
            </div>
            <div style={subCardStyle}>
              <span style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>{t('Body-Fat Ref (Est.)')}</span>
              <strong style={{ display: 'block', fontSize: 15, color: '#FFFFFF', marginTop: 4 }}>
                {program.bodyFatEstimate?.rangeLabel || t('Not set')}
              </strong>
              <button type="button" onClick={() => setShowBodyFatUpdater(v => !v)} style={{ marginTop: 4, fontSize: 11, color: '#D4D4D8', textDecoration: 'underline', background: 'transparent' }}>
                {t('Update')}
              </button>
            </div>
          </div>

          {showBodyFatUpdater && (
            <div style={{ ...subCardStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <MaleBodyFatChartPicture />
              <div style={{ fontSize: 12, fontWeight: 700, color: '#FFFFFF' }}>{t('Select your updated closest match (approx.):')}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                {BODY_FAT_CHART_LEVELS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleUpdateBodyFatEstimate(opt)}
                    style={{
                      padding: '8px 6px',
                      borderRadius: 9,
                      background: program.bodyFatEstimate?.rangeLabel === opt.label ? '#FFFFFF' : '#18181C',
                      color: program.bodyFatEstimate?.rangeLabel === opt.label ? '#09090B' : '#FFFFFF',
                      border: '1px solid #303036',
                      fontSize: 12,
                      fontWeight: 800
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Single Weight Chart + Quick Log */}
          <div style={{ ...subCardStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 13, color: '#FFFFFF' }}>{t('Weight Progress')}</strong>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="number"
                  step="0.1"
                  placeholder={t('Today kg')}
                  value={quickWeightInput}
                  onChange={e => setQuickWeightInput(e.target.value)}
                  style={{ ...inputStyle, width: 92, marginTop: 0, padding: '6px 8px' }}
                />
                <Button size="small" variant="secondary" onClick={handleQuickLogWeight} disabled={loggingWeight}>
                  {t('Log')}
                </Button>
              </div>
            </div>
            <WeightTrendSvg points={userContext.weightAnalysis.chartPoints} />
          </div>

          {/* Detailed Progress Drawer (Optional so Progress stays simple!) */}
          <Button variant="secondary" onClick={() => setShowDetailedCalendar(v => !v)} style={{ width: '100%' }}>
            {showDetailedCalendar ? t('Hide Day-by-Day & Day 30 Report') : t('Open Detailed 30-Day Report')}
          </Button>

          {showDetailedCalendar && (
            <div style={{ ...subCardStyle, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 5 }}>
                {dashboard.days.map(d => (
                  <button
                    key={d.dayNumber}
                    type="button"
                    onClick={() => setSelectedDayInspect(d)}
                    style={{
                      padding: '6px 4px',
                      borderRadius: 8,
                      background: d.status === 'completed' ? '#FFFFFF' : '#18181C',
                      color: d.status === 'completed' ? '#09090B' : '#FFFFFF',
                      border: `1px solid ${inspectedDay?.dayNumber === d.dayNumber ? '#FFFFFF' : '#303036'}`,
                      fontSize: 11,
                      fontWeight: 700
                    }}
                  >
                    D{d.dayNumber}
                  </button>
                ))}
              </div>
              {inspectedDay && (
                <div style={{ fontSize: 12, color: '#D4D4D8', background: '#18181C', borderRadius: 9, padding: '9px 11px' }}>
                  <strong>Day {inspectedDay.dayNumber} ({inspectedDay.date}):</strong> {inspectedDay.completedExercises.length > 0 ? inspectedDay.completedExercises.join(', ') : inspectedDay.status}
                </div>
              )}

              {/* Day 30 Summary Card */}
              <div style={{ background: '#111114', border: '1px solid #303036', borderRadius: 11, padding: '12px', fontSize: 12, color: '#D4D4D8', display: 'flex', flexDirection: 'column', gap: 5 }}>
                <strong style={{ color: '#FFFFFF' }}>{t('Day 30 Summary')}</strong>
                <div>{t('Start → Latest Weight')}: <strong>{day30Report.measured.startingWeightKg}</strong> → <strong>{day30Report.measured.latestWeightKg}</strong></div>
                <div>{t('Weekly Avg Change')}: <strong>{day30Report.measured.weeklyAverageWeightChangeKg}</strong></div>
                <div>{t('Workouts Completed')}: <strong>{day30Report.measured.totalWorkoutDaysCompleted}</strong> ({day30Report.measured.consistencyPct})</div>
                <div>{t('Self-Reported BF Est.')}: <strong>{day30Report.estimates.startingBodyFatEstimate} → {day30Report.estimates.latestBodyFatEstimate}</strong></div>
                <div>{t('Next Phase Suggestion')}: {day30Report.estimates.recommendedNextPhase}</div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: SINGLE SETTINGS SCREEN ==================== */}
      {activeView === 'settings' && (
        <div style={{ ...subCardStyle, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 900, color: '#FFFFFF' }}>{t('Coach Settings')}</h3>

          <label style={{ fontSize: 12, color: '#D4D4D8' }}>
            {t('Custom 30-Day Target Weight (kg, leave blank for automatic estimate)')}
            <input type="number" step="0.1" value={customTargetDraft} onChange={e => setCustomTargetDraft(e.target.value)} placeholder="e.g. 76.0" style={inputStyle} />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ fontSize: 12, color: '#D4D4D8' }}>
              {t('Goal')}
              <select value={goalChoice} onChange={e => setGoalChoice(e.target.value)} style={inputStyle}>
                <option value="fat_loss">{t('Fat Loss')}</option>
                <option value="lean_fit">{t('Lean & Fit')}</option>
              </select>
            </label>
            <label style={{ fontSize: 12, color: '#D4D4D8' }}>
              {t('Level')}
              <select value={levelChoice} onChange={e => setLevelChoice(e.target.value)} style={inputStyle}>
                <option value="beginner">{t('Beginner')}</option>
                <option value="intermediate">{t('Intermediate')}</option>
                <option value="advanced">{t('Advanced')}</option>
              </select>
            </label>
            <label style={{ fontSize: 12, color: '#D4D4D8' }}>
              {t('Days / Week')}
              <select value={daysPerWeekChoice} onChange={e => setDaysPerWeekChoice(Number(e.target.value))} style={inputStyle}>
                {[2, 3, 4, 5, 6, 7].map(d => <option key={d} value={d}>{d} {t('days')}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12, color: '#D4D4D8' }}>
              {t('Minutes / Day')}
              <select value={minutesPerDayChoice} onChange={e => setMinutesPerDayChoice(Number(e.target.value))} style={inputStyle}>
                {[10, 15, 20, 30, 45].map(m => <option key={m} value={m}>{m} {t('min')}</option>)}
              </select>
            </label>
          </div>

          <label style={{ fontSize: 12, color: '#D4D4D8' }}>
            {t('Movements or joints to protect')}
            <input type="text" value={limitationsInput} onChange={e => setLimitationsInput(e.target.value)} placeholder="e.g. knee sensitivity" style={inputStyle} />
          </label>

          <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
            <Button variant="acc" onClick={handleSaveSettings} disabled={saving} style={{ flex: 2 }}>
              {saving ? t('Saving...') : t('Save Changes')}
            </Button>
            <Button variant="danger" onClick={handleResetProgram} style={{ flex: 1 }}>
              {t('Restart Plan')}
            </Button>
          </div>
        </div>
      )}

      {/* Single Selected Exercise Demonstration Modal */}
      <ExerciseDemoModal
        exercise={demoModalExercise}
        onClose={() => setDemoModalExercise(null)}
        onStartExercise={(ex) => {
          const idx = todayPlan?.exercises?.findIndex(x => x.exerciseId === ex.exerciseId) ?? 0
          launchCoachExercise(Math.max(0, idx))
        }}
      />
    </section>
  )
}
