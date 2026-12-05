/**
 * Home 3D Muscle Dashboard & Muscle Training Balance Domain Logic
 *
 * Pure, testable exercise-to-muscle resolution connecting IRONX workout
 * history and scheduled workouts to 14 selectable anatomical muscle groups
 * and the 6-group Muscle Training Balance overview.
 */

import { EXIDX } from './exercises.js'
import { INITIAL_PREDEFINED_EXERCISES, getTodayScheduledWorkout } from './customPlanner.js'
import { musclesOf } from './muscles.js'
import { todayISO } from './format.js'

export const DASHBOARD_MUSCLES = [
  // Front-visible primary & shared muscles
  {
    id: 'chest',
    label: 'Chest',
    anatomical: 'Pectoralis Major',
    primaryView: 'front',
    views: ['front'],
    group: 'chest',
    starterExercises: ['Barbell Bench Press', 'Incline Dumbbell Press', 'Push-Ups']
  },
  {
    id: 'front-delts',
    label: 'Front Shoulders',
    anatomical: 'Anterior Deltoids',
    primaryView: 'front',
    views: ['front'],
    group: 'shoulders',
    starterExercises: ['Overhead Press', 'Dumbbell Shoulder Press', 'Front Raises']
  },
  {
    id: 'side-delts',
    label: 'Side Shoulders',
    anatomical: 'Lateral Deltoids',
    primaryView: 'front',
    views: ['front', 'back'],
    group: 'shoulders',
    starterExercises: ['Lateral Raises', 'Cable Lateral Raise', 'Upright Row']
  },
  {
    id: 'biceps',
    label: 'Biceps',
    anatomical: 'Biceps Brachii',
    primaryView: 'front',
    views: ['front'],
    group: 'arms',
    starterExercises: ['Barbell Curl', 'Dumbbell Hammer Curl', 'Incline Curl']
  },
  {
    id: 'abs',
    label: 'Abs',
    anatomical: 'Rectus Abdominis',
    primaryView: 'front',
    views: ['front'],
    group: 'core',
    starterExercises: ['Hanging Leg Raises', 'Plank', 'Cable Crunches']
  },
  {
    id: 'quadriceps',
    label: 'Quadriceps',
    anatomical: 'Rectus Femoris & Vasti',
    primaryView: 'front',
    views: ['front'],
    group: 'legs',
    starterExercises: ['Barbell Squat', 'Leg Press', 'Leg Extensions']
  },
  // Back-visible primary & shared muscles
  {
    id: 'traps',
    label: 'Trapezius',
    anatomical: 'Upper & Middle Trapezius',
    primaryView: 'back',
    views: ['back', 'front'],
    group: 'back',
    starterExercises: ['Dumbbell Shrugs', 'Barbell Row', 'Face Pulls']
  },
  {
    id: 'rear-delts',
    label: 'Rear Shoulders',
    anatomical: 'Posterior Deltoids',
    primaryView: 'back',
    views: ['back'],
    group: 'shoulders',
    starterExercises: ['Rear Delt Fly', 'Face Pulls', 'Reverse Pec Deck']
  },
  {
    id: 'lats',
    label: 'Lats',
    anatomical: 'Latissimus Dorsi',
    primaryView: 'back',
    views: ['back'],
    group: 'back',
    starterExercises: ['Lat Pulldown', 'Pull-Ups', 'Single-Arm Dumbbell Row']
  },
  {
    id: 'lower-back',
    label: 'Lower Back',
    anatomical: 'Erector Spinae',
    primaryView: 'back',
    views: ['back'],
    group: 'back',
    starterExercises: ['Conventional Deadlift', 'Back Extensions', 'Good Mornings']
  },
  {
    id: 'triceps',
    label: 'Triceps',
    anatomical: 'Triceps Brachii',
    primaryView: 'back',
    views: ['back'],
    group: 'arms',
    starterExercises: ['Triceps Pushdowns', 'Overhead Triceps Extension', 'Skull Crushers']
  },
  {
    id: 'glutes',
    label: 'Glutes',
    anatomical: 'Gluteus Maximus & Medius',
    primaryView: 'back',
    views: ['back'],
    group: 'legs',
    starterExercises: ['Barbell Hip Thrust', 'Romanian Deadlift', 'Walking Lunges']
  },
  {
    id: 'hamstrings',
    label: 'Hamstrings',
    anatomical: 'Biceps Femoris & Semitendinosus',
    primaryView: 'back',
    views: ['back'],
    group: 'legs',
    starterExercises: ['Romanian Deadlift', 'Seated Leg Curl', 'Lying Leg Curl']
  },
  {
    id: 'calves',
    label: 'Calves',
    anatomical: 'Gastrocnemius & Soleus',
    primaryView: 'back',
    views: ['back', 'front'],
    group: 'legs',
    starterExercises: ['Standing Calf Raises', 'Seated Calf Raises', 'Donkey Calf Raises']
  }
]

export const DASHBOARD_MUSCLE_MAP = Object.fromEntries(
  DASHBOARD_MUSCLES.map(m => [m.id, m])
)

export const BALANCE_GROUPS = [
  { key: 'chest', label: 'Chest', muscles: ['chest'], minRecoveryDays: 2 },
  { key: 'back', label: 'Back', muscles: ['lats', 'traps', 'lower-back'], minRecoveryDays: 2 },
  { key: 'shoulders', label: 'Shoulders', muscles: ['front-delts', 'side-delts', 'rear-delts'], minRecoveryDays: 2 },
  { key: 'arms', label: 'Arms', muscles: ['biceps', 'triceps'], minRecoveryDays: 2 },
  { key: 'core', label: 'Core', muscles: ['abs'], minRecoveryDays: 1 },
  { key: 'legs', label: 'Legs', muscles: ['quadriceps', 'hamstrings', 'glutes', 'calves'], minRecoveryDays: 2 }
]

/**
 * Normalizes any date string / Date / timestamp into YYYY-MM-DD.
 */
export function normalizeWorkoutISO(val) {
  if (!val) return ''
  if (typeof val === 'string') {
    const s = val.trim()
    if (s.length >= 10 && s[4] === '-' && s[7] === '-') return s.slice(0, 10)
  }
  try {
    const dt = val instanceof Date ? val : new Date(val)
    if (isNaN(dt.getTime())) return ''
    const y = dt.getFullYear()
    const m = String(dt.getMonth() + 1).padStart(2, '0')
    const d = String(dt.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  } catch {
    return ''
  }
}

function diffDaysISO(earlierISO, laterISO) {
  if (!earlierISO || !laterISO) return null
  try {
    const [y1, m1, d1] = earlierISO.split('-').map(Number)
    const [y2, m2, d2] = laterISO.split('-').map(Number)
    const a = Date.UTC(y1, m1 - 1, d1)
    const b = Date.UTC(y2, m2 - 1, d2)
    return Math.round((b - a) / 86400000)
  } catch {
    return null
  }
}

function getExerciseName(entryOrEx, customEx = []) {
  if (!entryOrEx) return 'Exercise'
  const id = String(entryOrEx.id || '')
  const lib = id && EXIDX ? EXIDX[id] : null
  const predefined = id && Array.isArray(INITIAL_PREDEFINED_EXERCISES)
    ? INITIAL_PREDEFINED_EXERCISES.find(p => p.id === id)
    : null
  const custom = id && Array.isArray(customEx)
    ? customEx.find(c => c.id === id)
    : null
  return (
    entryOrEx.name ||
    (entryOrEx.n && !entryOrEx.missing ? entryOrEx.n : '') ||
    lib?.n ||
    predefined?.name ||
    custom?.n ||
    custom?.name ||
    id ||
    'Exercise'
  )
}

/**
 * Maps an exercise entry or template item to the 14 anatomical muscles with weights.
 * Distinguishes Front, Side, and Rear Deltoids, Trapezius, Lats, Lower Back, etc.
 */
export function resolveDashboardExerciseMuscles(entryOrEx, customEx = []) {
  if (!entryOrEx) return {}

  const id = String(entryOrEx.id || '')
  const lib = id && EXIDX ? EXIDX[id] : null
  const predefined = id && Array.isArray(INITIAL_PREDEFINED_EXERCISES)
    ? INITIAL_PREDEFINED_EXERCISES.find(p => p.id === id)
    : null
  const custom = id && Array.isArray(customEx)
    ? customEx.find(c => c.id === id)
    : null

  const nameRaw = getExerciseName(entryOrEx, customEx)
  const text = `${id} ${nameRaw}`.toLowerCase()
  const out = {}

  const add = (slug, weight) => {
    if (!DASHBOARD_MUSCLE_MAP[slug]) return
    out[slug] = Math.max(out[slug] || 0, weight)
  }

  // 1. Specific biomechanical movement patterns (high specificity first)
  if (/rear delt|reverse fly|reverse pec deck|face pull|bent[- ]?over.*raise|bent[- ]?over fly/i.test(text)) {
    add('rear-delts', 1)
    add('traps', /face pull/i.test(text) ? 0.6 : 0.4)
  } else if (/lateral raise|side raise|cable lateral|side delt/i.test(text)) {
    add('side-delts', 1)
    add('front-delts', 0.35)
    add('traps', 0.35)
  } else if (/upright row/i.test(text)) {
    add('side-delts', 1)
    add('traps', 0.65)
    add('front-delts', 0.4)
  } else if (/front raise|anterior raise|plate raise/i.test(text)) {
    add('front-delts', 1)
    add('side-delts', 0.4)
  } else if (/overhead press|shoulder press|military press|arnold press|push press|landmine press/i.test(text)) {
    add('front-delts', 1)
    add('side-delts', 0.55)
    add('triceps', 0.45)
  }

  if (/shrug|trap bar.*shrug|upper trap/i.test(text)) {
    add('traps', 1)
  }

  if (/romanian deadlift|\brdl\b|stiff[- ]?leg deadlift|straight[- ]?leg deadlift/i.test(text)) {
    add('hamstrings', 1)
    add('glutes', 0.6)
    add('lower-back', 0.45)
  } else if (/deadlift|rack pull/i.test(text)) {
    add('lower-back', 1)
    add('glutes', 0.7)
    add('hamstrings', 0.65)
    add('traps', 0.55)
    add('lats', 0.45)
  } else if (/back extension|hyperextension|good morning|erector|superman/i.test(text)) {
    add('lower-back', 1)
    add('glutes', 0.5)
    add('hamstrings', 0.4)
  }

  if (/lat pulldown|lat pull|pull[- ]?up|chin[- ]?up|straight[- ]?arm pulldown|pullover/i.test(text)) {
    add('lats', 1)
    add('biceps', /straight[- ]?arm|pullover/i.test(text) ? 0.2 : 0.5)
    add('rear-delts', 0.35)
    add('traps', 0.35)
  }
  if (/barbell row|dumbbell row|cable row|seated row|t[- ]?bar row|pendlay|seal row|bent[- ]?over row/i.test(text)) {
    add('lats', 1)
    add('traps', 0.65)
    add('rear-delts', 0.5)
    add('biceps', 0.45)
    if (/barbell|bent[- ]?over|pendlay/i.test(text)) {
      add('lower-back', 0.35)
    }
  }

  if (/close[- ]?grip.*bench|tricep|skull\s?crusher|pushdown|kickback|french press|overhead extension/i.test(text)) {
    add('triceps', 1)
    if (/close[- ]?grip.*bench/i.test(text)) add('chest', 0.45)
  } else if (/dip/i.test(text)) {
    if (/tricep|bench dip/i.test(text)) {
      add('triceps', 1)
      add('front-delts', 0.35)
      add('chest', 0.35)
    } else {
      add('chest', 1)
      add('triceps', 0.65)
      add('front-delts', 0.45)
    }
  } else if (/bench press|chest press|push[- ]?up|pec|chest fly|dumbbell fly|cable cross/i.test(text)) {
    add('chest', 1)
    if (!/fly|pec deck|cross/i.test(text)) {
      add('triceps', 0.45)
      add('front-delts', 0.5)
    } else {
      add('front-delts', 0.35)
    }
  }

  if (/\bcurl\b|bicep|hammer curl|preacher|concentration curl/i.test(text) && !/leg curl|hamstring curl/i.test(text)) {
    add('biceps', 1)
  }

  if (/leg extension/i.test(text)) {
    add('quadriceps', 1)
  } else if (/squat|leg press|lunge|split squat|step[- ]?up|hack squat|sissy squat/i.test(text)) {
    add('quadriceps', 1)
    add('glutes', 0.65)
    add('hamstrings', 0.35)
  }
  if (/leg curl|hamstring|nordic/i.test(text)) {
    add('hamstrings', 1)
    add('calves', 0.3)
  }
  if (/hip thrust|glute|bridge|abductor|donkey kick/i.test(text)) {
    add('glutes', 1)
    if (/hip thrust/i.test(text)) add('hamstrings', 0.35)
  }
  if (/calf|calves|soleus|gastrocnemius/i.test(text)) {
    add('calves', 1)
  }
  if (/\bab\b|\babs\b|crunch|plank|sit[- ]?up|leg raise|russian twist|ab wheel|hollow|dead bug|pallof/i.test(text)) {
    add('abs', 1)
  }

  if (Object.keys(out).length > 0) return out

  // 2. Fallback to existing IRONX canonical musclesOf() mapping & bodyPart/category
  const baseMuscles = musclesOf(lib || predefined || custom || entryOrEx)
  const bp = String(
    entryOrEx.bodyPart || entryOrEx.bp || entryOrEx.category ||
    predefined?.category || custom?.bp || custom?.category || ''
  ).toLowerCase()

  const mapSlug = (legacySlug, weight) => {
    if (legacySlug === 'chest') add('chest', weight)
    else if (legacySlug === 'biceps') add('biceps', weight)
    else if (legacySlug === 'triceps') add('triceps', weight)
    else if (legacySlug === 'abs' || legacySlug === 'obliques' || legacySlug === 'serratus') add('abs', weight)
    else if (legacySlug === 'trapezius') add('traps', weight)
    else if (legacySlug === 'upper-back') {
      add('lats', weight)
      add('traps', weight * 0.45)
    } else if (legacySlug === 'lower-back') add('lower-back', weight)
    else if (legacySlug === 'gluteal') add('glutes', weight)
    else if (legacySlug === 'quadriceps') add('quadriceps', weight)
    else if (legacySlug === 'hamstring') add('hamstrings', weight)
    else if (legacySlug === 'calves') add('calves', weight)
    else if (legacySlug === 'deltoids') {
      add('front-delts', weight)
      add('side-delts', weight * 0.8)
    }
  }

  for (const [slug, w] of Object.entries(baseMuscles || {})) {
    mapSlug(slug, w)
  }

  if (Object.keys(out).length === 0 && bp) {
    if (bp.includes('chest')) { add('chest', 1); add('front-delts', 0.4); add('triceps', 0.4) }
    else if (bp.includes('shoulder') || bp.includes('delt')) { add('front-delts', 0.9); add('side-delts', 0.9); add('rear-delts', 0.6) }
    else if (bp.includes('back') || bp.includes('lat')) { add('lats', 1); add('traps', 0.5); add('biceps', 0.4) }
    else if (bp.includes('bicep')) { add('biceps', 1) }
    else if (bp.includes('tricep')) { add('triceps', 1) }
    else if (bp.includes('arm')) { add('biceps', 0.8); add('triceps', 0.8) }
    else if (bp.includes('quad')) { add('quadriceps', 1); add('glutes', 0.5) }
    else if (bp.includes('ham')) { add('hamstrings', 1); add('glutes', 0.5) }
    else if (bp.includes('glute')) { add('glutes', 1) }
    else if (bp.includes('calf')) { add('calves', 1) }
    else if (bp.includes('leg')) { add('quadriceps', 0.85); add('hamstrings', 0.75); add('glutes', 0.65); add('calves', 0.5) }
    else if (bp.includes('core') || bp.includes('ab')) { add('abs', 1) }
  }

  return out
}

function resolveScheduledDayWorkout(S, dateObj, targetStr) {
  let scheduled = null
  try {
    scheduled = getTodayScheduledWorkout(S, dateObj)
  } catch {}

  if ((!scheduled || scheduled.isRest || !scheduled.template) && S?.weeklySchedule) {
    const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
    const dayName = dayNames[dateObj.getDay()]
    const rawDay = S.weeklySchedule[dayName] || S.weeklySchedule[dateObj.getDay()]
    if (rawDay && rawDay !== 'rest') {
      const tpl = rawDay.template || (typeof rawDay === 'object' && Array.isArray(rawDay.exercises) ? rawDay : null)
      if (tpl) {
        scheduled = { isRest: false, isUnscheduled: false, template: tpl, templateId: tpl.id }
      }
    }
  }

  // Active in-progress workout on the current date contributes *planned* targets until completed sets/session save,
  // NEVER marking the workout completed just because the screen was opened.
  const isToday = targetStr === todayISO()
  if ((!scheduled || !scheduled.template) && isToday && S?.active && Array.isArray(S.active.entries)) {
    return {
      isRest: false,
      isUnscheduled: false,
      template: {
        id: S.active.id || 'active-planned',
        name: S.active.name || 'In Progress Session',
        exercises: S.active.entries
      }
    }
  }

  return scheduled || { isRest: false, isUnscheduled: true, template: null }
}

/**
 * Computes the complete Home 3D Muscle Dashboard state for a selected date.
 * Rules:
 * - Only saved, non-reset workouts in S.workouts with done === true sets mark muscles as `completed`.
 * - Scheduled workouts on targetDate mark uncompleted target muscles as `planned`.
 * - Tracks historical per-muscle lastWorkoutDate, exercises, sets & reps for inspector cards.
 */
export function computeHomeMuscleDashboard(S, targetDate = new Date()) {
  const targetStr = typeof targetDate === 'string'
    ? normalizeWorkoutISO(targetDate) || todayISO()
    : normalizeWorkoutISO(targetDate) || todayISO()

  const [ty, tm, td] = targetStr.split('-').map(Number)
  const dateObj = new Date(ty, (tm || 1) - 1, td || 1)
  const customEx = S?.customEx || []

  // Only genuine saved workouts (exclude resetStatus) sorted ascending then descending by date
  const validWorkouts = (S?.workouts || [])
    .filter(w => w && !w.resetStatus)
    .map(w => ({ w, iso: normalizeWorkoutISO(w.d || w.date || w.start) }))
    .filter(item => item.iso && item.iso <= targetStr)

  const completedTodayMuscles = {}
  const historicalByMuscle = {}
  const todayWorkoutNames = []
  let todayCompletedSets = 0
  let todayCompletedExercises = 0

  // Record saved completed sessions (earliest -> latest so latest overwrites "last*")
  const sortedAsc = [...validWorkouts].sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0))

  for (const { w, iso } of sortedAsc) {
    const isSelectedDate = iso === targetStr
    let workoutHasCompletedSet = false

    for (const entry of w.entries || []) {
      if (!entry) continue
      const doneSets = (entry.sets || []).filter(s => s && s.done === true)
      if (doneSets.length === 0) continue

      workoutHasCompletedSet = true
      const exName = getExerciseName(entry, customEx)
      const totalReps = doneSets.reduce((sum, s) => sum + (Number(s.r ?? s.reps) || 0), 0)
      const topWeight = doneSets.reduce((max, s) => Math.max(max, Number(s.w ?? s.weight) || 0), 0)
      const muscles = resolveDashboardExerciseMuscles(entry, customEx)

      if (isSelectedDate) {
        todayCompletedSets += doneSets.length
        todayCompletedExercises += 1
      }

      for (const [slug, weight] of Object.entries(muscles)) {
        if (!historicalByMuscle[slug] || historicalByMuscle[slug].lastWorkoutDate !== iso) {
          historicalByMuscle[slug] = {
            lastWorkoutDate: iso,
            workoutName: w.name || 'Workout',
            sets: 0,
            reps: 0,
            exercises: []
          }
        }
        const h = historicalByMuscle[slug]
        h.sets += doneSets.length
        h.reps += totalReps
        const existingHistEx = h.exercises.find(e => e.name === exName)
        if (existingHistEx) {
          existingHistEx.sets += doneSets.length
          existingHistEx.reps += totalReps
        } else {
          h.exercises.push({
            id: entry.id || exName,
            name: exName,
            sets: doneSets.length,
            reps: totalReps,
            topWeight: topWeight || null,
            isPrimary: weight >= 0.8
          })
        }

        if (isSelectedDate) {
          if (!completedTodayMuscles[slug]) {
            completedTodayMuscles[slug] = {
              sets: 0,
              reps: 0,
              workoutDate: iso,
              workoutName: w.name || 'Completed Workout',
              exercises: []
            }
          }
          const ct = completedTodayMuscles[slug]
          ct.sets += doneSets.length
          ct.reps += totalReps
          const existingTodayEx = ct.exercises.find(e => e.name === exName)
          if (existingTodayEx) {
            existingTodayEx.sets += doneSets.length
            existingTodayEx.reps += totalReps
          } else {
            ct.exercises.push({
              id: entry.id || exName,
              name: exName,
              sets: doneSets.length,
              reps: totalReps,
              topWeight: topWeight || null,
              isPrimary: weight >= 0.8
            })
          }
        }
      }
    }

    if (isSelectedDate && workoutHasCompletedSet && w.name) {
      todayWorkoutNames.push(w.name)
    }
  }

  // Gather scheduled/planned targets cleanly without marking anything completed
  const scheduled = resolveScheduledDayWorkout(S, dateObj, targetStr)
  const plannedTodayMuscles = {}
  if (scheduled && !scheduled.isRest && scheduled.template) {
    const items = scheduled.template.exercises || scheduled.template.ex || scheduled.template.entries || []
    for (const item of items) {
      if (!item) continue
      const exName = getExerciseName(item, customEx)
      const plannedSets = Array.isArray(item.sets) ? item.sets.length : (Number(item.sets) || 3)
      const plannedReps = Array.isArray(item.sets)
        ? item.sets.reduce((sum, s) => sum + (Number(s?.r ?? s?.reps) || 0), 0)
        : plannedSets * (Number(item.reps) || 10)
      const muscles = resolveDashboardExerciseMuscles(item, customEx)

      for (const [slug, weight] of Object.entries(muscles)) {
        if (!plannedTodayMuscles[slug]) {
          plannedTodayMuscles[slug] = {
            sets: 0,
            reps: 0,
            workoutName: scheduled.template.name || 'Scheduled Workout',
            exercises: []
          }
        }
        plannedTodayMuscles[slug].sets += plannedSets
        plannedTodayMuscles[slug].reps += plannedReps
        if (!plannedTodayMuscles[slug].exercises.some(e => e.name === exName)) {
          plannedTodayMuscles[slug].exercises.push({
            id: item.id || exName,
            name: exName,
            sets: plannedSets,
            reps: plannedReps,
            isPrimary: weight >= 0.8
          })
        }
      }
    }
  }

  // Build final state for every one of the 14 muscles
  const muscles = {}
  const completedIds = []
  const plannedIds = []

  for (const def of DASHBOARD_MUSCLES) {
    const completed = completedTodayMuscles[def.id]
    const planned = plannedTodayMuscles[def.id]
    const history = historicalByMuscle[def.id] || null
    const daysSinceLast = history ? diffDaysISO(history.lastWorkoutDate, targetStr) : null

    let status = 'untrained'
    if (completed) {
      status = 'completed'
      completedIds.push(def.id)
    } else if (planned) {
      status = 'planned'
      plannedIds.push(def.id)
    }

    let recentStatusLabel = 'Not Trained Yet'
    if (status === 'completed') {
      recentStatusLabel = 'Workout Completed'
    } else if (status === 'planned') {
      recentStatusLabel = 'Planned Today'
    } else if (daysSinceLast !== null && daysSinceLast <= 2) {
      recentStatusLabel = 'Recovery'
    } else if (daysSinceLast !== null && daysSinceLast <= 7) {
      recentStatusLabel = 'Recently Trained'
    }

    const activeExercises = completed?.exercises
      || planned?.exercises
      || history?.exercises
      || def.starterExercises.map(name => ({ id: name.toLowerCase(), name, sets: 0, reps: 0, isExample: true }))

    muscles[def.id] = {
      ...def,
      status, // 'completed' | 'planned' | 'untrained'
      recentStatusLabel,
      lastWorkoutDate: history?.lastWorkoutDate || null,
      daysSinceLast,
      completedSets: completed ? completed.sets : (history ? history.sets : 0),
      completedReps: completed ? completed.reps : (history ? history.reps : 0),
      todayCompletedSets: completed?.sets || 0,
      todayCompletedReps: completed?.reps || 0,
      plannedSets: planned?.sets || 0,
      plannedReps: planned?.reps || 0,
      relatedExercises: activeExercises,
      hasCompletedRecord: !!history
    }
  }

  return {
    targetDate: targetStr,
    hasCompletedWorkout: completedIds.length > 0,
    hasPlannedWorkout: plannedIds.length > 0,
    completedWorkoutName: todayWorkoutNames[0] || null,
    scheduledWorkoutName: (!scheduled?.isRest && scheduled?.template?.name) || null,
    isRestDay: !!scheduled?.isRest,
    todayCompletedSets,
    todayCompletedExercises,
    completedMuscleIds: completedIds,
    plannedMuscleIds: plannedIds,
    muscles
  }
}

/**
 * Computes the 6-group Muscle Training Balance summary strictly from saved completed workouts.
 * Prevents recommending immediate re-training when recovery requirements are not met.
 */
export function computeMuscleBalanceSummary(S, targetDate = new Date()) {
  const targetStr = typeof targetDate === 'string'
    ? normalizeWorkoutISO(targetDate) || todayISO()
    : normalizeWorkoutISO(targetDate) || todayISO()
  const customEx = S?.customEx || []

  const validWorkouts = (S?.workouts || [])
    .filter(w => w && !w.resetStatus)
    .map(w => ({ w, iso: normalizeWorkoutISO(w.d || w.date || w.start) }))
    .filter(item => item.iso && item.iso <= targetStr)

  const groupStats = {}
  for (const grp of BALANCE_GROUPS) {
    groupStats[grp.key] = {
      ...grp,
      sessions7dSet: new Set(),
      sessions30dSet: new Set(),
      totalSets7d: 0,
      lastTrainedDate: null
    }
  }

  for (const { w, iso } of validWorkouts) {
    const daysAgo = diffDaysISO(iso, targetStr)
    if (daysAgo === null || daysAgo < 0) continue

    const workoutKey = w.id || iso
    for (const entry of w.entries || []) {
      if (!entry) continue
      const doneSets = (entry.sets || []).filter(s => s && s.done === true)
      if (doneSets.length === 0) continue

      const muscles = resolveDashboardExerciseMuscles(entry, customEx)
      const hitGroups = new Set()
      for (const slug of Object.keys(muscles)) {
        const gKey = DASHBOARD_MUSCLE_MAP[slug]?.group
        if (gKey) hitGroups.add(gKey)
      }

      for (const gKey of hitGroups) {
        const st = groupStats[gKey]
        if (!st) continue
        if (!st.lastTrainedDate || iso > st.lastTrainedDate) {
          st.lastTrainedDate = iso
        }
        if (daysAgo <= 6) {
          st.sessions7dSet.add(workoutKey)
          st.totalSets7d += doneSets.length
        }
        if (daysAgo <= 29) {
          st.sessions30dSet.add(workoutKey)
        }
      }
    }
  }

  return BALANCE_GROUPS.map(grp => {
    const st = groupStats[grp.key]
    const daysSinceLast = st.lastTrainedDate ? diffDaysISO(st.lastTrainedDate, targetStr) : null
    const sessions7d = st.sessions7dSet.size
    const sessions30d = st.sessions30dSet.size

    let status = 'Not Trained Yet'
    let statusType = 'untrained'
    let recoveryBlocked = false

    if (daysSinceLast === 0) {
      status = 'Trained'
      statusType = 'trained'
      recoveryBlocked = true
    } else if (daysSinceLast !== null && daysSinceLast > 0 && daysSinceLast < grp.minRecoveryDays) {
      status = 'Recovery'
      statusType = 'recovery'
      recoveryBlocked = true
    } else if (daysSinceLast !== null && daysSinceLast <= 7) {
      status = 'Recently Trained'
      statusType = 'recent'
      recoveryBlocked = false
    }

    return {
      key: grp.key,
      label: grp.label,
      muscles: grp.muscles,
      sessions7d,
      sessions30d,
      totalSets7d: st.totalSets7d,
      lastTrainedDate: st.lastTrainedDate,
      daysSinceLast,
      status,
      statusType,
      recoveryBlocked
    }
  })
}
