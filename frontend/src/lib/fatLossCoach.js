/**
 * IRONX — 30-Day Adaptive Fat-Loss Coach (Beginner Program) Engine
 *
 * Pure, deterministic coaching logic:
 * - Reads existing IRONX profile & Daily Weight Logs (never mutates/duplicates logs)
 * - Analyzes weekly average weight trend rather than single-day scale fluctuations
 * - Computes conservative, non-guaranteed 30-day target estimate ranges
 * - Manages self-reported Body Fat Reference selections tied to an uploaded chart
 * - Generates recovery-aware, performance-gated daily workouts mapped to aiExercises.js
 * - Builds 30-day progress timeline & honest Day 30 Final Report
 */

import { getExerciseById } from './aiExercises.js'

export const BODY_FAT_RANGES = {
  male: [
    { id: 'm_under_12', label: 'Under 12%', note: 'Very lean / athletic visibility' },
    { id: 'm_12_15', label: '12–15%', note: 'Lean with visible muscle definition' },
    { id: 'm_16_19', label: '16–19%', note: 'Fit / moderate abdominal softness' },
    { id: 'm_20_24', label: '20–24%', note: 'Average beginner fat-loss starting point' },
    { id: 'm_25_29', label: '25–29%', note: 'Higher midsection / torso storage' },
    { id: 'm_30_plus', label: '30%+', note: 'Substantial fat-loss runway' }
  ],
  female: [
    { id: 'f_under_18', label: 'Under 18%', note: 'Very lean / athletic visibility' },
    { id: 'f_18_21', label: '18–21%', note: 'Lean with clear muscle tone' },
    { id: 'f_22_25', label: '22–25%', note: 'Fit / athletic everyday range' },
    { id: 'f_26_30', label: '26–30%', note: 'Average beginner fat-loss starting point' },
    { id: 'f_31_35', label: '31–35%', note: 'Moderate to higher adipose storage' },
    { id: 'f_36_plus', label: '36%+', note: 'Substantial fat-loss runway' }
  ]
}

export const COACH_EXERCISE_DEFINITIONS = [
  // Lower Body
  { id: 'squats', group: 'Lower Body', minPhase: 1, minTier: 0, beginnerSafe: true, impact: 'low', tags: ['knee'], defaultBeginnerSets: 2, defaultBeginnerReps: 8, demonstration: 'Stand shoulder-width apart, sit hips back cleanly, keep chest lifted and heels grounded.' },
  { id: 'reverse_lunges', group: 'Lower Body', minPhase: 1, minTier: 0, beginnerSafe: true, impact: 'low', tags: ['knee'], variationLabel: 'Supported / Short-Range', defaultBeginnerSets: 1, defaultBeginnerReps: 6, demonstration: 'Step one leg gently backward into a comfortable shallow split stance; hold a wall or chair if needed.' },
  { id: 'calf_raises', group: 'Lower Body', minPhase: 1, minTier: 0, beginnerSafe: true, impact: 'low', tags: ['ankle'], defaultBeginnerSets: 2, defaultBeginnerReps: 10, demonstration: 'Rise slowly onto the balls of your feet, pause 1 second at the top, and lower with control.' },
  { id: 'lunges', group: 'Lower Body', minPhase: 3, minTier: 1, beginnerSafe: false, impact: 'moderate', tags: ['knee'], defaultBeginnerSets: 2, defaultBeginnerReps: 8, demonstration: 'Step forward smoothly keeping front knee stacked over ankle, push cleanly back to standing.' },
  { id: 'jump_squats', group: 'Lower Body', minPhase: 2, minTier: 2, beginnerSafe: false, impact: 'high', tags: ['knee', 'jump', 'ankle'], defaultBeginnerSets: 2, defaultBeginnerReps: 8, demonstration: 'Squat to comfortable depth and drive up softly; land quietly through toes and mid-foot.' },
  // Cardio
  { id: 'high_knees', group: 'Cardio', minPhase: 1, minTier: 0, beginnerSafe: true, impact: 'moderate', tags: ['knee', 'jump', 'ankle'], variationLabel: 'Low-Impact March / High Knees', defaultBeginnerSets: 2, defaultBeginnerReps: 10, demonstration: 'Drive knees rhythmically toward hip height; beginners can perform crisp standing marches.' },
  { id: 'jumping_jacks', group: 'Cardio', minPhase: 2, minTier: 0, beginnerSafe: true, impact: 'moderate', tags: ['jump', 'ankle', 'shoulder'], variationLabel: 'Step Jacks / Full Jacks', defaultBeginnerSets: 2, defaultBeginnerReps: 12, demonstration: 'Bring arms smoothly overhead as feet step or hop out evenly; step out one foot at a time for low impact.' },
  { id: 'mountain_climbers', group: 'Cardio', minPhase: 3, minTier: 1, beginnerSafe: false, impact: 'moderate', tags: ['wrist', 'shoulder', 'back', 'knee'], defaultBeginnerSets: 2, defaultBeginnerReps: 10, demonstration: 'Hold a steady high plank and alternate driving knees forward under hips without sagging lower back.' },
  // Core
  { id: 'plank', group: 'Core', minPhase: 1, minTier: 0, beginnerSafe: true, impact: 'low', tags: ['wrist', 'shoulder', 'back'], defaultBeginnerSets: 2, defaultBeginnerDurationSec: 20, demonstration: 'Brace core lightly on forearms or knees with neck neutral and glutes engaged.' },
  { id: 'crunches', group: 'Core', minPhase: 2, minTier: 0, beginnerSafe: true, impact: 'low', tags: ['back'], defaultBeginnerSets: 2, defaultBeginnerReps: 10, demonstration: 'Knees bent comfortably; curl shoulder blades gently off floor without pulling your neck.' },
  { id: 'sit_ups', group: 'Core', minPhase: 3, minTier: 1, beginnerSafe: false, impact: 'low', tags: ['back'], defaultBeginnerSets: 2, defaultBeginnerReps: 10, demonstration: 'Keep feet anchored comfortably and sit up smoothly using braced abs rather than momentum.' },
  { id: 'bicycle_crunches', group: 'Core', minPhase: 3, minTier: 1, beginnerSafe: false, impact: 'low', tags: ['back'], defaultBeginnerSets: 2, defaultBeginnerReps: 10, demonstration: 'Alternate opposite elbow toward rising knee slowly with controlled lower-back contact.' },
  { id: 'leg_raises', group: 'Core', minPhase: 3, minTier: 1, beginnerSafe: false, impact: 'low', tags: ['back'], defaultBeginnerSets: 2, defaultBeginnerReps: 8, demonstration: 'Press lower back gently to the floor and raise legs up cleanly; bend knees slightly to scale easier.' },
  { id: 'flutter_kicks', group: 'Core', minPhase: 4, minTier: 2, beginnerSafe: false, impact: 'low', tags: ['back'], defaultBeginnerSets: 2, defaultBeginnerReps: 12, demonstration: 'Keep lower back braced flat and flutter heels in tight, controlled alternate arcs.' },
  { id: 'russian_twists', group: 'Core', minPhase: 3, minTier: 1, beginnerSafe: false, impact: 'low', tags: ['back'], defaultBeginnerSets: 2, defaultBeginnerReps: 12, demonstration: 'Keep heels grounded, chest tall, and rotate torso smoothly side-to-side.' }
]

export const PROGRAM_PHASES = [
  { phase: 1, minDay: 1, maxDay: 7, title: 'BEGINNER FOUNDATION', subtitle: 'Learn movements gently and establish habit consistency.' },
  { phase: 2, minDay: 8, maxDay: 14, title: 'BUILD CONSISTENCY', subtitle: 'Gradually reinforce technique before adding moderate volume.' },
  { phase: 3, minDay: 15, maxDay: 21, title: 'PROGRESSIVE TRAINING', subtitle: 'Introduce compound cardio & core intervals at your pace.' },
  { phase: 4, minDay: 22, maxDay: 30, title: 'IMPROVED FITNESS', subtitle: 'Refine stamina & review 30-day progress honestly.' }
]

export const RECOVERY_STATUS_OPTIONS = [
  { id: 'feeling_good', label: 'Feeling Good', hint: 'Ready to train as planned' },
  { id: 'slightly_tired', label: 'Slightly Tired', hint: 'Hold steady intensity, no progression bump' },
  { id: 'very_tired', label: 'Very Tired', hint: 'Scale down volume or take a recovery day' },
  { id: 'pain_discomfort', label: 'Pain or Discomfort', hint: 'Pause painful movement & prioritize safe recovery' }
]

export function getPhaseForDay(dayNumber) {
  const d = Math.max(1, Math.min(30, Math.round(Number(dayNumber) || 1)))
  return PROGRAM_PHASES.find(p => d >= p.minDay && d <= p.maxDay) || PROGRAM_PHASES[0]
}

export function computeAgeFromDob(dob) {
  if (!dob || typeof dob !== 'string') return null
  const parts = dob.split('-')
  if (parts.length !== 3) return null
  const y = parseInt(parts[0], 10)
  const m = parseInt(parts[1], 10)
  const day = parseInt(parts[2], 10)
  if (isNaN(y) || isNaN(m) || isNaN(day)) return null
  const birth = new Date(y, m - 1, day)
  if (isNaN(birth.getTime())) return null
  const now = new Date()
  let age = now.getFullYear() - birth.getFullYear()
  const md = now.getMonth() - birth.getMonth()
  if (md < 0 || (md === 0 && now.getDate() < birth.getDate())) age--
  return age >= 13 && age <= 120 ? age : null
}

/**
 * Unify existing Daily Weight Logs from backend weight_logs and local S.bodyweight
 * WITHOUT creating duplicate entries or mutating existing logs.
 */
export function unifyWeightLogs(backendWeightLogs = [], storeBodyweight = []) {
  const byDate = new Map()

  const ingest = (dateStr, rawWeight, ts, notes, source) => {
    if (!dateStr) return
    const d = String(dateStr).slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return
    const w = Number(rawWeight)
    if (!Number.isFinite(w) || w < 20 || w > 400) return
    const rounded = Math.round(w * 100) / 100
    const prev = byDate.get(d)
    if (!prev || source === 'weight_log' || (ts && (!prev.ts || ts > prev.ts))) {
      byDate.set(d, {
        date: d,
        weight_kg: rounded,
        ts: ts || prev?.ts || null,
        notes: notes || prev?.notes || '',
        source: source || prev?.source || 'weight_log'
      })
    }
  }

  for (const w of (Array.isArray(storeBodyweight) ? storeBodyweight : [])) {
    if (!w) continue
    ingest(w.d || w.date, w.w ?? w.weight ?? w.weight_kg, w.t || (w.created_at ? Date.parse(w.created_at) : null), w.notes || '', 'workout_log')
  }

  for (const b of (Array.isArray(backendWeightLogs) ? backendWeightLogs : [])) {
    if (!b) continue
    ingest(b.date || b.d, b.weight_kg ?? b.weight ?? b.w, b.created_at ? Date.parse(b.created_at) : null, b.notes || '', 'weight_log')
  }

  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date))
}

function isoDateOffset(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + deltaDays)
  return dt.toISOString().slice(0, 10)
}

export function diffDaysISO(startDateStr, endDateStr) {
  if (!startDateStr || !endDateStr) return 0
  const a = Date.parse(String(startDateStr).slice(0, 10) + 'T00:00:00Z')
  const b = Date.parse(String(endDateStr).slice(0, 10) + 'T00:00:00Z')
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.round((b - a) / 86400000)
}

/**
 * Analyze daily weights by comparing 7-day weekly averages instead of reacting to 1-day fluctuations.
 */
export function analyzeWeightLogs(unifiedLogs = []) {
  const logs = [...(Array.isArray(unifiedLogs) ? unifiedLogs : [])]
    .filter(x => x && x.date && Number.isFinite(Number(x.weight_kg)))
    .sort((a, b) => a.date.localeCompare(b.date))

  if (logs.length === 0) {
    return {
      entriesCount: 0,
      latest: null,
      starting: null,
      currentWeekAvgKg: null,
      prevWeekAvgKg: null,
      weeklyAvgDeltaKg: null,
      trend: 'insufficient_data',
      singleDayFluctuationNote: null,
      headline: 'No daily weight logs found yet. Log weight consistently so weekly averages can guide your plan.',
      chartPoints: []
    }
  }

  const starting = logs[0]
  const latest = logs[logs.length - 1]
  const currentWinStart = isoDateOffset(latest.date, -6)
  const prevWinStart = isoDateOffset(latest.date, -13)
  const prevWinEnd = isoDateOffset(latest.date, -7)

  const currentWindow = logs.filter(l => l.date >= currentWinStart && l.date <= latest.date)
  const prevWindow = logs.filter(l => l.date >= prevWinStart && l.date <= prevWinEnd)

  const avg = arr => arr.length > 0
    ? Math.round((arr.reduce((s, x) => s + Number(x.weight_kg), 0) / arr.length) * 100) / 100
    : null

  const currentWeekAvgKg = avg(currentWindow)
  const prevWeekAvgKg = avg(prevWindow)
  const weeklyAvgDeltaKg = (currentWeekAvgKg != null && prevWeekAvgKg != null)
    ? Math.round((currentWeekAvgKg - prevWeekAvgKg) * 100) / 100
    : null

  let trend = 'insufficient_data'
  if (weeklyAvgDeltaKg != null) {
    if (weeklyAvgDeltaKg <= -0.15) trend = 'losing'
    else if (weeklyAvgDeltaKg >= 0.15) trend = 'gaining'
    else trend = 'maintaining'
  }

  let singleDayFluctuationNote = null
  if (logs.length >= 2) {
    const prevDay = logs[logs.length - 2]
    const dayJump = Math.round((latest.weight_kg - prevDay.weight_kg) * 100) / 100
    if (dayJump >= 0.3) {
      singleDayFluctuationNote = `Latest scale reading is +${dayJump} kg vs prior entry. Daily hydration, sodium, and glycogen cause normal swings — weekly average weight guides adjustments.`
    }
  }

  // Attach 7-day rolling avg for graph plotting
  const chartPoints = logs.slice(-30).map((entry, idx, sliceArr) => {
    const winStart = isoDateOffset(entry.date, -6)
    const winEntries = sliceArr.filter(e => e.date >= winStart && e.date <= entry.date)
    return {
      date: entry.date,
      weightKg: entry.weight_kg,
      weeklyAvgKg: avg(winEntries) ?? entry.weight_kg
    }
  })

  let headline = 'Collecting daily weigh-ins to establish a reliable 7-day baseline.'
  if (trend === 'losing') {
    headline = `Weekly average weight is trending down (${weeklyAvgDeltaKg} kg vs prior week).`
  } else if (trend === 'maintaining') {
    headline = `Weekly average weight is steady (${weeklyAvgDeltaKg >= 0 ? '+' : ''}${weeklyAvgDeltaKg} kg vs prior week).`
  } else if (trend === 'gaining') {
    headline = `Weekly average weight shifted +${weeklyAvgDeltaKg} kg vs prior week. Focus on steady consistency and recovery.`
  } else if (currentWindow.length >= 1) {
    headline = `7-day rolling average: ${currentWeekAvgKg} kg (${currentWindow.length} ${currentWindow.length === 1 ? 'entry' : 'entries'} this week). Need a prior week to compute weekly trend.`
  }

  return {
    entriesCount: logs.length,
    latest,
    starting,
    currentWeekAvgKg,
    prevWeekAvgKg,
    weeklyAvgDeltaKg,
    trend,
    singleDayFluctuationNote,
    headline,
    chartPoints
  }
}

/**
 * Inspect existing profile, Daily Weight Logs, and workout history for first-time onboarding.
 * Never re-asks questions whose data is already present in IRONX.
 */
export function extractExistingUserContext({ user = null, S = {}, backendWeightLogs = [], canonicalGoals = null, backendAiHistory = [] } = {}) {
  const profile = user?.profile || {}
  const storeProfile = S?.profile || {}
  const canonicalProfile = canonicalGoals?.profile || {}

  const weightHistory = unifyWeightLogs(backendWeightLogs, S?.bodyweight)
  const weightAnalysis = analyzeWeightLogs(weightHistory)

  const latestWeight = weightAnalysis.latest?.weight_kg
    ?? (Number(profile.currentWeightKg) || Number(canonicalGoals?.current_weight_kg) || null)

  const rawHeight = Number(
    profile.heightCm ?? profile.height_cm ?? storeProfile.height ?? canonicalGoals?.height_cm ?? canonicalProfile.height_cm
  )
  const heightCm = Number.isFinite(rawHeight) && rawHeight >= 50 && rawHeight <= 260 ? Math.round(rawHeight) : null

  const rawAge = profile.age
    ?? computeAgeFromDob(profile.dateOfBirth)
    ?? storeProfile.age
    ?? canonicalGoals?.age
    ?? canonicalProfile.age
  const age = Number.isFinite(Number(rawAge)) && Number(rawAge) >= 13 && Number(rawAge) <= 120 ? Math.round(Number(rawAge)) : null

  const rawSex = profile.sex || storeProfile.sex || canonicalGoals?.sex || canonicalProfile.sex || null
  const sex = rawSex ? (String(rawSex).toLowerCase() === 'female' ? 'female' : 'male') : null

  const existingGoal = profile.fitnessGoal || canonicalGoals?.goal_type || canonicalProfile.fitness_goal || null
  const workoutsCount = Array.isArray(S?.workouts) ? S.workouts.length : 0
  const cardioCount = Array.isArray(S?.cardioLogs) ? S.cardioLogs.length : 0
  const aiWorkoutIds = new Set()
  for (const x of (S?.aiWorkoutSessions || [])) if (x?.id) aiWorkoutIds.add(x.id)
  for (const x of (backendAiHistory || [])) if (x?.id) aiWorkoutIds.add(x.id)

  return {
    latestWeight: latestWeight != null && latestWeight >= 20 && latestWeight <= 400 ? Math.round(latestWeight * 100) / 100 : null,
    latestWeightDate: weightAnalysis.latest?.date || null,
    weightHistory,
    weightAnalysis,
    heightCm,
    age,
    sex,
    existingGoal,
    fitnessExperience: profile.fitnessExperience || null,
    activityLevel: profile.activityLevel || canonicalGoals?.activity_level || null,
    workoutCount: workoutsCount,
    cardioCount,
    aiWorkoutCount: aiWorkoutIds.size,
    missingWeight: !(latestWeight != null && latestWeight >= 20 && latestWeight <= 400),
    missingHeight: !heightCm
  }
}

/**
 * Conservative, realistic 30-day estimate (never guarantees a fixed weight loss).
 */
export function calculate30DayTarget({
  startingWeightKg,
  currentWeightKg,
  heightCm,
  age,
  sex = 'male',
  goal = 'fat_loss',
  level = 'beginner',
  daysPerWeek = 4,
  daysCompleted = 0,
  programStartDate = null,
  todayDate = null,
  customTargetKg = null
} = {}) {
  const startW = Number(startingWeightKg) || Number(currentWeightKg) || null
  const currW = Number(currentWeightKg) || startW
  const elapsedDays = programStartDate && todayDate
    ? Math.max(0, Math.min(30, diffDaysISO(programStartDate, todayDate)))
    : Math.max(0, Math.min(30, Number(daysCompleted) || 0))
  const completedCount = Math.max(Number(daysCompleted) || 0, Math.min(30, elapsedDays))
  const remainingDays = Math.max(0, 30 - completedCount)

  if (!startW || startW < 20) {
    return {
      hasBaseline: false,
      startingWeightKg: null,
      currentWeightKg: currW,
      targetMinKg: null,
      targetMaxKg: null,
      estimatedWeeklyLossMinKg: null,
      estimatedWeeklyLossMaxKg: null,
      daysCompleted: completedCount,
      daysRemaining: remainingDays,
      progressPct: Math.round((completedCount / 30) * 100),
      customTargetKg: customTargetKg ? Number(customTargetKg) : null,
      isEstimate: true,
      disclaimer: 'Add a starting weight to calculate a conservative 30-day estimate.'
    }
  }

  // Conservative weekly rate: ~0.25% to 0.65% BW/week depending on goal & BMI safety
  let bmi = null
  if (heightCm && heightCm > 80) {
    const hM = heightCm / 100
    bmi = startW / (hM * hM)
  }

  let weeklyLowPct = goal === 'lean_fit' ? 0.002 : 0.003
  let weeklyHighPct = goal === 'lean_fit' ? 0.0045 : 0.006

  // Scale conservatively if older or lower BMI or fewer training days
  if (bmi != null && bmi < 21.5) {
    weeklyLowPct *= 0.6
    weeklyHighPct *= 0.65
  }
  if (age && age >= 55) {
    weeklyHighPct *= 0.85
  }
  if (sex === 'female') {
    weeklyHighPct *= 0.92
  }
  if (level === 'beginner') {
    // Keep beginner pacing sustainable without extreme fatigue
    weeklyHighPct = Math.min(weeklyHighPct, 0.0065)
  }
  if (Number(daysPerWeek) <= 3) {
    weeklyHighPct *= 0.9
  }

  const weeksIn30Days = 30 / 7
  const rawWeeklyMinKg = Math.max(0.15, Math.min(0.6, startW * weeklyLowPct))
  const rawWeeklyMaxKg = Math.max(rawWeeklyMinKg + 0.1, Math.min(0.85, startW * weeklyHighPct))

  const weeklyMinKg = Math.round(rawWeeklyMinKg * 10) / 10
  const weeklyMaxKg = Math.round(rawWeeklyMaxKg * 10) / 10

  // Target range after 30 days (lower bound uses max healthy loss, upper bound uses min conservative loss)
  const lossMax30 = Math.round(rawWeeklyMaxKg * weeksIn30Days * 10) / 10
  const lossMin30 = Math.round(rawWeeklyMinKg * weeksIn30Days * 10) / 10

  const defaultMaxTargetKg = Math.round(Math.max(30, startW - lossMin30) * 10) / 10
  const defaultMinTargetKg = Math.round(Math.max(30, startW - lossMax30) * 10) / 10

  let targetMinKg = defaultMinTargetKg
  let targetMaxKg = defaultMaxTargetKg
  if (customTargetKg && Number(customTargetKg) >= 25 && Number(customTargetKg) <= 350) {
    const c = Number(customTargetKg)
    // Clamp unsafe extreme user custom targets to safe floor (> startW - 4.0kg for 30 days)
    const safeCustom = Math.max(Math.round((startW - 3.6) * 10) / 10, c)
    targetMinKg = Math.round(Math.max(25, safeCustom - 0.3) * 10) / 10
    targetMaxKg = Math.round((safeCustom + 0.3) * 10) / 10
  }

  // Progress along time or weight change toward target range
  const pct = Math.min(100, Math.max(0, Math.round((completedCount / 30) * 100)))

  return {
    hasBaseline: true,
    startingWeightKg: Math.round(startW * 100) / 100,
    currentWeightKg: currW != null ? Math.round(currW * 100) / 100 : null,
    targetMinKg,
    targetMaxKg,
    estimatedWeeklyLossMinKg: weeklyMinKg,
    estimatedWeeklyLossMaxKg: weeklyMaxKg,
    daysCompleted: completedCount,
    daysRemaining: remainingDays,
    progressPct: pct,
    customTargetKg: customTargetKg ? Number(customTargetKg) : null,
    isEstimate: true,
    disclaimer: 'Realistic estimate only — fat loss is never guaranteed and fluctuates daily with water, sleep, and nutrition.'
  }
}

function parseLimitations(limitationsText = '') {
  const txt = String(limitationsText || '').toLowerCase()
  const avoidTags = new Set()
  if (/knee|patella|acl|meniscus/.test(txt)) { avoidTags.add('knee'); avoidTags.add('jump') }
  if (/jump|impact|plyo|shin/.test(txt)) { avoidTags.add('jump') }
  if (/back|spine|lumbar|disc/.test(txt)) { avoidTags.add('back') }
  if (/ankle|foot|heel|achilles/.test(txt)) { avoidTags.add('ankle'); avoidTags.add('jump') }
  if (/wrist|shoulder|rotator|elbow/.test(txt)) { avoidTags.add('wrist'); avoidTags.add('shoulder') }
  return avoidTags
}

function makeScheduledTrainingPattern(daysPerWeek = 4) {
  const d = Math.max(2, Math.min(7, Math.round(Number(daysPerWeek) || 4)))
  // Returns true if 0-indexed dayInWeek (0..6) is a training day
  const maps = {
    2: [true, false, false, true, false, false, false],
    3: [true, false, true, false, true, false, false],
    4: [true, true, false, true, false, true, false],
    5: [true, true, false, true, true, true, false],
    6: [true, true, true, true, true, true, false],
    7: [true, true, true, true, true, true, true]
  }
  return maps[d] || maps[4]
}

/**
 * Compute adaptive readiness/progression tier strictly from recent completion & recovery feedback
 * (NOT blindly from calendar day!).
 */
export function evaluateProgressionTier({
  level = 'beginner',
  completedDaysCount = 0,
  recentSessions = [],
  recoveryStatus = 'feeling_good'
} = {}) {
  let baseTier = level === 'advanced' ? 2 : level === 'intermediate' ? 1 : 0

  // Check completion consistency & quality across recent completed sessions
  const recent = Array.isArray(recentSessions) ? recentSessions.slice(0, 6) : []
  const strongSessions = recent.filter(s => {
    const targetTotal = Math.max(1, (Number(s.target_sets) || 1) * (Number(s.target_reps_per_set) || 1))
    const doneTotal = Number(s.total_completed_reps) || Number(s.set_count) || 0
    return s.status === 'completed' || doneTotal >= Math.floor(targetTotal * 0.8)
  }).length

  if (recoveryStatus === 'feeling_good') {
    if (completedDaysCount >= 4 && strongSessions >= 2) baseTier = Math.max(baseTier, 1)
    if (completedDaysCount >= 10 && strongSessions >= 4) baseTier = Math.max(baseTier, 2)
    if (completedDaysCount >= 18 && strongSessions >= 5) baseTier = Math.max(baseTier, 3)
  }

  return Math.max(0, Math.min(3, baseTier))
}

/**
 * Generates today's personalized workout tailored to:
 * - Fitness level, goal, weekly availability, minutes/day, injuries/limitations
 * - Program Day (1..30) & Phase 1-4 framework
 * - Recovery feedback & prior performance
 * - Weekly weight trend
 */
export function generateDailyWorkout({
  programDay = 1,
  date = null,
  onboarding = {},
  recoveryCheck = null,
  completedDaysCount = 0,
  recentSessions = [],
  weightAnalysis = null
} = {}) {
  const dayNum = Math.max(1, Math.min(30, Math.round(Number(programDay) || 1)))
  const phase = getPhaseForDay(dayNum)
  const dayCode = `DAY ${String(dayNum).padStart(2, '0')} – ${phase.title}`

  const level = onboarding.level || 'beginner'
  const goal = onboarding.goal || 'fat_loss'
  const daysPerWeek = Math.max(2, Math.min(7, Number(onboarding.daysPerWeek) || 4))
  const minutesPerDay = Math.max(10, Math.min(60, Number(onboarding.minutesPerDay) || 20))
  const avoidTags = parseLimitations(onboarding.limitations)

  const recoveryStatus = recoveryCheck?.status || 'feeling_good'
  const didCompleteYesterday = recoveryCheck?.completedYesterday

  // 1. Pain or Discomfort Gate — NEVER train through pain
  if (recoveryStatus === 'pain_discomfort') {
    return {
      dayNumber: dayNum,
      date,
      header: dayCode,
      phase,
      isRestDay: true,
      restType: 'pain_recovery',
      difficulty: 'Pain-Free Recovery',
      estimatedMinutes: 0,
      restGuidance: 'Rest completely or pause painful joints',
      restSec: 90,
      exercises: [],
      adaptationReason: 'You reported pain or discomfort today. IRONX never asks you to train through pain — stop any painful movement and seek qualified medical advice if needed.',
      medicalNotice: 'Do not force reps with sharp or persistent pain. Choose complete rest today.'
    }
  }

  // 2. Scheduled Rest Day Check (respects days/week pattern; Day 30 still allows light review or optional finisher)
  const weekPattern = makeScheduledTrainingPattern(daysPerWeek)
  const dayInWeekIdx = (dayNum - 1) % 7
  const scheduledRestToday = !weekPattern[dayInWeekIdx] && dayNum !== 1

  if (scheduledRestToday) {
    return {
      dayNumber: dayNum,
      date,
      header: dayCode,
      phase,
      isRestDay: true,
      restType: 'scheduled_recovery',
      difficulty: 'Scheduled Rest & Recovery',
      estimatedMinutes: 15,
      restGuidance: 'Light walking & gentle stretching only',
      restSec: 90,
      exercises: [],
      adaptationReason: `Scheduled recovery day for your ${daysPerWeek}-day/week plan. Rest days rebuild tissue and keep weekly consistency sustainable — rest days never count as failed days.`
    }
  }

  // 3. Very Tired Gate -> Recovery / Reduced Low-Impact Option
  const veryTired = recoveryStatus === 'very_tired'
  const slightlyTired = recoveryStatus === 'slightly_tired'

  const tier = evaluateProgressionTier({
    level,
    completedDaysCount,
    recentSessions,
    recoveryStatus
  })

  // Allowed max phase for exercise selection is gated BOTH by calendar phase AND actual progression tier
  // so Day 8 or Day 15 NEVER advances difficulty automatically if user hasn't recovered/completed prior steps!
  const effectivePhase = veryTired ? 1 : (slightlyTired ? Math.min(phase.phase, tier + 1) : Math.min(phase.phase, tier + 1))

  const pickDef = (id) => COACH_EXERCISE_DEFINITIONS.find(d => d.id === id)
  const isSafe = (def) => def && !def.tags.some(t => avoidTags.has(t))

  // Build candidate exercise list cleanly per phase & time budget
  let selectedDefs = []
  if (effectivePhase === 1) {
    // Phase 1 Beginner Foundation: strictly 2–3 gentle foundational movements (NOT all exercises on Day 1!)
    const candidates = ['squats', 'reverse_lunges', 'calf_raises', 'plank', 'high_knees']
    selectedDefs = candidates.map(pickDef).filter(d => isSafe(d))
    if (selectedDefs.length === 0) selectedDefs = [pickDef('calf_raises'), pickDef('plank')].filter(Boolean)
    const maxCount = (dayNum <= 2 || veryTired || minutesPerDay <= 15) ? 3 : (minutesPerDay >= 25 ? 4 : 3)
    selectedDefs = selectedDefs.slice(0, maxCount)
  } else if (effectivePhase === 2) {
    // Phase 2 Build Consistency: squats, reverse lunges, calf raises, low-impact jacks/cardio, crunches
    const candidates = ['squats', 'reverse_lunges', 'jumping_jacks', 'crunches', 'calf_raises', 'plank']
    selectedDefs = candidates.map(pickDef).filter(d => isSafe(d))
    const maxCount = minutesPerDay >= 25 ? 4 : 3
    selectedDefs = selectedDefs.slice(0, maxCount)
  } else if (effectivePhase === 3) {
    // Phase 3 Progressive Training: add lunges/cardio intervals/core, optionally jump_squats ONLY if tier >= 2 & safe
    const candidates = [
      tier >= 2 ? 'jump_squats' : 'squats',
      'lunges',
      'high_knees',
      'mountain_climbers',
      'crunches',
      'leg_raises',
      'sit_ups'
    ]
    selectedDefs = candidates.map(pickDef).filter(d => isSafe(d))
    if (selectedDefs.length < 3) {
      for (const fallbackId of ['squats', 'reverse_lunges', 'calf_raises', 'plank']) {
        const f = pickDef(fallbackId)
        if (f && isSafe(f) && !selectedDefs.some(x => x.id === f.id)) selectedDefs.push(f)
      }
    }
    const maxCount = minutesPerDay >= 30 ? 5 : 4
    selectedDefs = selectedDefs.slice(0, maxCount)
  } else {
    // Phase 4 Improved Fitness: goal-tuned mix across lower body, cardio intervals, and core
    const candidates = goal === 'fat_loss'
      ? ['jump_squats', 'lunges', 'high_knees', 'mountain_climbers', 'bicycle_crunches', 'russian_twists', 'plank']
      : ['squats', 'reverse_lunges', 'jumping_jacks', 'mountain_climbers', 'leg_raises', 'flutter_kicks', 'plank']
    selectedDefs = candidates.map(pickDef).filter(d => isSafe(d))
    if (selectedDefs.length < 3) {
      for (const fallbackId of ['squats', 'reverse_lunges', 'calf_raises', 'crunches', 'plank']) {
        const f = pickDef(fallbackId)
        if (f && isSafe(f) && !selectedDefs.some(x => x.id === f.id)) selectedDefs.push(f)
      }
    }
    const maxCount = minutesPerDay >= 30 ? 5 : 4
    selectedDefs = selectedDefs.slice(0, maxCount)
  }

  // Fallback safeguard: always offer at least 2 exercises unless knee/back block everything
  if (selectedDefs.length === 0) {
    selectedDefs = [pickDef('calf_raises'), pickDef('plank')].filter(Boolean)
  }

  // Volume calculation: scaled conservatively with recovery & progression tier (never increase everything at once)
  const restSec = veryTired ? 90 : effectivePhase === 1 ? 75 : (effectivePhase >= 3 && tier >= 2 ? 45 : 60)
  const restGuidance = veryTired
    ? '90 seconds slow breathing between sets'
    : effectivePhase === 1
      ? '60–90 seconds as appropriate'
      : `${restSec} seconds between sets`

  const exercises = selectedDefs.map((def, idx) => {
    const aiMeta = getExerciseById(def.id) || {}
    const isHold = aiMeta.mode === 'hold'
    const baseSets = veryTired ? 1 : (def.defaultBeginnerSets || 2)
    // Only bump sets on 1 movement at a time once tier >= 1 and feeling good
    const setBonus = (!veryTired && !slightlyTired && tier >= 1 && idx === 0) ? 1 : 0
    const tierExtraSets = (!veryTired && !slightlyTired && tier >= 2 && idx === 1) ? 1 : 0
    const targetSets = Math.min(4, baseSets + setBonus + tierExtraSets)

    const baseReps = def.defaultBeginnerReps || 8
    const repBonus = veryTired ? -2 : (!slightlyTired && tier >= 1 ? Math.min(4, tier * 2) : 0)
    const targetReps = isHold ? 1 : Math.max(5, Math.min(18, baseReps + repBonus))
    const baseHold = def.defaultBeginnerDurationSec || 20
    const targetDurationSec = isHold ? Math.max(15, Math.min(50, baseHold + (veryTired ? -5 : tier * 5))) : undefined

    const difficulty = veryTired
      ? 'Gentle Recovery'
      : effectivePhase === 1
        ? 'Beginner'
        : effectivePhase === 2
          ? 'Light-Moderate'
          : effectivePhase === 3
            ? 'Moderate'
            : 'Progressive'

    return {
      exerciseId: def.id,
      name: aiMeta.name || def.id,
      category: aiMeta.category || def.group,
      mode: aiMeta.mode || 'reps',
      cameraReady: !!aiMeta.cameraReady,
      compatibilityReason: aiMeta.compatibilityReason || '',
      demonstration: def.demonstration || aiMeta.placementGuide || '',
      variation: def.variationLabel || null,
      targetSets,
      targetReps,
      targetDurationSec: targetDurationSec || null,
      restSec,
      difficulty
    }
  })

  // Estimate workout time realistically (~2.5 min per movement + warm-up/cool-down, bounded by minutesPerDay)
  const rawMinutes = Math.round(4 + exercises.reduce((sum, ex) => sum + (ex.targetSets * 1.4), 0))
  const estimatedMinutes = Math.min(minutesPerDay, Math.max(8, rawMinutes))

  const reasons = []
  if (veryTired) {
    reasons.push('Scaled back to low-volume recovery work because you reported feeling very tired.')
  } else if (slightlyTired) {
    reasons.push('Holding steady volume without increasing difficulty because you feel slightly tired.')
  } else if (didCompleteYesterday === false && completedDaysCount > 0) {
    reasons.push('Holding baseline movements cleanly after an off day before adding intensity.')
  } else if (tier > 0 && effectivePhase > 1) {
    reasons.push('Gradually progressed volume based on strong recent workout completion and good recovery.')
  } else {
    reasons.push(`Beginner Foundation tailored for ${minutesPerDay} min/day without overloading Day ${dayNum}.`)
  }

  if (avoidTags.size > 0) {
    reasons.push(`Filtered exercises to respect noted limitations (${Array.from(avoidTags).join(', ')}).`)
  }
  if (weightAnalysis?.trend === 'losing') {
    reasons.push('Weekly weight average is already trending downward — keeping workout volume sustainable rather than rushing intensity.')
  }

  return {
    dayNumber: dayNum,
    date,
    header: dayCode,
    phase,
    isRestDay: false,
    restType: null,
    difficulty: veryTired ? 'Recovery Scaled' : phase.phase === 1 ? 'Beginner' : phase.phase === 2 ? 'Light-Moderate' : 'Moderate',
    estimatedMinutes,
    restGuidance,
    restSec,
    exercises,
    adaptationReason: reasons.join(' '),
    disclaimer: dayNum === 30 ? 'Day 30 milestone — celebrate consistency and review your final progress report below!' : null
  }
}

/**
 * Builds Day 1..30 progress grid + 4 separate honest indicator summaries.
 */
export function buildProgramDashboard({
  program = {},
  unifiedWeightLogs = [],
  todayDate = new Date().toISOString().slice(0, 10)
} = {}) {
  const onboarding = program.onboarding || {}
  const startDate = program.programStartDate || program.program_start_date || todayDate
  const completedDaysMap = program.completedDays || program.completed_days || {}
  const dailyCheckinsMap = program.dailyCheckins || program.daily_checkins || {}
  const dailyPlansMap = program.dailyPlans || program.daily_plans || {}

  const weightByDate = new Map(unifiedWeightLogs.map(w => [w.date, w]))
  const weightAnalysis = analyzeWeightLogs(unifiedWeightLogs)

  const avg = arr => arr.length > 0 ? Math.round((arr.reduce((s, x) => s + x, 0) / arr.length) * 100) / 100 : null

  const days = []
  let completedWorkoutsCount = 0
  let recoveryDaysCount = 0
  let totalSetsCompleted = 0
  let totalRepsCompleted = 0
  let totalDurationSec = 0
  let scheduledWorkoutDaysUpToToday = 0

  const pattern = makeScheduledTrainingPattern(onboarding.daysPerWeek || 4)
  const rawDayIdxToday = Math.max(1, Math.min(30, diffDaysISO(startDate, todayDate) + 1))

  for (let i = 1; i <= 30; i++) {
    const date = isoDateOffset(startDate, i - 1)
    const checkin = dailyCheckinsMap[date] || dailyCheckinsMap[String(i)] || null
    const completion = completedDaysMap[date] || completedDaysMap[String(i)] || null
    const plan = dailyPlansMap[date] || dailyPlansMap[String(i)] || null
    const weightEntry = weightByDate.get(date) || null

    const winStart = isoDateOffset(date, -6)
    const winWeights = unifiedWeightLogs.filter(w => w.date >= winStart && w.date <= date).map(w => w.weight_kg)
    const weeklyAvgKg = avg(winWeights)

    const isScheduledRest = !pattern[(i - 1) % 7] && i !== 1
    let status = 'upcoming'
    if (completion && Array.isArray(completion.exercises) && completion.exercises.length > 0) {
      status = 'completed'
      completedWorkoutsCount++
      totalSetsCompleted += Number(completion.totalSets) || 0
      totalRepsCompleted += Number(completion.totalReps) || 0
      totalDurationSec += Number(completion.durationSec) || 0
    } else if (completion?.isRestAcknowledged || checkin?.status === 'pain_discomfort' || plan?.isRestDay) {
      status = 'recovery'
      recoveryDaysCount++
    } else if (i < rawDayIdxToday) {
      status = isScheduledRest ? 'recovery' : 'missed'
      if (isScheduledRest) recoveryDaysCount++
    } else if (i === rawDayIdxToday) {
      status = isScheduledRest ? 'recovery' : 'today'
    }

    if (i <= rawDayIdxToday && !isScheduledRest && status !== 'recovery') {
      scheduledWorkoutDaysUpToToday++
    }

    days.push({
      dayNumber: i,
      date,
      phase: getPhaseForDay(i),
      status,
      completedExercises: completion?.exercises || [],
      totalSets: Number(completion?.totalSets) || 0,
      totalReps: Number(completion?.totalReps) || 0,
      durationSec: Number(completion?.durationSec) || 0,
      weightKg: weightEntry ? weightEntry.weight_kg : null,
      weeklyAvgKg,
      recoveryStatus: checkin?.status || null,
      planHeader: plan?.header || `DAY ${String(i).padStart(2, '0')}`
    })
  }

  const consistencyPct = scheduledWorkoutDaysUpToToday > 0
    ? Math.min(100, Math.round((completedWorkoutsCount / scheduledWorkoutDaysUpToToday) * 100))
    : null

  // Performance summary: compare earliest completed session total reps vs latest
  const completedList = days.filter(d => d.status === 'completed')
  let performanceSummary = 'Not enough workouts logged yet'
  if (completedList.length >= 2) {
    const first = completedList[0]
    const last = completedList[completedList.length - 1]
    performanceSummary = `Total reps/workout moved from ${first.totalReps} (Day ${first.dayNumber}) to ${last.totalReps} (Day ${last.dayNumber}) across ${completedList.length} sessions.`
  } else if (completedList.length === 1) {
    performanceSummary = `${completedList[0].totalReps} reps across ${completedList[0].totalSets} sets on Day ${completedList[0].dayNumber}. Complete more days to track progression.`
  }

  const bodyFat = program.bodyFatEstimate || program.body_fat_estimate || null

  return {
    currentDayNumber: rawDayIdxToday,
    days,
    totals: {
      completedWorkoutsCount,
      recoveryDaysCount,
      totalSetsCompleted,
      totalRepsCompleted,
      totalDurationMin: Math.round(totalDurationSec / 60),
      consistencyPct
    },
    indicators: {
      weightTrend: {
        label: 'Weight Trend',
        value: weightAnalysis.weeklyAvgDeltaKg != null
          ? `${weightAnalysis.weeklyAvgDeltaKg >= 0 ? '+' : ''}${weightAnalysis.weeklyAvgDeltaKg} kg / wk`
          : (weightAnalysis.currentWeekAvgKg != null ? `${weightAnalysis.currentWeekAvgKg} kg 7-day avg` : 'Not enough data'),
        subtext: weightAnalysis.headline,
        measured: true
      },
      consistency: {
        label: 'Workout Consistency',
        value: consistencyPct != null ? `${completedWorkoutsCount}/${scheduledWorkoutDaysUpToToday} (${consistencyPct}%)` : `${completedWorkoutsCount} workouts`,
        subtext: `${recoveryDaysCount} scheduled recovery / rest days honored`,
        measured: true
      },
      performance: {
        label: 'Exercise Performance',
        value: completedList.length > 0 ? `${totalRepsCompleted} total reps` : 'Not enough data',
        subtext: performanceSummary,
        measured: true
      },
      bodyFatRange: {
        label: 'Estimated Body-Fat Range',
        value: bodyFat?.rangeLabel || 'Pending chart comparison',
        subtext: bodyFat?.estimatedAt
          ? `Self-reported visual estimate on ${String(bodyFat.estimatedAt).slice(0, 10)} (approx.)`
          : 'Upload reference chart to select an approximate visual range',
        measured: false
      }
    }
  }
}

/**
 * Generates honest Day 30 Final Progress Report distinguishing measured vs estimated values.
 */
export function generateDay30Report({ program = {}, unifiedWeightLogs = [], todayDate = new Date().toISOString().slice(0, 10) } = {}) {
  const dashboard = buildProgramDashboard({ program, unifiedWeightLogs, todayDate })
  const weightAnalysis = analyzeWeightLogs(unifiedWeightLogs)
  const startDate = program.programStartDate || program.program_start_date || todayDate
  const endDate = isoDateOffset(startDate, 29)

  // Filter weight logs inside program window for program-specific delta when available
  const windowLogs = unifiedWeightLogs.filter(w => w.date >= startDate && w.date <= todayDate)
  const startingWeight = program.startingWeightKg
    ?? program.starting_weight_kg
    ?? windowLogs[0]?.weight_kg
    ?? weightAnalysis.starting?.weight_kg
    ?? null
  const latestWeight = windowLogs.length > 0
    ? windowLogs[windowLogs.length - 1].weight_kg
    : (weightAnalysis.latest?.weight_kg ?? null)

  // Weekly average change: compare first 7 days vs final 7 days of program
  const avg = arr => arr.length > 0 ? Math.round((arr.reduce((s, x) => s + x.weight_kg, 0) / arr.length) * 100) / 100 : null
  const firstWeekEnd = isoDateOffset(startDate, 6)
  const firstWeekLogs = windowLogs.filter(w => w.date <= firstWeekEnd)
  const lastWeekStart = isoDateOffset(windowLogs.length > 0 ? windowLogs[windowLogs.length - 1].date : todayDate, -6)
  const lastWeekLogs = windowLogs.filter(w => w.date >= lastWeekStart)

  const firstWeekAvg = avg(firstWeekLogs)
  const lastWeekAvg = avg(lastWeekLogs)
  const weeklyAvgChange = (firstWeekAvg != null && lastWeekAvg != null && windowLogs.length >= 4 && lastWeekLogs[lastWeekLogs.length - 1].date > firstWeekEnd)
    ? Math.round((lastWeekAvg - firstWeekAvg) * 100) / 100
    : weightAnalysis.weeklyAvgDeltaKg

  // Self-reported body-fat estimates history
  const bfHistory = Array.isArray(program.bodyFatHistory || program.body_fat_history)
    ? (program.bodyFatHistory || program.body_fat_history)
    : []
  const currentBf = program.bodyFatEstimate || program.body_fat_estimate || null
  const startingBfEstimate = bfHistory[0]?.rangeLabel || currentBf?.rangeLabel || null
  const latestBfEstimate = bfHistory.length > 0 ? bfHistory[bfHistory.length - 1].rangeLabel : (currentBf?.rangeLabel || null)

  // Recovery observations across checkins
  const checkins = Object.values(program.dailyCheckins || program.daily_checkins || {})
  const painCount = checkins.filter(c => c?.status === 'pain_discomfort').length
  const tiredCount = checkins.filter(c => c?.status === 'very_tired' || c?.status === 'slightly_tired').length
  let recoveryObservation = 'Not enough data'
  if (checkins.length > 0) {
    if (painCount > 0) {
      recoveryObservation = `${painCount} pain check-in(s) logged and protected via recovery adjustments. Prioritize pain-free form checks before adding load.`
    } else if (tiredCount > Math.ceil(checkins.length / 2)) {
      recoveryObservation = `Fatigue was reported on ${tiredCount} of ${checkins.length} check-ins — prioritize sleep and spacing sessions before higher intensity.`
    } else {
      recoveryObservation = `Strong recovery profile across ${checkins.length} check-ins (${checkins.length - tiredCount} energized days).`
    }
  }

  // Exercise performance improvement across matching exercises
  const completedDays = dashboard.days.filter(d => d.status === 'completed')
  let performanceNote = 'Not enough data'
  if (completedDays.length >= 2) {
    const firstDay = completedDays[0]
    const lastDay = completedDays[completedDays.length - 1]
    performanceNote = `Volume progressed from ${firstDay.totalSets} sets (${firstDay.totalReps} reps) on Day ${firstDay.dayNumber} to ${lastDay.totalSets} sets (${lastDay.totalReps} reps) on Day ${lastDay.dayNumber}.`
  }

  // Recommended next phase
  const consistency = dashboard.totals.consistencyPct
  let recommendedNextPhase = 'Continue Beginner Consistency (repeat Days 1–14 with refined form)'
  if (consistency != null && consistency >= 75 && completedDays.length >= 10 && painCount === 0) {
    recommendedNextPhase = 'Level Up to Progressive Training (30-Day Intermediate Transition)'
  } else if (completedDays.length >= 5) {
    recommendedNextPhase = 'Build Consistency Phase (3–4 steady sessions/week before high impact)'
  }

  return {
    programWindow: { startDate, endDate },
    measured: {
      startingWeightKg: startingWeight != null ? startingWeight : 'Not enough data',
      latestWeightKg: latestWeight != null ? latestWeight : 'Not enough data',
      weeklyAverageWeightChangeKg: weeklyAvgChange != null ? `${weeklyAvgChange >= 0 ? '+' : ''}${weeklyAvgChange} kg` : 'Not enough data',
      totalWorkoutDaysCompleted: dashboard.totals.completedWorkoutsCount,
      totalWorkoutDurationMin: dashboard.totals.totalDurationMin,
      consistencyPct: consistency != null ? `${consistency}%` : 'Not enough data',
      performanceImprovements: performanceNote,
      recoveryObservations: recoveryObservation
    },
    estimates: {
      startingBodyFatEstimate: startingBfEstimate || 'Not enough data',
      latestBodyFatEstimate: latestBfEstimate || 'Not enough data',
      recommendedNextPhase,
      disclaimer: 'Weight metrics come from recorded logs; body-fat ranges are approximate self-reported chart selections, not medical scans. Future progress is not guaranteed.'
    }
  }
}
