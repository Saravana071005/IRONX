import { useState, useEffect, useMemo, useCallback } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { api } from '../lib/api.js'
import { todayISO } from '../lib/format.js'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'
import { aiCameraWorkoutSheet } from '../sheets.jsx'
import {
  BODY_FAT_RANGES,
  RECOVERY_STATUS_OPTIONS,
  extractExistingUserContext,
  analyzeWeightLogs,
  calculate30DayTarget,
  generateDailyWorkout,
  buildProgramDashboard,
  generateDay30Report,
  diffDaysISO
} from '../lib/fatLossCoach.js'

const cardStyle = {
  background: '#1C1C20',
  border: '1px solid #303036',
  borderRadius: 16,
  padding: '16px 18px'
}

const innerBoxStyle = {
  background: '#242429',
  border: '1px solid #303036',
  borderRadius: 12,
  padding: '12px 14px'
}

const inputStyle = {
  width: '100%',
  marginTop: 4,
  background: '#111114',
  border: '1px solid #303036',
  borderRadius: 9,
  padding: '9px 10px',
  color: '#FFFFFF',
  fontSize: 13,
  fontWeight: 700
}

/** Resize uploaded reference chart client-side so storage stays fast and under payload limits */
function resizeImageFileToDataUrl(file, maxWidth = 900, quality = 0.8) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type?.startsWith('image/')) {
      reject(new Error('Please choose a valid image file (PNG/JPG/WEBP).'))
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        try {
          const scale = img.width > maxWidth ? maxWidth / img.width : 1
          const w = Math.max(1, Math.round(img.width * scale))
          const h = Math.max(1, Math.round(img.height * scale))
          const canvas = document.createElement('canvas')
          canvas.width = w
          canvas.height = h
          const ctx = canvas.getContext('2d')
          ctx.drawImage(img, 0, 0, w, h)
          resolve(canvas.toDataURL('image/jpeg', quality))
        } catch (err) {
          reject(err)
        }
      }
      img.onerror = () => reject(new Error('Could not decode uploaded chart image.'))
      img.src = reader.result
    }
    reader.onerror = () => reject(new Error('Failed reading selected file.'))
    reader.readAsDataURL(file)
  })
}

function WeightTrendSvg({ points = [] }) {
  if (!points || points.length === 0) {
    return (
      <div style={{ ...innerBoxStyle, textAlign: 'center', color: '#9CA3AF', fontSize: 12, padding: '20px 12px' }}>
        {t('No daily weight entries yet. Add your weight in Health Log or below to chart weekly averages.')}
      </div>
    )
  }

  const W = 420
  const H = 140
  const PAD_X = 24
  const PAD_Y = 18

  const allVals = points.flatMap(p => [p.weightKg, p.weeklyAvgKg]).filter(v => Number.isFinite(v))
  const minVal = Math.min(...allVals) - 0.8
  const maxVal = Math.max(...allVals) + 0.8
  const span = Math.max(1, maxVal - minVal)

  const xFor = idx => points.length === 1
    ? W / 2
    : PAD_X + (idx / (points.length - 1)) * (W - PAD_X * 2)
  const yFor = v => H - PAD_Y - ((v - minVal) / span) * (H - PAD_Y * 2)

  const dailyPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.weightKg).toFixed(1)}`).join(' ')
  const avgPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(p.weeklyAvgKg).toFixed(1)}`).join(' ')

  return (
    <div style={{ background: '#111114', border: '1px solid #303036', borderRadius: 12, padding: '10px 12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10, color: '#A1A1AA', marginBottom: 6 }}>
        <span>{t('Daily Scale')} (●) · {t('7-Day Weekly Avg')} (—)</span>
        <span>{minVal.toFixed(1)} – {maxVal.toFixed(1)} kg</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="130" role="img" aria-label={t('Daily weight and weekly average trend chart')}>
        <line x1={PAD_X} y1={H - PAD_Y} x2={W - PAD_X} y2={H - PAD_Y} stroke="#27272A" strokeWidth="1" />
        <line x1={PAD_X} y1={PAD_Y} x2={W - PAD_X} y2={PAD_Y} stroke="#27272A" strokeDasharray="3 3" strokeWidth="1" />
        {points.length > 1 && (
          <path d={dailyPath} fill="none" stroke="#71717A" strokeWidth="1.5" strokeDasharray="3 3" />
        )}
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

  const [coachTab, setCoachTab] = useState('today') // 'today' | 'progress' | 'report'
  const [editingPrefs, setEditingPrefs] = useState(false)
  const [selectedDayInspect, setSelectedDayInspect] = useState(null)

  // Quick weigh-in input
  const [quickWeightInput, setQuickWeightInput] = useState('')
  const [loggingWeight, setLoggingWeight] = useState(false)

  // Custom 30-day target override
  const [editingTarget, setEditingTarget] = useState(false)
  const [customTargetDraft, setCustomTargetDraft] = useState('')

  // Onboarding / Preference Draft State
  const [permissionGranted, setPermissionGranted] = useState(true)
  const [missingWeightInput, setMissingWeightInput] = useState('')
  const [missingHeightInput, setMissingHeightInput] = useState('')
  const [goalChoice, setGoalChoice] = useState('fat_loss')
  const [levelChoice, setLevelChoice] = useState('beginner')
  const [daysPerWeekChoice, setDaysPerWeekChoice] = useState(4)
  const [minutesPerDayChoice, setMinutesPerDayChoice] = useState(20)
  const [limitationsInput, setLimitationsInput] = useState('')
  const [equipmentChoice, setEquipmentChoice] = useState('none')

  // Body Fat Reference state
  const [bfChartUrl, setBfChartUrl] = useState(null)
  const [bfSelectedRange, setBfSelectedRange] = useState('')
  const [bfConfirmed, setBfConfirmed] = useState(false)

  // Daily Recovery Check state
  const [recoveryEnergy, setRecoveryEnergy] = useState('moderate')
  const [recoverySoreness, setRecoverySoreness] = useState('mild')
  const [recoveryYesterday, setRecoveryYesterday] = useState(true)
  const [recoveryStatus, setRecoveryStatus] = useState('feeling_good')
  const [showRecoveryEditor, setShowRecoveryEditor] = useState(false)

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

  // Keep local state synchronized if store program updates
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

  // Pre-seed form fields from existing profile when onboarding or editing prefs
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
      setBfChartUrl(program.bodyFatChartDataUrl || null)
      setBfSelectedRange(program.bodyFatEstimate?.rangeLabel || '')
      setBfConfirmed(!!program.bodyFatEstimate?.rangeLabel)
      setCustomTargetDraft(program.customTargetKg ? String(program.customTargetKg) : '')
    } else if (userContext) {
      if (userContext.existingGoal === 'recomposition' || userContext.existingGoal === 'general_fitness') {
        setGoalChoice('lean_fit')
      }
      if (userContext.fitnessExperience && ['beginner', 'intermediate', 'advanced'].includes(userContext.fitnessExperience)) {
        setLevelChoice(userContext.fitnessExperience)
      }
    }
  }, [program, userContext.existingGoal, userContext.fitnessExperience])

  const effectiveSex = userContext.sex || 'male'
  const bfOptions = BODY_FAT_RANGES[effectiveSex] || BODY_FAT_RANGES.male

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

  const handleChartUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const dataUrl = await resizeImageFileToDataUrl(file, 900, 0.8)
      setBfChartUrl(dataUrl)
      setBfConfirmed(false)
      if (program) {
        await saveProgramState({ bodyFatChartDataUrl: dataUrl })
      }
      toast(t('Reference chart uploaded. Select the closest matching range below.'))
    } catch (err) {
      toast(err?.message || t('Unable to upload reference chart'))
    }
  }

  const handleSaveOnboarding = async () => {
    if (!permissionGranted) {
      toast(t('Please grant permission to use your profile & weight history for planning.'))
      return
    }

    const enteredWeight = Number(missingWeightInput)
    if (userContext.missingWeight && (!enteredWeight || enteredWeight < 20 || enteredWeight > 400)) {
      toast(t('Please enter a valid starting weight (20–400 kg).'))
      return
    }
    const enteredHeight = Number(missingHeightInput)
    if (userContext.missingHeight && (!enteredHeight || enteredHeight < 50 || enteredHeight > 260)) {
      toast(t('Please enter a valid height (50–260 cm).'))
      return
    }

    const startWeight = userContext.missingWeight ? Math.round(enteredWeight * 100) / 100 : userContext.latestWeight
    const heightToUse = userContext.missingHeight ? Math.round(enteredHeight) : userContext.heightCm

    // Save missing weight ONLY when user has no existing Daily Weight Log — never duplicate!
    if (userContext.missingWeight && startWeight && user) {
      await api('/api/nutrition/weight-logs', {
        method: 'POST',
        body: JSON.stringify({ date: today, weight_kg: startWeight, notes: 'Initial baseline from 30-Day Fat-Loss Coach' })
      }).catch(() => {})
      const loadW = await api('/api/nutrition/weight-logs?limit=90').catch(() => null)
      if (loadW?.ok) setBackendWeightLogs(loadW.logs || [])
    }

    const nowIso = new Date().toISOString()
    const bodyFatObj = bfSelectedRange && bfConfirmed ? {
      rangeLabel: bfSelectedRange,
      estimatedAt: nowIso.slice(0, 10),
      isApproximate: true
    } : (program?.bodyFatEstimate || null)

    const existingBfHistory = Array.isArray(program?.bodyFatHistory) ? program.bodyFatHistory : []
    const nextBfHistory = (bodyFatObj && (!existingBfHistory.length || existingBfHistory[existingBfHistory.length - 1]?.rangeLabel !== bodyFatObj.rangeLabel))
      ? [...existingBfHistory, bodyFatObj]
      : existingBfHistory

    const payload = {
      programStartDate: program?.programStartDate || today,
      durationDays: 30,
      startingWeightKg: program?.startingWeightKg ?? startWeight,
      onboarding: {
        goal: goalChoice,
        level: levelChoice,
        daysPerWeek: Number(daysPerWeekChoice) || 4,
        minutesPerDay: Number(minutesPerDayChoice) || 20,
        limitations: limitationsInput.trim(),
        equipment: equipmentChoice,
        heightCm: heightToUse,
        profilePermissionGranted: true,
        completedAt: program?.onboarding?.completedAt || nowIso
      },
      bodyFatChartDataUrl: bfChartUrl || program?.bodyFatChartDataUrl || null,
      bodyFatEstimate: bodyFatObj,
      bodyFatHistory: nextBfHistory
    }

    await saveProgramState(payload)
    setEditingPrefs(false)
    toast(program ? t('30-Day Coach preferences updated') : t('Your 30-Day Fat-Loss Plan is ready!'))
  }

  const handleConfirmBodyFatSelection = async () => {
    if (!bfSelectedRange) {
      toast(t('Select the closest matching body-fat range first.'))
      return
    }
    const nowDate = today
    const estimate = {
      rangeLabel: bfSelectedRange,
      estimatedAt: nowDate,
      isApproximate: true
    }
    setBfConfirmed(true)
    const history = Array.isArray(program?.bodyFatHistory) ? [...program.bodyFatHistory] : []
    history.push(estimate)
    await saveProgramState({
      bodyFatChartDataUrl: bfChartUrl,
      bodyFatEstimate: estimate,
      bodyFatHistory: history
    })
    toast(t('Saved self-reported body-fat estimate ({0})', bfSelectedRange))
  }

  const handleQuickLogWeight = async () => {
    const w = Number(quickWeightInput)
    if (!w || w < 20 || w > 400) {
      toast(t('Enter a valid weight between 20 and 400 kg.'))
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
      toast(t('Logged today\'s weight ({0} kg)', w))
    } finally {
      setLoggingWeight(false)
    }
  }

  // Computed analytics for active program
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
    sex: effectiveSex,
    goal: program?.onboarding?.goal || goalChoice,
    level: program?.onboarding?.level || levelChoice,
    daysPerWeek: program?.onboarding?.daysPerWeek || daysPerWeekChoice,
    daysCompleted: dashboard.totals.completedWorkoutsCount,
    programStartDate: program?.programStartDate || today,
    todayDate: today,
    customTargetKg: program?.customTargetKg
  }), [program, userContext, effectiveSex, goalChoice, levelChoice, daysPerWeekChoice, dashboard.totals.completedWorkoutsCount, today])

  const todayCheckin = program?.dailyCheckins?.[today] || null

  const recentAiSessions = useMemo(() => {
    const merged = [...(S?.aiWorkoutSessions || []), ...(aiHistory || [])]
    return merged.sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, 10)
  }, [S?.aiWorkoutSessions, aiHistory])

  const todayPlan = useMemo(() => {
    if (!program) return null
    if (program.dailyPlans?.[today] && !showRecoveryEditor) {
      return program.dailyPlans[today]
    }
    return generateDailyWorkout({
      programDay,
      date: today,
      onboarding: program.onboarding || {},
      recoveryCheck: todayCheckin || { status: recoveryStatus, energy: recoveryEnergy, soreness: recoverySoreness, completedYesterday: recoveryYesterday },
      completedDaysCount: dashboard.totals.completedWorkoutsCount,
      recentSessions: recentAiSessions,
      weightAnalysis: userContext.weightAnalysis
    })
  }, [program, today, showRecoveryEditor, programDay, todayCheckin, recoveryStatus, recoveryEnergy, recoverySoreness, recoveryYesterday, dashboard.totals.completedWorkoutsCount, recentAiSessions, userContext.weightAnalysis])

  const day30Report = useMemo(() => generateDay30Report({
    program: program || {},
    unifiedWeightLogs: userContext.weightHistory,
    todayDate: today
  }), [program, userContext.weightHistory, today])

  const handleSaveRecoveryCheckin = async () => {
    const checkinObj = {
      date: today,
      energy: recoveryEnergy,
      soreness: recoverySoreness,
      completedYesterday: recoveryYesterday,
      status: recoveryStatus,
      updatedAt: new Date().toISOString()
    }
    const generated = generateDailyWorkout({
      programDay,
      date: today,
      onboarding: program?.onboarding || {},
      recoveryCheck: checkinObj,
      completedDaysCount: dashboard.totals.completedWorkoutsCount,
      recentSessions: recentAiSessions,
      weightAnalysis: userContext.weightAnalysis
    })
    await saveProgramState({
      dailyCheckins: { [today]: checkinObj },
      dailyPlans: { [today]: generated }
    })
    setShowRecoveryEditor(false)
    toast(t('Updated today\'s adaptive workout based on recovery check-in.'))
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
    toast(t('Recovery day logged cleanly — rest supports fat-loss consistency.'))
  }

  const handleSaveCustomTarget = async () => {
    const val = customTargetDraft === '' ? null : Number(customTargetDraft)
    if (val != null && (isNaN(val) || val < 30 || val > 350)) {
      toast(t('Enter a valid target weight between 30 and 350 kg.'))
      return
    }
    await saveProgramState({ customTargetKg: val })
    setEditingTarget(false)
    toast(val ? t('Updated 30-day target estimate') : t('Restored automatic conservative target range'))
  }

  const handleResetProgram = async () => {
    if (user) {
      await api('/api/fat-loss/reset', { method: 'POST', body: '{}' }).catch(() => {})
    }
    setProgram(null)
    setFatLossProgram(null)
    setEditingPrefs(false)
    toast(t('30-Day Coach plan reset. Existing Weight Logs and Profile kept intact.'))
  }

  // ==================== ONBOARDING OR PREFERENCES EDITOR ====================
  if (!program || editingPrefs) {
    const previewTarget = calculate30DayTarget({
      startingWeightKg: userContext.missingWeight ? Number(missingWeightInput) : userContext.latestWeight,
      currentWeightKg: userContext.missingWeight ? Number(missingWeightInput) : userContext.latestWeight,
      heightCm: userContext.missingHeight ? Number(missingHeightInput) : userContext.heightCm,
      age: userContext.age,
      sex: effectiveSex,
      goal: goalChoice,
      level: levelChoice,
      daysPerWeek: daysPerWeekChoice
    })

    return (
      <section aria-label={t("Let's Build Your 30-Day Fat-Loss Plan")} style={{ ...cardStyle, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.1em', color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 4 }}>
              {t('30-DAY ADAPTIVE BEGINNER PROGRAM')}
            </div>
            <h2 style={{ margin: 0, fontSize: 19, fontWeight: 900, color: '#FFFFFF' }}>
              {t("Let's Build Your 30-Day Fat-Loss Plan")}
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: '#D4D4D8', lineHeight: 1.45 }}>
              {t('Your plan starts at beginner level and gradually adapts to your recovery, workout completion, and weekly average weight trend.')}
            </p>
          </div>
          {editingPrefs && (
            <Button variant="secondary" size="small" onClick={() => setEditingPrefs(false)}>
              {t('Cancel')}
            </Button>
          )}
        </div>

        {/* Retrieved Existing Profile & Weight Data */}
        <div style={innerBoxStyle}>
          <div style={{ fontSize: 11, fontWeight: 800, color: '#FFFFFF', textTransform: 'uppercase', marginBottom: 8 }}>
            {t('Existing IRONX Data Retrieved (No Re-Entry Needed)')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, fontSize: 12 }}>
            <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '8px 10px' }}>
              <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Latest Weight')}</span>
              <strong style={{ color: '#FFFFFF' }}>
                {userContext.latestWeight != null ? `${userContext.latestWeight} kg` : t('Missing — Enter below')}
              </strong>
              {userContext.latestWeightDate && <span style={{ fontSize: 10, color: '#9CA3AF', display: 'block' }}>{userContext.latestWeightDate}</span>}
            </div>
            <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '8px 10px' }}>
              <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Height')}</span>
              <strong style={{ color: '#FFFFFF' }}>
                {userContext.heightCm ? `${userContext.heightCm} cm` : t('Missing — Enter below')}
              </strong>
            </div>
            <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '8px 10px' }}>
              <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Age & Sex')}</span>
              <strong style={{ color: '#FFFFFF', textTransform: 'capitalize' }}>
                {userContext.age ? `${userContext.age} yrs` : t('Not set')} · {userContext.sex || t('Not set')}
              </strong>
            </div>
            <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '8px 10px' }}>
              <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Activity History')}</span>
              <strong style={{ color: '#FFFFFF' }}>
                {userContext.workoutCount} {t('workouts')} · {userContext.cardioCount} {t('cardio')}
              </strong>
              <span style={{ fontSize: 10, color: '#9CA3AF', display: 'block' }}>
                {userContext.weightHistory.length} {t('weight entries')}
              </span>
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 10, fontSize: 12, color: '#D4D4D8', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={permissionGranted}
              onChange={e => setPermissionGranted(e.target.checked)}
              style={{ marginTop: 2 }}
            />
            <span>{t('I give permission to use my existing IRONX profile and Daily Weight Log history to personalize my 30-day plan.')}</span>
          </label>
        </div>

        {/* Ask ONLY for missing weight or height */}
        {(userContext.missingWeight || userContext.missingHeight) && (
          <div style={{ ...innerBoxStyle, borderColor: '#52525B' }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: '#FFFFFF', textTransform: 'uppercase', marginBottom: 8 }}>
              {t('Missing Baseline Details')}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
              {userContext.missingWeight && (
                <label style={{ fontSize: 12, color: '#D4D4D8' }}>
                  {t('Current Weight (kg)')}
                  <input
                    type="number"
                    step="0.1"
                    min="20"
                    max="400"
                    placeholder="e.g. 74.5"
                    value={missingWeightInput}
                    onChange={e => setMissingWeightInput(e.target.value)}
                    style={inputStyle}
                  />
                </label>
              )}
              {userContext.missingHeight && (
                <label style={{ fontSize: 12, color: '#D4D4D8' }}>
                  {t('Height (cm)')}
                  <input
                    type="number"
                    min="50"
                    max="260"
                    placeholder="e.g. 173"
                    value={missingHeightInput}
                    onChange={e => setMissingHeightInput(e.target.value)}
                    style={inputStyle}
                  />
                </label>
              )}
            </div>
          </div>
        )}

        {/* Onboarding Questionnaire */}
        <div style={{ ...innerBoxStyle, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#A1A1AA', marginBottom: 6 }}>{t('Main Goal')}</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                {[
                  { id: 'fat_loss', label: 'Fat Loss' },
                  { id: 'lean_fit', label: 'Lean & Fit' }
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setGoalChoice(opt.id)}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 9,
                      background: goalChoice === opt.id ? '#FFFFFF' : '#18181C',
                      color: goalChoice === opt.id ? '#09090B' : '#D4D4D8',
                      border: '1px solid #303036',
                      fontSize: 12,
                      fontWeight: 700
                    }}
                  >
                    {t(opt.label)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#A1A1AA', marginBottom: 6 }}>{t('Current Fitness Level')}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                {[
                  { id: 'beginner', label: 'Beginner' },
                  { id: 'intermediate', label: 'Intermediate' },
                  { id: 'advanced', label: 'Advanced' }
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLevelChoice(opt.id)}
                    style={{
                      padding: '8px 6px',
                      borderRadius: 9,
                      background: levelChoice === opt.id ? '#FFFFFF' : '#18181C',
                      color: levelChoice === opt.id ? '#09090B' : '#D4D4D8',
                      border: '1px solid #303036',
                      fontSize: 11,
                      fontWeight: 700
                    }}
                  >
                    {t(opt.label)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
            <label style={{ fontSize: 12, color: '#D4D4D8' }}>
              {t('Workout Days / Week')}
              <select value={daysPerWeekChoice} onChange={e => setDaysPerWeekChoice(Number(e.target.value))} style={inputStyle}>
                {[2, 3, 4, 5, 6, 7].map(d => (
                  <option key={d} value={d}>{d} {t('days/week')}</option>
                ))}
              </select>
            </label>

            <label style={{ fontSize: 12, color: '#D4D4D8' }}>
              {t('Comfortable Time / Day')}
              <select value={minutesPerDayChoice} onChange={e => setMinutesPerDayChoice(Number(e.target.value))} style={inputStyle}>
                {[10, 15, 20, 30, 45].map(m => (
                  <option key={m} value={m}>{m} {t('minutes')}</option>
                ))}
              </select>
            </label>

            <label style={{ fontSize: 12, color: '#D4D4D8' }}>
              {t('Equipment Access')}
              <select value={equipmentChoice} onChange={e => setEquipmentChoice(e.target.value)} style={inputStyle}>
                <option value="none">{t('No equipment (Bodyweight only)')}</option>
                <option value="basic_home">{t('Mat / Chair / Light Dumbbells')}</option>
              </select>
            </label>
          </div>

          <label style={{ fontSize: 12, color: '#D4D4D8' }}>
            {t('Injuries, movement limitations, or exercises to avoid (optional)')}
            <input
              type="text"
              placeholder={t('e.g. knee sensitivity, lower back discomfort, no jumping')}
              value={limitationsInput}
              onChange={e => setLimitationsInput(e.target.value)}
              style={inputStyle}
            />
          </label>
        </div>

        {/* Body Fat Percentage Reference (Chart Upload + Self-Reported Range) */}
        <div style={innerBoxStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#FFFFFF' }}>{t('Body Fat Reference (Optional Visual Comparison)')}</div>
              <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                {t('Approximate visual self-estimate only — never calculated from height/weight or auto-scanned from photos.')}
              </div>
            </div>
            <span style={{ fontSize: 10, padding: '3px 8px', borderRadius: 9999, background: '#111114', border: '1px solid #303036', color: bfConfirmed ? '#FFFFFF' : '#A1A1AA' }}>
              {bfConfirmed ? `${bfSelectedRange} (Approx.)` : (bfChartUrl ? t('Chart Uploaded — Select Range') : t('Pending Chart Upload'))}
            </span>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 9, background: '#18181C', border: '1px solid #303036', color: '#FFFFFF', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
            <Icon name="upload" size={14} />
            <span>{bfChartUrl ? t('Replace Body-Fat Reference Chart') : t('Upload Body-Fat Reference Chart')}</span>
            <input type="file" accept="image/*" onChange={handleChartUpload} style={{ display: 'none' }} />
          </label>

          {bfChartUrl && (
            <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <img
                src={bfChartUrl}
                alt={t('Uploaded body-fat visual reference chart')}
                style={{ width: '100%', maxHeight: 240, objectFit: 'contain', borderRadius: 10, background: '#111114', border: '1px solid #303036' }}
              />
              <div>
                <div style={{ fontSize: 11, color: '#D4D4D8', marginBottom: 6 }}>
                  {t('Compare your current look against your uploaded chart and pick the closest range:')}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 6 }}>
                  {bfOptions.map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => { setBfSelectedRange(opt.label); setBfConfirmed(true) }}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 9,
                        textAlign: 'left',
                        background: bfSelectedRange === opt.label ? '#FFFFFF' : '#18181C',
                        color: bfSelectedRange === opt.label ? '#09090B' : '#D4D4D8',
                        border: '1px solid #303036',
                        fontSize: 11,
                        fontWeight: 700
                      }}
                    >
                      <div>{opt.label}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Conservative 30-Day Estimate Preview */}
        {previewTarget.hasBaseline && (
          <div style={{ background: '#111114', border: '1px solid #303036', borderRadius: 12, padding: '12px 14px', fontSize: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: '#FFFFFF', textTransform: 'uppercase', marginBottom: 4 }}>
              {t('Conservative 30-Day Estimate')}
            </div>
            <div style={{ color: '#D4D4D8' }}>
              {t('Starting')}: <strong>{previewTarget.startingWeightKg} kg</strong> · {t('30-Day Target Range (Estimate)')}: <strong>{previewTarget.targetMinKg}–{previewTarget.targetMaxKg} kg</strong> ({previewTarget.estimatedWeeklyLossMinKg}–{previewTarget.estimatedWeeklyLossMaxKg} kg/wk)
            </div>
            <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 4 }}>
              {t(previewTarget.disclaimer)}
            </div>
          </div>
        )}

        <Button variant="acc" onClick={handleSaveOnboarding} disabled={saving || loading} style={{ width: '100%', padding: '12px 16px', fontSize: 14, fontWeight: 800 }}>
          {saving ? t('Saving Plan...') : (program ? t('Save Preferences') : t('Create My 30-Day Plan'))}
        </Button>
      </section>
    )
  }

  // ==================== ACTIVE 30-DAY ADAPTIVE COACH ====================
  const inspectedDay = selectedDayInspect || dashboard.days[Math.min(29, programDay - 1)]

  return (
    <section aria-label={t('30-Day Adaptive Fat-Loss Coach')} style={{ ...cardStyle, display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Header + Sub-Navigation */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.1em', color: '#A1A1AA', textTransform: 'uppercase' }}>
            {t('30-DAY ADAPTIVE BEGINNER PROGRAM')}
          </div>
          <h2 style={{ margin: '2px 0 0', fontSize: 18, fontWeight: 900, color: '#FFFFFF' }}>
            {todayPlan?.header || `DAY ${String(programDay).padStart(2, '0')} – BEGINNER FOUNDATION`}
          </h2>
        </div>

        <div style={{ display: 'flex', gap: 6, background: '#111114', border: '1px solid #303036', borderRadius: 9999, padding: 3 }}>
          {[
            { id: 'today', label: 'Today' },
            { id: 'progress', label: 'Progress & Weight' },
            { id: 'report', label: 'Day 30 Report' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCoachTab(tab.id)}
              style={{
                padding: '5px 11px',
                borderRadius: 9999,
                fontSize: 11,
                fontWeight: coachTab === tab.id ? 800 : 600,
                background: coachTab === tab.id ? '#FFFFFF' : 'transparent',
                color: coachTab === tab.id ? '#09090B' : '#A1A1AA',
                cursor: 'pointer'
              }}
            >
              {t(tab.label)}
            </button>
          ))}
        </div>
      </div>

      {/* 30-Day Target Summary Strip */}
      <div style={{ ...innerBoxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8 }}>
          <div>
            <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Starting / Current')}</span>
            <strong style={{ fontSize: 13, color: '#FFFFFF' }}>
              {targetSummary.startingWeightKg != null ? `${targetSummary.startingWeightKg} kg` : '—'} → {targetSummary.currentWeightKg != null ? `${targetSummary.currentWeightKg} kg` : '—'}
            </strong>
          </div>
          <div>
            <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('30-Day Est. Target')}</span>
            <strong style={{ fontSize: 13, color: '#FFFFFF' }}>
              {targetSummary.targetMinKg != null ? `${targetSummary.targetMinKg}–${targetSummary.targetMaxKg} kg` : t('Needs baseline')}
            </strong>
          </div>
          <div>
            <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Weekly Est. Pace')}</span>
            <strong style={{ fontSize: 13, color: '#FFFFFF' }}>
              {targetSummary.estimatedWeeklyLossMinKg != null ? `~${targetSummary.estimatedWeeklyLossMinKg}–${targetSummary.estimatedWeeklyLossMaxKg} kg/wk` : '—'}
            </strong>
          </div>
          <div>
            <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Days Done / Left')}</span>
            <strong style={{ fontSize: 13, color: '#FFFFFF' }}>
              {targetSummary.daysCompleted} {t('done')} · {targetSummary.daysRemaining} {t('left')}
            </strong>
          </div>
        </div>

        <div style={{ height: 6, borderRadius: 9999, background: '#111114', overflow: 'hidden' }}>
          <div style={{ width: `${targetSummary.progressPct}%`, height: '100%', background: '#FFFFFF', transition: 'width 0.3s ease' }} />
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 11, color: '#9CA3AF' }}>
          <span>{t(targetSummary.disclaimer)}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={() => setEditingTarget(v => !v)} style={{ color: '#FFFFFF', textDecoration: 'underline', fontSize: 11, background: 'transparent' }}>
              {t('Adjust Target')}
            </button>
            <button type="button" onClick={() => setEditingPrefs(true)} style={{ color: '#FFFFFF', textDecoration: 'underline', fontSize: 11, background: 'transparent' }}>
              {t('Edit Preferences')}
            </button>
          </div>
        </div>

        {editingTarget && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', borderTop: '1px solid #303036', paddingTop: 10 }}>
            <label style={{ flex: 1, minWidth: 160, fontSize: 11, color: '#D4D4D8' }}>
              {t('Custom 30-Day Target (kg, leave blank for auto estimate)')}
              <input
                type="number"
                step="0.1"
                value={customTargetDraft}
                onChange={e => setCustomTargetDraft(e.target.value)}
                placeholder="e.g. 72.5"
                style={inputStyle}
              />
            </label>
            <Button size="small" variant="acc" onClick={handleSaveCustomTarget} disabled={saving}>
              {t('Save Target')}
            </Button>
          </div>
        )}
      </div>

      {/* ================= TAB 1: TODAY'S RECOVERY CHECK & WORKOUT ================= */}
      {coachTab === 'today' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Daily Recovery Check-in */}
          {(!todayCheckin || showRecoveryEditor) ? (
            <div style={innerBoxStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#FFFFFF', textTransform: 'uppercase' }}>
                  {t('Daily Recovery Check')}
                </div>
                {todayCheckin && (
                  <button type="button" onClick={() => setShowRecoveryEditor(false)} style={{ fontSize: 11, color: '#A1A1AA', background: 'transparent' }}>
                    {t('Close')}
                  </button>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 10 }}>
                <label style={{ fontSize: 11, color: '#D4D4D8' }}>
                  {t('How is your energy today?')}
                  <select value={recoveryEnergy} onChange={e => setRecoveryEnergy(e.target.value)} style={inputStyle}>
                    <option value="high">{t('High Energy')}</option>
                    <option value="moderate">{t('Moderate')}</option>
                    <option value="low">{t('Low / Sluggish')}</option>
                  </select>
                </label>

                <label style={{ fontSize: 11, color: '#D4D4D8' }}>
                  {t('Are your muscles still sore?')}
                  <select value={recoverySoreness} onChange={e => setRecoverySoreness(e.target.value)} style={inputStyle}>
                    <option value="none">{t('No Soreness')}</option>
                    <option value="mild">{t('Mild Soreness')}</option>
                    <option value="sore">{t('Very Sore')}</option>
                  </select>
                </label>

                <label style={{ fontSize: 11, color: '#D4D4D8' }}>
                  {t('Did you complete yesterday\'s workout?')}
                  <select value={recoveryYesterday ? 'yes' : 'no'} onChange={e => setRecoveryYesterday(e.target.value === 'yes')} style={inputStyle}>
                    <option value="yes">{t('Yes / Completed')}</option>
                    <option value="no">{t('No / Rest Day')}</option>
                  </select>
                </label>
              </div>

              <div style={{ fontSize: 11, color: '#A1A1AA', marginBottom: 6 }}>{t('How does your body feel overall today?')}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 6, marginBottom: 10 }}>
                {RECOVERY_STATUS_OPTIONS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRecoveryStatus(opt.id)}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 9,
                      textAlign: 'left',
                      background: recoveryStatus === opt.id ? '#FFFFFF' : '#18181C',
                      color: recoveryStatus === opt.id ? '#09090B' : '#D4D4D8',
                      border: '1px solid #303036',
                      fontSize: 11,
                      fontWeight: 700
                    }}
                  >
                    <div>{t(opt.label)}</div>
                    <div style={{ fontSize: 10, opacity: 0.78, fontWeight: 500, marginTop: 2 }}>{t(opt.hint)}</div>
                  </button>
                ))}
              </div>

              <Button variant="acc" size="small" onClick={handleSaveRecoveryCheckin} disabled={saving}>
                {saving ? t('Updating...') : t('Update Today\'s Workout')}
              </Button>
            </div>
          ) : (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#111114', border: '1px solid #303036', borderRadius: 10, padding: '8px 12px', fontSize: 11 }}>
              <span style={{ color: '#D4D4D8' }}>
                {t('Today\'s Recovery')}: <strong style={{ color: '#FFFFFF', textTransform: 'capitalize' }}>{todayCheckin.status?.replace('_', ' ')}</strong> · {t('Energy')}: {todayCheckin.energy}
              </span>
              <button type="button" onClick={() => setShowRecoveryEditor(true)} style={{ color: '#FFFFFF', textDecoration: 'underline', background: 'transparent', fontSize: 11 }}>
                {t('Change Check-in')}
              </button>
            </div>
          )}

          {/* Today's Personalized Workout Card */}
          {todayPlan && (
            <div style={innerBoxStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>
                    {t("Today's Workout")} · {t(todayPlan.difficulty)}
                  </div>
                  <div style={{ fontSize: 12, color: '#D4D4D8', marginTop: 3 }}>
                    {todayPlan.isRestDay
                      ? t('Recovery Focus')
                      : `${todayPlan.exercises.length} ${t('exercises')} · ~${todayPlan.estimatedMinutes} min · ${t('Rest')}: ${todayPlan.restGuidance}`}
                  </div>
                </div>

                {!todayPlan.isRestDay && todayPlan.exercises.length > 0 && (
                  <Button
                    variant="acc"
                    onClick={() => aiCameraWorkoutSheet(
                      todayPlan.exercises[0].exerciseId,
                      recordCoachExerciseCompletion,
                      {
                        dayNumber: programDay,
                        dayHeader: todayPlan.header,
                        exercises: todayPlan.exercises,
                        startIndex: 0
                      }
                    )}
                    style={{ fontWeight: 800, padding: '9px 14px' }}
                  >
                    <Icon name="camera" size={14} /> {t('Start Workout')}
                  </Button>
                )}
              </div>

              <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '9px 11px', fontSize: 11, color: '#D4D4D8', marginBottom: 10, lineHeight: 1.45 }}>
                <strong>{t('Coach Adaptation')}:</strong> {todayPlan.adaptationReason}
                {todayPlan.medicalNotice && (
                  <div style={{ color: '#FCA5A5', marginTop: 4, fontWeight: 700 }}>{todayPlan.medicalNotice}</div>
                )}
              </div>

              {todayPlan.isRestDay ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, background: '#111114', border: '1px solid #303036', borderRadius: 10, padding: '12px 14px' }}>
                  <span style={{ fontSize: 12, color: '#D4D4D8' }}>
                    {t('Rest days are active recovery days and never hurt your streak.')}
                  </span>
                  <Button variant="secondary" size="small" onClick={handleCompleteRestDay} disabled={saving}>
                    {t('Log Recovery Day')}
                  </Button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {todayPlan.exercises.map((ex, idx) => (
                    <div key={ex.exerciseId} style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 210 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 14, color: '#FFFFFF' }}>{idx + 1}. {t(ex.name)}</strong>
                          <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 5, background: ex.cameraReady ? '#FFFFFF' : '#111114', color: ex.cameraReady ? '#09090B' : '#A1A1AA', fontWeight: 700 }}>
                            {ex.cameraReady ? t('AI Camera') : t('Manual Log')}
                          </span>
                          <span style={{ fontSize: 10, color: '#A1A1AA' }}>{ex.difficulty}</span>
                        </div>
                        <div style={{ fontSize: 12, color: '#E4E4E7', marginTop: 3 }}>
                          {ex.mode === 'hold'
                            ? `${ex.targetSets} sets × ${ex.targetDurationSec}s hold`
                            : `${ex.targetSets} sets × ${ex.targetReps} reps`} · {ex.restSec}s {t('rest')}
                          {ex.variation ? ` · ${ex.variation}` : ''}
                        </div>
                        <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 3, lineHeight: 1.4 }}>
                          {ex.demonstration}
                        </div>
                      </div>

                      <Button
                        variant="secondary"
                        size="small"
                        onClick={() => aiCameraWorkoutSheet(
                          ex.exerciseId,
                          recordCoachExerciseCompletion,
                          {
                            dayNumber: programDay,
                            dayHeader: todayPlan.header,
                            exercises: todayPlan.exercises,
                            startIndex: idx
                          }
                        )}
                      >
                        {ex.cameraReady ? t('Start Camera') : t('Log Manually')}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 2: 30-DAY PROGRESS, WEIGHT GRAPH & BODY FAT ================= */}
      {coachTab === 'progress' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* 4 Separate Indicator Cards (Never Combined Into One Fake Score) */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 8 }}>
            {Object.values(dashboard.indicators).map(ind => (
              <div key={ind.label} style={innerBoxStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 10, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>{t(ind.label)}</span>
                  <span style={{ fontSize: 9, padding: '1px 6px', borderRadius: 4, background: '#111114', border: '1px solid #303036', color: '#A1A1AA' }}>
                    {ind.measured ? t('Measured') : t('Approx.')}
                  </span>
                </div>
                <strong style={{ display: 'block', fontSize: 15, color: '#FFFFFF', marginTop: 5 }}>{ind.value}</strong>
                <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 3, lineHeight: 1.35 }}>{ind.subtext}</div>
              </div>
            ))}
          </div>

          {/* Weekly Average Weight Analysis + Graph + Quick Daily Weigh-In */}
          <div style={innerBoxStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#FFFFFF' }}>{t('Daily Weight & Weekly Average Analysis')}</div>
                <div style={{ fontSize: 11, color: '#D4D4D8' }}>{userContext.weightAnalysis.headline}</div>
              </div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  type="number"
                  step="0.1"
                  min="20"
                  max="400"
                  placeholder={t('Today kg')}
                  value={quickWeightInput}
                  onChange={e => setQuickWeightInput(e.target.value)}
                  style={{ ...inputStyle, width: 92, marginTop: 0, padding: '6px 8px' }}
                />
                <Button size="small" variant="secondary" onClick={handleQuickLogWeight} disabled={loggingWeight}>
                  {loggingWeight ? '...' : t('Log Weight')}
                </Button>
              </div>
            </div>

            {userContext.weightAnalysis.singleDayFluctuationNote && (
              <div style={{ fontSize: 11, color: '#D4D4D8', background: '#18181C', border: '1px solid #303036', borderRadius: 8, padding: '7px 10px', marginBottom: 8 }}>
                {userContext.weightAnalysis.singleDayFluctuationNote}
              </div>
            )}

            <WeightTrendSvg points={userContext.weightAnalysis.chartPoints} />
          </div>

          {/* Day 1 to Day 30 Calendar Strip */}
          <div style={innerBoxStyle}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#FFFFFF', marginBottom: 8 }}>
              {t('30-Day Program Progress Grid (Day 1 to Day 30)')}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6 }}>
              {dashboard.days.map(d => {
                const isSelected = inspectedDay?.dayNumber === d.dayNumber
                const bg = d.status === 'completed' ? '#FFFFFF'
                  : d.status === 'recovery' ? '#27272A'
                    : d.status === 'today' ? '#3F3F46'
                      : '#141418'
                const fg = d.status === 'completed' ? '#09090B' : '#FFFFFF'
                return (
                  <button
                    key={d.dayNumber}
                    type="button"
                    onClick={() => setSelectedDayInspect(d)}
                    style={{
                      padding: '7px 4px',
                      borderRadius: 8,
                      background: bg,
                      color: fg,
                      border: `1px solid ${isSelected ? '#FFFFFF' : '#303036'}`,
                      fontSize: 11,
                      fontWeight: 800,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 2
                    }}
                  >
                    <span>D{d.dayNumber}</span>
                    <span style={{ fontSize: 9, opacity: 0.78 }}>
                      {d.status === 'completed' ? '✓' : d.status === 'recovery' ? 'Rest' : d.status === 'today' ? 'Now' : '·'}
                    </span>
                  </button>
                )
              })}
            </div>

            {inspectedDay && (
              <div style={{ marginTop: 10, background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px', fontSize: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ color: '#FFFFFF' }}>Day {inspectedDay.dayNumber} ({inspectedDay.date})</strong>
                  <span style={{ fontSize: 10, color: '#A1A1AA', textTransform: 'uppercase' }}>{inspectedDay.status}</span>
                </div>
                <div style={{ fontSize: 11, color: '#D4D4D8', marginTop: 4 }}>
                  {inspectedDay.completedExercises.length > 0
                    ? `${t('Completed')}: ${inspectedDay.completedExercises.join(', ')} (${inspectedDay.totalSets} sets · ${inspectedDay.totalReps} reps · ${Math.max(1, Math.round(inspectedDay.durationSec / 60))}m)`
                    : t('No AI workout logged for this day.')}
                </div>
                <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 3 }}>
                  {t('Weight')}: {inspectedDay.weightKg != null ? `${inspectedDay.weightKg} kg` : '—'} · {t('7-Day Avg')}: {inspectedDay.weeklyAvgKg != null ? `${inspectedDay.weeklyAvgKg} kg` : '—'} · {t('Recovery')}: {inspectedDay.recoveryStatus ? inspectedDay.recoveryStatus.replace('_', ' ') : '—'}
                </div>
              </div>
            )}
          </div>

          {/* Body Fat Reference Update Section */}
          <div style={innerBoxStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#FFFFFF' }}>{t('Body Fat Reference (Self-Reported Estimate)')}</div>
                <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                  {program.bodyFatEstimate?.rangeLabel
                    ? `${t('Latest Selection')}: ${program.bodyFatEstimate.rangeLabel} (${program.bodyFatEstimate.estimatedAt}) — ${t('Approximate visual comparison')}`
                    : t('No chart uploaded yet. Upload your reference chart to record an approximate range.')}
                </div>
              </div>
              <label style={{ padding: '6px 10px', borderRadius: 8, background: '#18181C', border: '1px solid #303036', color: '#FFFFFF', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                {bfChartUrl ? t('Update Chart') : t('Upload Chart')}
                <input type="file" accept="image/*" onChange={handleChartUpload} style={{ display: 'none' }} />
              </label>
            </div>

            {bfChartUrl && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <img src={bfChartUrl} alt={t('Body fat reference chart')} style={{ width: '100%', maxHeight: 210, objectFit: 'contain', borderRadius: 9, background: '#111114' }} />
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {bfOptions.map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setBfSelectedRange(opt.label)}
                      style={{
                        padding: '6px 10px',
                        borderRadius: 8,
                        background: bfSelectedRange === opt.label ? '#FFFFFF' : '#18181C',
                        color: bfSelectedRange === opt.label ? '#09090B' : '#D4D4D8',
                        border: '1px solid #303036',
                        fontSize: 11,
                        fontWeight: 700
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                  <Button size="small" variant="acc" onClick={handleConfirmBodyFatSelection} disabled={saving || !bfSelectedRange}>
                    {t('Confirm Selection')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 3: DAY 30 FINAL REPORT & SETTINGS ================= */}
      {coachTab === 'report' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={innerBoxStyle}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#FFFFFF', textTransform: 'uppercase', marginBottom: 4 }}>
              {t('Day 30 Final Progress Report')}
            </div>
            <div style={{ fontSize: 11, color: '#9CA3AF', marginBottom: 10 }}>
              {day30Report.programWindow.startDate} → {day30Report.programWindow.endDate} · {programDay >= 30 ? t('Completed Window') : t('Day {0} of 30 Live Preview', programDay)}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8, marginBottom: 10 }}>
              <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '9px 11px' }}>
                <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Starting Weight (Measured)')}</span>
                <strong style={{ color: '#FFFFFF' }}>{day30Report.measured.startingWeightKg === 'Not enough data' ? t('Not enough data') : `${day30Report.measured.startingWeightKg} kg`}</strong>
              </div>
              <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '9px 11px' }}>
                <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Latest Weight (Measured)')}</span>
                <strong style={{ color: '#FFFFFF' }}>{day30Report.measured.latestWeightKg === 'Not enough data' ? t('Not enough data') : `${day30Report.measured.latestWeightKg} kg`}</strong>
              </div>
              <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '9px 11px' }}>
                <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Weekly Average Change (Measured)')}</span>
                <strong style={{ color: '#FFFFFF' }}>{day30Report.measured.weeklyAverageWeightChangeKg}</strong>
              </div>
              <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '9px 11px' }}>
                <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Body-Fat Range (Self-Reported Estimate)')}</span>
                <strong style={{ color: '#FFFFFF' }}>
                  {day30Report.estimates.startingBodyFatEstimate} → {day30Report.estimates.latestBodyFatEstimate}
                </strong>
              </div>
              <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '9px 11px' }}>
                <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Workouts & Duration (Measured)')}</span>
                <strong style={{ color: '#FFFFFF' }}>{day30Report.measured.totalWorkoutDaysCompleted} days · {day30Report.measured.totalWorkoutDurationMin} min</strong>
              </div>
              <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 9, padding: '9px 11px' }}>
                <span style={{ fontSize: 10, color: '#A1A1AA', display: 'block' }}>{t('Consistency (Measured)')}</span>
                <strong style={{ color: '#FFFFFF' }}>{day30Report.measured.consistencyPct}</strong>
              </div>
            </div>

            <div style={{ background: '#111114', border: '1px solid #303036', borderRadius: 9, padding: '10px 12px', fontSize: 12, color: '#D4D4D8', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div><strong>{t('Performance')}:</strong> {day30Report.measured.performanceImprovements}</div>
              <div><strong>{t('Recovery')}:</strong> {day30Report.measured.recoveryObservations}</div>
              <div><strong>{t('Recommended Next Phase (Estimate)')}:</strong> {day30Report.estimates.recommendedNextPhase}</div>
              <div style={{ fontSize: 11, color: '#9CA3AF' }}>{day30Report.estimates.disclaimer}</div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <Button variant="secondary" size="small" onClick={() => setEditingPrefs(true)}>
              {t('Edit Program Preferences')}
            </Button>
            <Button variant="danger" size="small" onClick={handleResetProgram}>
              {t('Restart 30-Day Program Only')}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
