/**
 * workoutSchedule.js
 * Advanced Workout Scheduling Engine for IRONX:
 * 1. Flexible Rolling Workout Rotation (Continuous sequence, cross-week persistence, missed workout rollover)
 * 2. Fixed Weekly Schedule (Day-by-day assignment with optional Shift Remaining policy)
 *
 * Supports configurable muscle group library, multi-muscle combinations,
 * persistent sequence cursor, and full status overrides (Completed, Missed, Rest, Skipped, Rescheduled).
 */

import { uid, todayISO, isoOf } from './format.js'
import { getUserTemplateById, getUserTemplates, DEFAULT_WORKOUT_TEMPLATES } from './customPlanner.js'

export const SCHEDULE_MODES = {
  FLEXIBLE_ROTATION: 'flexible_rotation',
  FIXED_WEEKLY: 'fixed_weekly'
}

export const MISSED_WORKOUT_POLICIES = {
  KEEP_FIXED: 'keep_fixed',
  SHIFT_REMAINING: 'shift_remaining'
}

export const WORKOUT_STATUSES = {
  PENDING: 'pending',
  COMPLETED: 'completed',
  MISSED: 'missed',
  REST: 'rest',
  SKIPPED: 'skipped',
  RESCHEDULED: 'rescheduled'
}

export const CONFIGURABLE_MUSCLE_GROUPS = [
  'Shoulders',
  'Chest',
  'Triceps',
  'Back',
  'Biceps',
  'Legs',
  'Abs',
  'Calves',
  'Forearms',
  'Traps',
  'Glutes',
  'Hamstrings',
  'Quadriceps',
  'Full Body',
  'Upper Body',
  'Lower Body'
]

export const PRESET_WORKOUT_GROUPS = [
  { id: 'grp_shoulder', name: 'Shoulder', muscleGroups: ['Shoulder'], emoji: 'dumbbell' },
  { id: 'grp_shoulders', name: 'Shoulders', muscleGroups: ['Shoulders'], emoji: 'dumbbell' },
  { id: 'grp_chest', name: 'Chest', muscleGroups: ['Chest'], emoji: 'dumbbell' },
  { id: 'grp_triceps', name: 'Triceps', muscleGroups: ['Triceps'], emoji: 'dumbbell' },
  { id: 'grp_back', name: 'Back', muscleGroups: ['Back'], emoji: 'dumbbell' },
  { id: 'grp_biceps', name: 'Biceps', muscleGroups: ['Biceps'], emoji: 'dumbbell' },
  { id: 'grp_legs', name: 'Legs', muscleGroups: ['Legs'], emoji: 'dumbbell' },
  { id: 'grp_abs', name: 'Abs', muscleGroups: ['Abs'], emoji: 'dumbbell' },
  { id: 'grp_chest_triceps', name: 'Chest + Triceps', muscleGroups: ['Chest', 'Triceps'], emoji: 'dumbbell' },
  { id: 'grp_back_biceps', name: 'Back + Biceps', muscleGroups: ['Back', 'Biceps'], emoji: 'dumbbell' },
  { id: 'grp_legs_abs', name: 'Legs + Abs', muscleGroups: ['Legs', 'Abs'], emoji: 'dumbbell' },
  { id: 'grp_upper', name: 'Upper Body', muscleGroups: ['Chest', 'Back', 'Shoulders', 'Arms'], emoji: 'dumbbell' },
  { id: 'grp_lower', name: 'Lower Body', muscleGroups: ['Legs', 'Glutes', 'Calves'], emoji: 'dumbbell' },
  { id: 'grp_cardio', name: 'Cardio', muscleGroups: ['Cardio'], emoji: 'figureRun' }
]

export const DEFAULT_ROTATION_SEQUENCE = [
  { id: 'seq_sh', name: 'Shoulder', category: 'Shoulder', muscleGroups: ['Shoulder'], templateId: null },
  { id: 'seq_ct', name: 'Chest + Triceps', category: 'Chest + Triceps', muscleGroups: ['Chest', 'Triceps'], templateId: null },
  { id: 'seq_bb', name: 'Back + Biceps', category: 'Back + Biceps', muscleGroups: ['Back', 'Biceps'], templateId: null },
  { id: 'seq_la', name: 'Legs + Abs', category: 'Legs + Abs', muscleGroups: ['Legs', 'Abs'], templateId: null }
]

export const DEFAULT_SCHEDULE_CONFIG = {
  mode: SCHEDULE_MODES.FLEXIBLE_ROTATION,
  missedWorkoutPolicy: MISSED_WORKOUT_POLICIES.KEEP_FIXED,
  restDays: [0], // 0 = Sunday (default rest day; trains 6 days/week)
  trainingDaysPerWeek: 6,
  rotationSequence: DEFAULT_ROTATION_SEQUENCE,
  cursor: 0,
  startDate: null,
  lastAdvancedAt: null,
  lastCompletedWorkoutId: null,
  statusOverrides: {} // { [isoDate]: { status, reason, workoutId, rescheduledTo, timestamp } }
}

/**
 * Returns the normalized schedule configuration for the user state.
 */
export function getScheduleConfig(S) {
  const cfg = S?.scheduleConfig || {}
  const rawSequence = Array.isArray(cfg.rotationSequence) && cfg.rotationSequence.length > 0
    ? cfg.rotationSequence
    : DEFAULT_ROTATION_SEQUENCE

  const sequence = rawSequence.map((item, idx) => ({
    id: item.id || `seq_${idx}_${uid()}`,
    name: item.name || 'Workout Group',
    category: item.category || item.name || 'Strength',
    muscleGroups: Array.isArray(item.muscleGroups) ? item.muscleGroups : [item.name || 'General'],
    templateId: item.templateId || null
  }))

  const rawCursor = Number(cfg.cursor)
  const cursor = (!isNaN(rawCursor) && rawCursor >= 0 && rawCursor < sequence.length)
    ? rawCursor
    : 0

  const mode = cfg.mode
    ? (cfg.mode === SCHEDULE_MODES.FIXED_WEEKLY ? SCHEDULE_MODES.FIXED_WEEKLY : SCHEDULE_MODES.FLEXIBLE_ROTATION)
    : SCHEDULE_MODES.FIXED_WEEKLY

  return {
    mode,
    missedWorkoutPolicy: cfg.missedWorkoutPolicy === MISSED_WORKOUT_POLICIES.SHIFT_REMAINING
      ? MISSED_WORKOUT_POLICIES.SHIFT_REMAINING
      : MISSED_WORKOUT_POLICIES.KEEP_FIXED,
    restDays: Array.isArray(cfg.restDays) ? cfg.restDays : [0],
    trainingDaysPerWeek: Number(cfg.trainingDaysPerWeek) || 6,
    rotationSequence: sequence,
    cursor,
    startDate: cfg.startDate || null,
    lastAdvancedAt: cfg.lastAdvancedAt || null,
    lastCompletedWorkoutId: cfg.lastCompletedWorkoutId || null,
    statusOverrides: cfg.statusOverrides && typeof cfg.statusOverrides === 'object' ? cfg.statusOverrides : {}
  }
}

/**
 * Persists updated schedule configuration in store.
 */
export function saveScheduleConfig(update, newConfig) {
  update(s => {
    const cur = getScheduleConfig(s)
    s.scheduleConfig = {
      ...cur,
      ...newConfig,
      updatedAt: new Date().toISOString()
    }
  })
}

/**
 * Resolves a date string or Date object to an ISO format YYYY-MM-DD and day index (0..6).
 */
export function resolveDateDetails(targetDate = new Date()) {
  const d = typeof targetDate === 'string'
    ? (targetDate.includes('T') ? new Date(targetDate) : new Date(targetDate + 'T00:00:00'))
    : targetDate
  const iso = isoOf(d)
  const weekdayIdx = d.getDay() // 0 = Sunday, 1 = Monday, etc.
  return { d, iso, weekdayIdx }
}

/**
 * Finds completed workout on a specific date from user history.
 */
export function findCompletedWorkoutOnDate(workouts = [], targetIso) {
  if (!Array.isArray(workouts)) return null
  return workouts.find(w => w && w.d === targetIso && !w.resetStatus && !w.archived && w.completed !== false) || null
}

/**
 * Finds user template associated with a group or templateId.
 */
export function resolveTemplateForGroup(S, templateId, groupName = '') {
  if (templateId) {
    const direct = getUserTemplateById(S, templateId)
    if (direct) return direct
  }

  const templates = getUserTemplates(S)
  if (groupName) {
    const norm = groupName.trim().toLowerCase().replace(/\s+/g, ' ')
    const singularNorm = norm.replace(/shoulders/g, 'shoulder')
    const keyNorm = norm.replace(/\s*\+\s*/g, '_')
    const singularKeyNorm = singularNorm.replace(/\s*\+\s*/g, '_')

    const matched = templates.find(t => {
      if (!t) return false
      const tName = (t.name || '').trim().toLowerCase().replace(/\s+/g, ' ')
      const tSingular = tName.replace(/shoulders/g, 'shoulder')
      return tName === norm || tSingular === singularNorm || tName === singularNorm
    })
    if (matched) return matched

    if (DEFAULT_WORKOUT_TEMPLATES) {
      for (const [key, defTpl] of Object.entries(DEFAULT_WORKOUT_TEMPLATES)) {
        if (!defTpl) continue
        const tplName = (defTpl.name || '').toLowerCase().replace(/\s+/g, ' ')
        const tplSingular = tplName.replace(/shoulders/g, 'shoulder')
        const tplCat = (defTpl.category || '').toLowerCase().replace(/\s+/g, ' ')
        const tplCatSingular = tplCat.replace(/shoulders/g, 'shoulder')
        const kLow = key.toLowerCase()

        if (
          tplName === norm ||
          tplSingular === singularNorm ||
          tplCat === norm ||
          tplCatSingular === singularNorm ||
          kLow === keyNorm ||
          kLow === singularKeyNorm ||
          (norm.includes('abs') && kLow === 'legs_abs') ||
          (norm.includes('legs') && (kLow === 'legs_abs' || kLow === 'legs_core'))
        ) {
          return defTpl
        }
      }
    }
  }

  return null
}

/**
 * Advanced Single Source of Truth: Determines scheduled workout for today or any target date.
 * Respects active scheduling mode (Flexible Rotation vs Fixed Weekly Schedule),
 * persistent sequence cursor, missed workout rules, rest days, and user overrides.
 */
export function getTodayScheduledWorkout(S, targetDate = new Date()) {
  const { iso, weekdayIdx } = resolveDateDetails(targetDate)
  const todayIso = todayISO()
  const cfg = getScheduleConfig(S)
  const isTargetToday = iso === todayIso
  const isPast = iso < todayIso

  // Check manual status override for this specific date
  const override = cfg.statusOverrides[iso]
  if (override) {
    if (override.status === WORKOUT_STATUSES.REST) {
      return {
        isRest: true,
        isUnscheduled: false,
        isMissed: false,
        isCompleted: false,
        status: WORKOUT_STATUSES.REST,
        name: 'Rest Day',
        template: null,
        templateId: 'rest',
        iso,
        weekdayIdx,
        mode: cfg.mode
      }
    }
    if (override.status === WORKOUT_STATUSES.MISSED) {
      return {
        isRest: false,
        isUnscheduled: false,
        isMissed: true,
        isCompleted: false,
        status: WORKOUT_STATUSES.MISSED,
        name: override.workoutName || 'Missed Workout',
        template: resolveTemplateForGroup(S, override.templateId, override.workoutName),
        templateId: override.templateId || null,
        iso,
        weekdayIdx,
        mode: cfg.mode
      }
    }
    if (override.status === WORKOUT_STATUSES.SKIPPED) {
      return {
        isRest: false,
        isUnscheduled: false,
        isMissed: false,
        isCompleted: false,
        status: WORKOUT_STATUSES.SKIPPED,
        name: override.workoutName || 'Skipped',
        template: null,
        templateId: null,
        iso,
        weekdayIdx,
        mode: cfg.mode
      }
    }
  }

  // Check completed workout history for this date
  const completedWorkout = findCompletedWorkoutOnDate(S?.workouts, iso)
  if (completedWorkout) {
    return {
      isRest: false,
      isUnscheduled: false,
      isMissed: false,
      isCompleted: true,
      status: WORKOUT_STATUSES.COMPLETED,
      name: completedWorkout.name || 'Completed Workout',
      template: resolveTemplateForGroup(S, completedWorkout.templateId, completedWorkout.name),
      templateId: completedWorkout.templateId || null,
      workout: completedWorkout,
      iso,
      weekdayIdx,
      mode: cfg.mode
    }
  }

  // 1. Check if the day is configured as an explicit Rest Day (e.g. Sunday)
  if (cfg.restDays.includes(weekdayIdx)) {
    return {
      isRest: true,
      isUnscheduled: false,
      isMissed: false,
      isCompleted: false,
      status: WORKOUT_STATUSES.REST,
      name: 'Rest & Recovery Day',
      template: null,
      templateId: 'rest',
      iso,
      weekdayIdx,
      mode: cfg.mode
    }
  }

  // 2. Mode A: Flexible Rolling Rotation
  if (cfg.mode === SCHEDULE_MODES.FLEXIBLE_ROTATION) {
    const seq = cfg.rotationSequence
    if (!seq || seq.length === 0) {
      return {
        isRest: false,
        isUnscheduled: true,
        isMissed: false,
        isCompleted: false,
        status: WORKOUT_STATUSES.PENDING,
        name: 'No Workout Sequence Configured',
        template: null,
        templateId: null,
        iso,
        weekdayIdx,
        mode: cfg.mode
      }
    }

    // Active item at current cursor
    const activeIndex = cfg.cursor % seq.length
    const activeItem = seq[activeIndex]
    const tpl = resolveTemplateForGroup(S, activeItem.templateId, activeItem.name)

    return {
      isRest: false,
      isUnscheduled: false,
      isMissed: false,
      isCompleted: false,
      status: WORKOUT_STATUSES.PENDING,
      name: activeItem.name,
      category: activeItem.category,
      muscleGroups: activeItem.muscleGroups,
      template: tpl,
      templateId: activeItem.templateId || tpl?.id || null,
      sequenceIndex: activeIndex,
      sequenceTotal: seq.length,
      iso,
      weekdayIdx,
      mode: cfg.mode
    }
  }

  // 3. Mode B: Fixed Weekly Schedule
  const weeklySched = S?.weeklySchedule || {}
  const dayPlan = S?.dayPlan || {}
  let assignedTemplateId = dayPlan[iso] !== undefined ? dayPlan[iso] : weeklySched[weekdayIdx]

  // Handle Missed Workout Policy: SHIFT_REMAINING
  if (cfg.missedWorkoutPolicy === MISSED_WORKOUT_POLICIES.SHIFT_REMAINING) {
    const resolvedShift = calculateShiftedWeeklyAssignment(S, cfg, iso, weekdayIdx)
    if (resolvedShift) {
      assignedTemplateId = resolvedShift.templateId
      if (resolvedShift.isRest) {
        return {
          isRest: true,
          isUnscheduled: false,
          isMissed: false,
          isCompleted: false,
          status: WORKOUT_STATUSES.REST,
          name: 'Rest Day',
          template: null,
          templateId: 'rest',
          iso,
          weekdayIdx,
          mode: cfg.mode,
          isShifted: true
        }
      }
    }
  }

  if (assignedTemplateId === 'rest') {
    return {
      isRest: true,
      isUnscheduled: false,
      isMissed: false,
      isCompleted: false,
      status: WORKOUT_STATUSES.REST,
      name: 'Rest Day',
      template: null,
      templateId: 'rest',
      iso,
      weekdayIdx,
      mode: cfg.mode
    }
  }

  if (!assignedTemplateId || assignedTemplateId === 'none' || assignedTemplateId === 'not_scheduled') {
    return {
      isRest: false,
      isUnscheduled: true,
      isMissed: isPast,
      isCompleted: false,
      status: isPast ? WORKOUT_STATUSES.MISSED : WORKOUT_STATUSES.PENDING,
      name: 'Not Scheduled',
      template: null,
      templateId: null,
      iso,
      weekdayIdx,
      mode: cfg.mode
    }
  }

  const tpl = resolveTemplateForGroup(S, assignedTemplateId)
  return {
    isRest: false,
    isUnscheduled: false,
    isMissed: isPast,
    isCompleted: false,
    status: isPast ? WORKOUT_STATUSES.MISSED : WORKOUT_STATUSES.PENDING,
    name: tpl?.name || 'Strength Workout',
    category: tpl?.category || 'Strength',
    template: tpl,
    templateId: assignedTemplateId,
    iso,
    weekdayIdx,
    mode: cfg.mode
  }
}

/**
 * Calculates temporary shifted assignment for Fixed Weekly Schedule when a prior day was missed.
 * Does NOT overwrite the recurring weekly schedule.
 */
function calculateShiftedWeeklyAssignment(S, cfg, targetIso, weekdayIdx) {
  const targetD = new Date(targetIso + 'T00:00:00')
  // Find Monday of current week
  const monday = new Date(targetD)
  monday.setDate(targetD.getDate() - ((targetD.getDay() + 6) % 7))

  const weeklySched = S?.weeklySchedule || {}
  const workouts = S?.workouts || []

  // Check from Monday up to yesterday
  let missedAssignments = []
  const curD = new Date(monday)
  while (curD < targetD) {
    const curIso = isoOf(curD)
    const curDayNum = curD.getDay()
    const scheduled = weeklySched[curDayNum]
    const isRest = scheduled === 'rest' || cfg.restDays.includes(curDayNum)
    const completed = findCompletedWorkoutOnDate(workouts, curIso)
    const override = cfg.statusOverrides[curIso]

    if (!isRest && scheduled && scheduled !== 'none' && !completed && override?.status !== WORKOUT_STATUSES.SKIPPED) {
      missedAssignments.push({ iso: curIso, templateId: scheduled, dayNum: curDayNum })
    }
    curD.setDate(curD.getDate() + 1)
  }

  if (missedAssignments.length === 0) return null

  // If there are missed workouts, the first missed workout shifts to today if today is a training day
  const latestMissed = missedAssignments[0]
  return {
    templateId: latestMissed.templateId,
    isRest: false,
    shiftedFromDay: latestMissed.dayNum
  }
}

/**
 * Advances the flexible rotation sequence cursor when a workout is completed.
 * Features idempotency guard to prevent duplicate advancements on reloads or double-clicks.
 */
export function advanceScheduleOnCompletion(update, workout) {
  if (!workout || !workout.id) return

  update(s => {
    const cfg = getScheduleConfig(s)
    if (cfg.mode !== SCHEDULE_MODES.FLEXIBLE_ROTATION) return

    // Prevent duplicate sequence advancement for the same workout session
    if (cfg.lastCompletedWorkoutId === workout.id) {
      return
    }

    const seq = cfg.rotationSequence
    if (!seq || seq.length === 0) return

    const newCursor = (cfg.cursor + 1) % seq.length
    s.scheduleConfig = {
      ...cfg,
      cursor: newCursor,
      lastAdvancedAt: new Date().toISOString(),
      lastCompletedWorkoutId: workout.id
    }
  })
}

/**
 * Explicitly skips the pending workout with user confirmation, advancing the sequence cursor.
 */
export function skipCurrentWorkout(update, targetDate = todayISO(), reason = 'User skipped workout') {
  update(s => {
    const cfg = getScheduleConfig(s)
    const seq = cfg.rotationSequence
    const currentItem = seq[cfg.cursor % seq.length]

    const newOverrides = {
      ...cfg.statusOverrides,
      [targetDate]: {
        status: WORKOUT_STATUSES.SKIPPED,
        workoutName: currentItem?.name || 'Workout',
        reason,
        timestamp: Date.now()
      }
    }

    const newCursor = cfg.mode === SCHEDULE_MODES.FLEXIBLE_ROTATION && seq.length > 0
      ? (cfg.cursor + 1) % seq.length
      : cfg.cursor

    s.scheduleConfig = {
      ...cfg,
      cursor: newCursor,
      statusOverrides: newOverrides,
      lastAdvancedAt: new Date().toISOString()
    }
  })
}

/**
 * Manually marks a specific day as Completed, Missed, Rest Day, Skipped, or Rescheduled.
 */
export function markWorkoutStatus(update, targetDate, status, details = {}) {
  update(s => {
    const cfg = getScheduleConfig(s)
    const newOverrides = {
      ...cfg.statusOverrides,
      [targetDate]: {
        status,
        ...details,
        timestamp: Date.now()
      }
    }

    // In Flexible Rotation:
    // If marking completed manually and not previously completed, advance cursor
    let newCursor = cfg.cursor
    if (status === WORKOUT_STATUSES.COMPLETED && cfg.mode === SCHEDULE_MODES.FLEXIBLE_ROTATION) {
      const seq = cfg.rotationSequence
      if (seq.length > 0) {
        newCursor = (cfg.cursor + 1) % seq.length
      }
    } else if (status === WORKOUT_STATUSES.SKIPPED && cfg.mode === SCHEDULE_MODES.FLEXIBLE_ROTATION) {
      const seq = cfg.rotationSequence
      if (seq.length > 0) {
        newCursor = (cfg.cursor + 1) % seq.length
      }
    }

    s.scheduleConfig = {
      ...cfg,
      cursor: newCursor,
      statusOverrides: newOverrides,
      lastAdvancedAt: new Date().toISOString()
    }
  })
}

/**
 * Adds a new workout group to the flexible rotation sequence.
 */
export function addSequenceGroup(update, groupData) {
  update(s => {
    const cfg = getScheduleConfig(s)
    const newGroup = {
      id: groupData.id || `seq_${uid()}`,
      name: (groupData.name || 'New Workout Group').trim(),
      category: groupData.category || groupData.name || 'Strength',
      muscleGroups: Array.isArray(groupData.muscleGroups) && groupData.muscleGroups.length
        ? groupData.muscleGroups
        : [groupData.name || 'General'],
      templateId: groupData.templateId || null
    }

    s.scheduleConfig = {
      ...cfg,
      rotationSequence: [...cfg.rotationSequence, newGroup],
      updatedAt: new Date().toISOString()
    }
  })
}

/**
 * Removes a workout group from the rotation sequence and clamps cursor safely.
 */
export function removeSequenceGroup(update, sequenceId) {
  update(s => {
    const cfg = getScheduleConfig(s)
    const filtered = cfg.rotationSequence.filter(item => item.id !== sequenceId)
    const newLength = filtered.length || 1
    const newCursor = Math.min(cfg.cursor, newLength - 1)

    s.scheduleConfig = {
      ...cfg,
      rotationSequence: filtered.length ? filtered : DEFAULT_ROTATION_SEQUENCE,
      cursor: Math.max(0, newCursor),
      updatedAt: new Date().toISOString()
    }
  })
}

/**
 * Reorders the rotation sequence.
 */
export function reorderSequenceGroups(update, newSequence) {
  update(s => {
    const cfg = getScheduleConfig(s)
    s.scheduleConfig = {
      ...cfg,
      rotationSequence: newSequence,
      cursor: Math.min(cfg.cursor, Math.max(0, newSequence.length - 1)),
      updatedAt: new Date().toISOString()
    }
  })
}

/**
 * Sets scheduling mode: Flexible Rotation vs Fixed Weekly Schedule.
 */
export function setSchedulingMode(update, mode) {
  update(s => {
    const cfg = getScheduleConfig(s)
    s.scheduleConfig = {
      ...cfg,
      mode: mode === SCHEDULE_MODES.FIXED_WEEKLY ? SCHEDULE_MODES.FIXED_WEEKLY : SCHEDULE_MODES.FLEXIBLE_ROTATION,
      updatedAt: new Date().toISOString()
    }
  })
}

/**
 * Sets missed workout policy for Fixed Weekly Schedule.
 */
export function setMissedWorkoutPolicy(update, policy) {
  update(s => {
    const cfg = getScheduleConfig(s)
    s.scheduleConfig = {
      ...cfg,
      missedWorkoutPolicy: policy === MISSED_WORKOUT_POLICIES.SHIFT_REMAINING
        ? MISSED_WORKOUT_POLICIES.SHIFT_REMAINING
        : MISSED_WORKOUT_POLICIES.KEEP_FIXED,
      updatedAt: new Date().toISOString()
    }
  })
}

/**
 * Returns full 7-day schedule array (Monday through Sunday) for the given reference date.
 * Projects continuous rolling workout rotation across calendar weeks without resetting on Monday.
 */
export function getResolvedWeekSchedule(S, referenceDate = new Date()) {
  const { d } = resolveDateDetails(referenceDate)
  // Compute Monday of the referenced week
  const monday = new Date(d)
  monday.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  monday.setHours(0, 0, 0, 0)

  const weekdays = [
    { dayNum: 1, name: 'Monday' },
    { dayNum: 2, name: 'Tuesday' },
    { dayNum: 3, name: 'Wednesday' },
    { dayNum: 4, name: 'Thursday' },
    { dayNum: 5, name: 'Friday' },
    { dayNum: 6, name: 'Saturday' },
    { dayNum: 0, name: 'Sunday' }
  ]

  const todayIso = todayISO()
  const cfg = getScheduleConfig(S)
  const restDays = Array.isArray(cfg.restDays) ? cfg.restDays : [0]
  const seq = Array.isArray(cfg.rotationSequence) && cfg.rotationSequence.length > 0
    ? cfg.rotationSequence
    : DEFAULT_ROTATION_SEQUENCE

  // 1. Fixed Weekly Schedule mode
  if (cfg.mode === SCHEDULE_MODES.FIXED_WEEKLY) {
    return weekdays.map(({ dayNum, name }, idx) => {
      const dayDate = new Date(monday)
      dayDate.setDate(monday.getDate() + idx)
      const dayIso = isoOf(dayDate)
      const resolved = getTodayScheduledWorkout(S, dayDate)
      return {
        dayNum,
        weekdayName: name,
        date: dayDate,
        iso: dayIso,
        isToday: dayIso === todayIso,
        isPast: dayIso < todayIso,
        isFuture: dayIso > todayIso,
        ...resolved
      }
    })
  }

  // 2. Flexible Rolling Workout Rotation: Continuous multi-week sequence projection
  const baseMondayIso = cfg.startDate || '2026-11-16'
  const baseMonday = new Date(baseMondayIso.includes('T') ? baseMondayIso : baseMondayIso + 'T00:00:00')
  baseMonday.setHours(0, 0, 0, 0)

  const trainingDaysPerWeek = Math.max(1, 7 - restDays.length)
  const weekDiff = Math.round((monday.getTime() - baseMonday.getTime()) / (7 * 24 * 60 * 60 * 1000))

  return weekdays.map(({ dayNum, name }, idx) => {
    const dayDate = new Date(monday)
    dayDate.setDate(monday.getDate() + idx)
    dayDate.setHours(0, 0, 0, 0)
    const dayIso = isoOf(dayDate)

    const isToday = dayIso === todayIso
    const isPast = dayIso < todayIso
    const isFuture = dayIso > todayIso

    // A. Explicit Rest Day
    if (restDays.includes(dayNum)) {
      return {
        dayNum,
        weekdayName: name,
        date: dayDate,
        iso: dayIso,
        isToday,
        isPast,
        isFuture,
        isRest: true,
        isUnscheduled: false,
        isMissed: false,
        isCompleted: false,
        status: WORKOUT_STATUSES.REST,
        name: 'Rest Day',
        template: null,
        templateId: 'rest',
        mode: cfg.mode
      }
    }

    // B. Completed workout history
    const completedWorkout = findCompletedWorkoutOnDate(S?.workouts, dayIso)
    if (completedWorkout) {
      const tpl = resolveTemplateForGroup(S, completedWorkout.templateId, completedWorkout.name)
      return {
        dayNum,
        weekdayName: name,
        date: dayDate,
        iso: dayIso,
        isToday,
        isPast,
        isFuture,
        isRest: false,
        isUnscheduled: false,
        isMissed: false,
        isCompleted: true,
        status: WORKOUT_STATUSES.COMPLETED,
        name: completedWorkout.name || 'Completed Workout',
        category: tpl?.category || completedWorkout.name || 'Strength',
        muscleGroups: tpl?.muscleGroups || [completedWorkout.name || 'General'],
        template: tpl,
        templateId: completedWorkout.templateId || null,
        workout: completedWorkout,
        mode: cfg.mode
      }
    }

    // C. Status override for this day
    const override = cfg.statusOverrides[dayIso]
    if (override) {
      if (override.status === WORKOUT_STATUSES.REST) {
        return {
          dayNum,
          weekdayName: name,
          date: dayDate,
          iso: dayIso,
          isToday,
          isPast,
          isFuture,
          isRest: true,
          isUnscheduled: false,
          isMissed: false,
          isCompleted: false,
          status: WORKOUT_STATUSES.REST,
          name: 'Rest Day',
          template: null,
          templateId: 'rest',
          mode: cfg.mode
        }
      }
      if (override.status === WORKOUT_STATUSES.MISSED) {
        const tpl = resolveTemplateForGroup(S, override.templateId, override.workoutName)
        return {
          dayNum,
          weekdayName: name,
          date: dayDate,
          iso: dayIso,
          isToday,
          isPast,
          isFuture,
          isRest: false,
          isUnscheduled: false,
          isMissed: true,
          isCompleted: false,
          status: WORKOUT_STATUSES.MISSED,
          name: override.workoutName || 'Missed Workout',
          category: tpl?.category || override.workoutName || 'Strength',
          muscleGroups: tpl?.muscleGroups || [override.workoutName || 'General'],
          template: tpl,
          templateId: override.templateId || null,
          mode: cfg.mode
        }
      }
      if (override.status === WORKOUT_STATUSES.SKIPPED) {
        return {
          dayNum,
          weekdayName: name,
          date: dayDate,
          iso: dayIso,
          isToday,
          isPast,
          isFuture,
          isRest: false,
          isUnscheduled: false,
          isMissed: false,
          isCompleted: false,
          status: WORKOUT_STATUSES.SKIPPED,
          name: override.workoutName || 'Skipped Workout',
          template: null,
          templateId: null,
          mode: cfg.mode
        }
      }
    }

    // D. Flexible Rotation continuous sequence computation
    let trainingDayInWeek = 0
    for (let d = 0; d < idx; d++) {
      if (!restDays.includes(weekdays[d].dayNum)) {
        trainingDayInWeek++
      }
    }

    let missedCount = 0
    if (baseMonday < dayDate) {
      const curD = new Date(baseMonday)
      while (curD < dayDate) {
        const curIso = isoOf(curD)
        const curDayNum = curD.getDay()
        if (!restDays.includes(curDayNum)) {
          const comp = findCompletedWorkoutOnDate(S?.workouts, curIso)
          const ov = cfg.statusOverrides[curIso]
          if (!comp && ov?.status === WORKOUT_STATUSES.MISSED) {
            missedCount++
          }
        }
        curD.setDate(curD.getDate() + 1)
      }
    }

    const nominalDay = weekDiff * trainingDaysPerWeek + trainingDayInWeek
    const effectiveDay = nominalDay - missedCount
    const groupIndex = ((effectiveDay % seq.length) + seq.length) % seq.length
    const activeItem = seq[groupIndex]
    const tpl = resolveTemplateForGroup(S, activeItem.templateId, activeItem.name)

    return {
      dayNum,
      weekdayName: name,
      date: dayDate,
      iso: dayIso,
      isToday,
      isPast,
      isFuture,
      isRest: false,
      isUnscheduled: false,
      isMissed: isPast,
      isCompleted: false,
      status: isPast ? WORKOUT_STATUSES.MISSED : WORKOUT_STATUSES.PENDING,
      name: activeItem.name,
      category: activeItem.category,
      muscleGroups: activeItem.muscleGroups,
      template: tpl,
      templateId: activeItem.templateId || tpl?.id || null,
      sequenceIndex: groupIndex,
      sequenceTotal: seq.length,
      mode: cfg.mode
    }
  })
}
